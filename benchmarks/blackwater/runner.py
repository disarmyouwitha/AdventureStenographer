"""Isolated Blackwater fixture import, baseline run, and reset for StenoLab."""

import argparse
from datetime import datetime, timezone
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import pwd
from shutil import copyfile, copytree, rmtree
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from uuid import UUID, uuid5

from stenographer.contracts.session_package import normalize_run, write_package
from stenographer.investigation.changes import CHANGE_FILE
from stenographer.investigation.state import Analysis, status
from stenographer.persistence.database import MySQL
from stenographer.persistence.migrate import initialize, migrate
from stenographer.web.campaign import Campaign
from stenographer.web.import_transcript import apply_package
from stenographer.web.library import Library, Missing

if __package__:
    from .build_fixture import VERSION as FULL_FIXTURE, clock
else:
    from build_fixture import VERSION as FULL_FIXTURE, clock

CONFIG = Path("/etc/stenolab")
STATE = Path("/var/lib/stenolab")
REPORTS = Path("/var/lib/stenolab-reports")
SCHEMA = "stenolabblackwater"
FIXTURE = "v1-short"
NAMESPACE = UUID("b7d949de-7768-47f9-8cd2-cbbe3cf9cf07")
TITLES = ("The Silent Bell", "The Drowned Archive", "The Thirteenth Toll")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def documents(fixtures, number, campaign):
    file = fixtures / f"session-{number:03d}.txt"
    source = file.read_bytes()
    digest = sha256(source).hexdigest()
    fixture_version = fixtures.name
    ident = str(uuid5(NAMESPACE, f"{fixture_version}:session:{number}"))
    run = {"run_id": str(uuid5(NAMESPACE, f"{fixture_version}:run:{number}:{digest}")),
           "completed_at": "2026-01-01T00:00:00Z", "model": "synthetic-text",
           "source": {"sha256": digest, "filename": file.name}}
    lines = source.decode().splitlines()
    if fixture_version == FULL_FIXTURE:
        segments = clock(lines, number)
    else:
        segments = []
        start = 0
        for index, line in enumerate(lines):
            duration = max(1.2, len(line.split()) * (0.32 + index % 4 * 0.027))
            segments.append({"start": round(start, 3), "end": round(start + duration, 3), "text": line})
            start += duration + (index % 5) * .11 + .16
    transcript = {"language": "en", "segments": segments}
    manifest, canonical = normalize_run(campaign_id=campaign, session_id=ident, run=run,
                                         transcript=transcript, include_speakers=False)
    return run, transcript, manifest, canonical


def targets():
    allow_path = CONFIG / "allowlist.json"
    if allow_path.resolve() != allow_path or allow_path.stat().st_uid != 0 or allow_path.stat().st_mode & 0o022:
        raise ValueError("The StenoLab allowlist must be a root-controlled file.")
    allow = read_json(allow_path)
    for name in ("media", "analysis"):
        path = STATE / name
        if allow.get(name) != str(path) or path.resolve() != path or not path.is_dir():
            raise ValueError(f"Unsafe or missing laboratory {name} root.")
    if allow.get("schema") != SCHEMA or allow.get("api") != "http://127.0.0.1:8766/api/investigation-worker":
        raise ValueError("The schema or worker endpoint differs from the StenoLab allowlist.")
    runtime = MySQL.from_file(CONFIG / "runtime.json")
    ddl = MySQL.from_file(CONFIG / "migrate.json")
    for connection, user in ((runtime, "stenolab_web"), (ddl, "stenolab_ddl")):
        if connection.settings["database"] != SCHEMA or connection.settings["user"] != user:
            raise ValueError("Use the dedicated StenoLab credentials.")
        with closing(connection.connect()) as db:
            grants = [next(iter(row.values())) for row in db.execute("SHOW GRANTS")]
            objects = [line.split(" ON ", 1)[1].split(" TO ", 1)[0] for line in grants]
            if len(grants) != 2 or set(objects) != {"*.*", f"`{SCHEMA}`.*"} or not any(
                grant.startswith("GRANT USAGE ON *.*") for grant in grants
            ):
                raise ValueError("StenoLab credentials have unexpected grants.")
    library = Library(runtime)
    if library.campaign_id != allow.get("campaign_id"):
        raise ValueError("Campaign ID differs from the StenoLab allowlist.")
    return library, ddl


