"""Refresh the shared Archivist corpus between research turns."""

from hashlib import sha256
from os import link
from pathlib import Path
from shutil import rmtree
from tempfile import mkdtemp
import json
import re

from ..investigation.changes import CHANGE_FILE
from ..web.transcript_text import transcript_text
from .world_lite import render_world_lite

ARTIFACTS = ("session.md", CHANGE_FILE)
FORMAT_VERSION = 1
WORLD_LITE_FORMAT = 1


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n"


def write_json(path, value):
    path.write_text(json_text(value), encoding="utf-8")


def world_index(world):
    for item in world["entities"] + world["statements"]:
        yield json_text(item | {"provenance": world.get("provenance", {}).get(item["id"])})


def saved_corpus(pointer):
    try:
        directory = pointer.resolve(strict=True)
        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None, {}
    return directory, manifest


def map_sources(directory):
    """Read only the atlas and the public-to-campaign drawings named by it."""
    if directory is None or directory.is_symlink():
        return {}
    atlas = directory / "atlas.json"
    if atlas.is_symlink() or not atlas.is_file():
        return {}
    data = atlas.read_bytes()
    drawings = {"maps/atlas.json": data}
    for entry in json.loads(data)["maps"]:
        ident = entry["id"]
        if not re.fullmatch(r"[a-z0-9-]{1,80}", ident):
            raise ValueError("Invalid campaign map identifier.")
        image = directory / f"{ident}.jpg"
        if not image.is_symlink() and image.is_file():
            drawings[f"maps/{image.name}"] = image.read_bytes()
    return drawings


def refresh_corpus(root, library, campaign, analysis, *, maps_dir=None):
    """Publish a complete view using cached files from the previous generation."""
    root = root.resolve()
    root.mkdir(mode=0o700, exist_ok=True)
    pointer = root / "current"
    previous, old = saved_corpus(pointer)
    world = campaign.world()
    sessions = library.sessions(include_transcript_version=True)
    catalog = [{key: value for key, value in session.items() if key != "transcript_sha256"}
               for session in sessions]
    versions = {
        "campaign.json": world["version"],
        "world-records.jsonl": world["version"],
        "sessions.json": sha256(json_text(catalog).encode()).hexdigest(),
    }
    for session in sessions:
        ident = session["id"]
        versions[f"transcripts/{ident}.txt"] = [session["run_id"], session["transcript_sha256"], session["title"]]
        if analysis is not None:
            for name in ARTIFACTS:
                version = analysis.output_version(session, name)
                if version is not None:
                    versions[f"analysis/{ident}-{name}"] = list(version)
    drawings = map_sources(maps_dir)
    versions.update({name: sha256(data).hexdigest() for name, data in drawings.items()})
    lite_version = [WORLD_LITE_FORMAT, world["version"], versions["sessions.json"],
                    sha256(json_text({name: version for name, version in versions.items()
                                      if name.startswith("transcripts/")}).encode()).hexdigest()]
    old_lite = {name: version for name, version in old.get("files", {}).items()
                if name.startswith("world-lite/")}
    reuse_lite = (old.get("world_lite_version") == lite_version and old_lite
                  and all((previous / name).is_file() for name in old_lite))
    if reuse_lite:
        versions.update(old_lite)
    manifest = {"format": FORMAT_VERSION, "campaign_version": world["version"],
                "world_lite_version": lite_version, "files": versions}
    if reuse_lite and manifest == old and all((previous / name).is_file() for name in versions):
        return previous, manifest["campaign_version"]

    generation = Path(mkdtemp(prefix="generation-", dir=root))
    replacement = generation.with_suffix(".link")
    try:
        (generation / "transcripts").mkdir()
        (generation / "analysis").mkdir()
        if drawings:
            (generation / "maps").mkdir()
        unchanged = set()
        if old.get("format") == FORMAT_VERSION:
            for name, version in versions.items():
                if name in old["files"] and old["files"][name] == version and (previous / name).is_file():
                    target = generation / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    link(previous / name, target)
                    unchanged.add(name)

        if "campaign.json" not in unchanged:
            write_json(generation / "campaign.json", world)
        if "world-records.jsonl" not in unchanged:
            with (generation / "world-records.jsonl").open("w", encoding="utf-8") as index:
                index.writelines(world_index(world))
        if "sessions.json" not in unchanged:
            write_json(generation / "sessions.json", catalog)
        for session in sessions:
            ident = session["id"]
            name = f"transcripts/{ident}.txt"
            if name not in unchanged:
                document = library.transcript(ident)
                if document is None or document["run_id"] != session["run_id"] or document["title"] != session["title"]:
                    raise RuntimeError("The transcript catalog changed during refresh.")
                (generation / name).write_bytes(transcript_text(document))
            for artifact in ARTIFACTS:
                name = f"analysis/{ident}-{artifact}"
                if name in versions and name not in unchanged:
                    data = analysis.output(session, artifact)
                    version = analysis.output_version(session, artifact)
                    if data is None or version is None or list(version) != versions[name]:
                        raise RuntimeError("A session analysis changed during refresh.")
                    (generation / name).write_bytes(data)
        for name, data in drawings.items():
            if name not in unchanged:
                (generation / name).write_bytes(data)
        if not reuse_lite:
            for filename, content in render_world_lite(world, catalog, transcripts=generation / "transcripts").items():
                name = f"world-lite/{filename}"
                version = sha256(content.encode()).hexdigest()
                versions[name] = version
                target = generation / name
                target.parent.mkdir(parents=True, exist_ok=True)
                if old_lite.get(name) == version and (previous / name).is_file():
                    link(previous / name, target)
                else:
                    target.write_text(content, encoding="utf-8")
        write_json(generation / "manifest.json", manifest)
        replacement.symlink_to(generation.name, target_is_directory=True)
        replacement.replace(pointer)
    except BaseException:
        replacement.unlink(missing_ok=True)
        rmtree(generation)
        raise
    # The Archivist permits one turn at a time. No running turn uses the old generation.
    for obsolete in root.glob("generation-*"):
        if obsolete != generation and obsolete.is_dir() and not obsolete.is_symlink():
            rmtree(obsolete)
    return generation, manifest["campaign_version"]