def export_packages(fixtures, campaign, output):
    output.mkdir(exist_ok=False)
    for number in range(1, len(TITLES) + 1):
        run, transcript, manifest, _ = documents(fixtures, number, campaign)
        write_package(output / f"session-{number:03d}.adventure", campaign_id=campaign,
                      session_id=manifest["session_id"], run=run, transcript=transcript)


def import_fixtures(library, fixtures):
    expected = {
        str(uuid5(NAMESPACE, f"{fixtures.name}:session:{number}"))
        for number in range(1, len(TITLES) + 1)
    }
    if {row["id"] for row in library.sessions()} - expected:
        raise ValueError("The lab contains sessions outside this fixture. Use a fresh lab campaign.")
    records = []
    with TemporaryDirectory() as directory:
        for number, title in enumerate(TITLES, 1):
            run, transcript, manifest, canonical = documents(fixtures, number, library.campaign_id)
            package = Path(directory) / f"{number}.zip"
            write_package(package, campaign_id=library.campaign_id, session_id=manifest["session_id"],
                          run=run, transcript=transcript)
            result = apply_package(library, package, f"Session {number} · {title}", session_id=manifest["session_id"])
            if result["status"] not in ("saved", "duplicate", "new"):
                raise ValueError(f"Session {number} import returned {result['status']}.")
            records.append({"id": manifest["session_id"], "run_id": manifest["run_id"],
                            "source_sha256": manifest["source_sha256"], "title": title,
                            "segment_ids": [s["id"] for s in canonical["segments"]],
                            "duration_ms": canonical["segments"][-1]["end_ms"]})
            print(f"Session {number} import: {result['status']}.", flush=True)
    catalog = {row["id"]: row for row in library.sessions()}
    if catalog.keys() != {row["id"] for row in records}:
        raise ValueError("The lab contains sessions outside this fixture.")
    for entry in records:
        if catalog[entry["id"]]["title_override"] is None:
            library.save_session_title({"session_id": entry["id"], "title": entry["title"]})
    return records


def request(analysis, session):
    analysis.request(session)
    owner = pwd.getpwnam("stenolab")
    folder = analysis.directory(session)
    for path in (folder.parent, folder, folder / "requested", folder / "review-requested"):
        if path.exists():
            os.chown(path, owner.pw_uid, owner.pw_gid)


def run_baseline(library, fixtures, output, revision, gold_digest, *, resume=False):
    if output.resolve().parent != REPORTS or not output.name or output.exists() != resume:
        raise ValueError("Choose a new run directory, or explicitly resume an existing run under the reports directory.")
    if not REPORTS.is_dir() or REPORTS.resolve() != REPORTS:
        raise ValueError("Create the private reports directory first.")
    if subprocess.run(["systemctl", "is-active", "--quiet", "stenolab-investigation.service"]).returncode:
        raise ValueError("The StenoLab worker is offline.")
    unit = subprocess.check_output(["systemctl", "show", "-p", "ExecStart", "--value", "stenolab-investigation.service"],
                                   text=True)
    if "--stenolab" not in unit or "--state-dir /var/lib/stenolab/analysis" not in unit:
        raise ValueError("The worker is missing the manual-only laboratory settings.")
    campaign = Campaign(library)
    if not resume and campaign.world()["version"] is not None:
        raise ValueError("Start a baseline with an empty World. Reset StenoLab first.")
    sessions = import_fixtures(library, fixtures)
    analysis = Analysis(STATE / "analysis")
    if not analysis.paused:
        raise ValueError("Pause the dedicated lab worker before starting or resuming a baseline.")
    if not resume and any(analysis.directory(session).exists() for session in sessions):
        raise ValueError("Reset previous analysis artifacts before starting a baseline.")
    release = Path("/opt/stenolab/current").resolve()
    instructions = release / "stenographer/investigation"
    cli_version = subprocess.check_output(
        ["/opt/stenolab/runtime/codex/bin/codex", "--version"], text=True
    ).strip()
    metadata = {
        "fixture": fixtures.name, "gold_sha256": gold_digest, "git_revision": revision,
        "worker_revision": release.name, "campaign_id": library.campaign_id,
        "sessions": sessions, "codex_cli_version": cli_version,
        "model": "worker default with --ignore-user-config; provider-resolved model not retained",
        "reasoning_effort": "worker default, no override", "usage": "not retained by the worker",
        "worker_mode": "StenoLab manual queue, sequential approval",
        "authentication": "StenoLab ChatGPT sign-in; no API-key fallback",
        "worker_source_sha256": sha256((instructions / "__main__.py").read_bytes()).hexdigest(),
        "instructions_sha256": {name: sha256((instructions / name).read_bytes()).hexdigest()
                                for name in ("AGENTS.md", "CAMPAIGN_CHANGES.md")},
    }
    completed = 0
    if resume:
        manifest = read_json(output / "manifest.json")
        if any(manifest.get(key) != value for key, value in metadata.items()):
            raise ValueError("Resume requires the original fixture, gold, campaign, and worker configuration.")
        for number, session in enumerate(sessions, 1):
            evidence = output / f"session-{number:03d}"
            if not (evidence / "world.json").is_file():
                break
            if (read_json(evidence / "validation.json")["status"] != "approved"
                    or read_json(evidence / "world.json") != campaign.world(through=number)
                    or not campaign.review(session["id"], session["run_id"])["applied"]):
                raise ValueError("The stored successful session differs from the approved lab timeline.")
            completed += 1
        current = campaign.world()
        if current != campaign.world(through=completed):
            raise ValueError("The lab contains approved work beyond the last preserved session.")
    else:
        output.mkdir(mode=0o700)
        write_json(output / "manifest.json", metadata | {"started_at": datetime.now(timezone.utc).isoformat()})
    pause = analysis.root / "paused"
    try:
        for number, session in enumerate(sessions[completed:], completed + 1):
            prior = campaign.world()
            folder = analysis.directory(session)
            evidence = output / f"session-{number:03d}"
            evidence.mkdir(exist_ok=resume)
            prior_file = evidence / "prior-world.json"
            if prior_file.exists() and read_json(prior_file) != prior:
                raise ValueError("The saved prior memory differs from the current approved World.")
            write_json(prior_file, prior)
            last_attempt = status(folder / "status.json").get("attempts", 0)
            previous_validation = evidence / "validation.json"
            if previous_validation.exists():
                if not resume:
                    raise ValueError("Cannot overwrite a previous validation report.")
                rejected = read_json(previous_validation)
                if rejected.get("status") != "failed":
                    raise ValueError("Only failed validations can be retried.")
                previous_validation.rename(evidence / f"rejected-validation-{rejected['attempts']}.json")
            start = monotonic()
            request(analysis, session)
            pause.unlink(missing_ok=True)
            print(f"Session {number}: worker requested.", flush=True)
            while monotonic() - start < 1900:
                report = status(folder / "status.json")
                if report.get("status") == "failed" and report.get("attempts", 0) > last_attempt:
                    for path in folder.glob("raw-proposal-*.json"):
                        copyfile(path, evidence / path.name)
                    write_json(evidence / "validation.json", report | {"elapsed_seconds": round(monotonic() - start, 2)})
                    raise RuntimeError(f"Session {number} rejected. See validation.json.")
                if (folder / "review-staged").exists():
                    break
                sleep(3)
            else:
                raise TimeoutError(f"Session {number} was not staged.")
            result = folder / "review-result"
            for path in folder.glob("raw-proposal-*.json"):
                copyfile(path, evidence / path.name)
            copytree(result / "output", evidence / "output")
            submitted = read_json(result / "output" / CHANGE_FILE)
            received = read_json(result / "memory/campaign.json")
            assert received == prior and submitted["base_memory_version"] == prior["version"]
            review = campaign.review(session["id"], session["run_id"])
            approved = review["proposal"]["operations"]
            assert not review["applied"]
            campaign.apply(session["id"], session["run_id"], approved, "blackwater-baseline")
            after = campaign.world()
            write_json(evidence / "proposals.json", submitted)
            write_json(evidence / "approved.json", approved)
            write_json(evidence / "world.json", after)
            write_json(evidence / "validation.json", report | {
                "status": "approved", "memory_verified": True, "elapsed_seconds": round(monotonic() - start, 2),
                "approved_operations": len(approved), "before_version": prior["version"], "after_version": after["version"],
            })
            print(f"Session {number}: {len(approved)} operations approved in {monotonic()-start:.1f}s.", flush=True)
    finally:
        pause.touch()


def reset(library, ddl, confirm):
    if confirm != library.campaign_id:
        raise ValueError("Reset requires --confirm with the current laboratory campaign UUID.")
    from stenographer.web.access import Membership
    members = Membership(library).members()
    subprocess.run(["systemctl", "stop", "stenolab-investigation.service", "stenolab.service"], check=True)
    for unit in ("stenolab-investigation.service", "stenolab.service"):
        if subprocess.run(["systemctl", "is-active", "--quiet", unit]).returncode == 0:
            raise ValueError("Stop lab services before resetting their files.")
    for name in ("analysis", "media"):
        path = STATE / name
        if path.resolve() != path or os.path.ismount(path):
            raise ValueError(f"Refusing to reset the {name} path.")
        for child in path.rglob("*"):
            if child.is_symlink() or os.path.ismount(child):
                raise ValueError(f"Refusing unexpected link or mount in {name}.")
    with closing(ddl.connect()) as db:
        db.execute("DROP DATABASE `stenolabblackwater`")
        db.execute("CREATE DATABASE `stenolabblackwater` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin")
    migrate(ddl)
    initialize(library.mysql)
    for path in (STATE / "analysis", STATE / "media"):
        for child in path.iterdir():
            if child.is_dir():
                rmtree(child)
            else:
                child.unlink()
    paused = STATE / "analysis" / "paused"
    paused.touch()
    fresh = Library(library.mysql)
    membership = Membership(fresh)
    for member in members:
        if member["active"]:
            membership.grant(member["username"], member["role"])
    allow_path = CONFIG / "allowlist.json"
    allow = read_json(allow_path)
    allow["campaign_id"] = fresh.campaign_id
    temporary = allow_path.with_suffix(".new")
    write_json(temporary, allow)
    temporary.replace(allow_path)
    subprocess.run(["systemctl", "start", "stenolab.service", "stenolab-investigation.service"], check=True)
    print(f"Empty StenoLab campaign {fresh.campaign_id}; manual worker paused.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixtures", type=Path, default=Path(__file__).parent / "fixtures" / FIXTURE)
    actions = parser.add_subparsers(dest="command", required=True)
    actions.add_parser("import")
    package = actions.add_parser("package", help="Export transcript-only importer packages without a database.")
    package.add_argument("--campaign-id", required=True, type=lambda value: str(UUID(value)))
    package.add_argument("output", type=Path)
    run = actions.add_parser("run")
    run.add_argument("output", type=Path)
    run.add_argument("--revision", required=True)
    run.add_argument("--gold-digest", required=True)
    run.add_argument("--resume", action="store_true")
    clean = actions.add_parser("reset")
    clean.add_argument("--confirm", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    if args.command == "package":
        export_packages(args.fixtures, args.campaign_id, args.output)
        return
    library, ddl = targets()
    if args.command == "import":
        import_fixtures(library, args.fixtures)
    elif args.command == "run":
        run_baseline(library, args.fixtures, args.output, args.revision, args.gold_digest, resume=args.resume)
    else:
        reset(library, ddl, args.confirm)


if __name__ == "__main__":
    main()
