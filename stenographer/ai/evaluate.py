"""Score bounded AI outputs on the isolated Signal at Low Tide fixture."""

import argparse
from collections import Counter
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .contracts import FIXTURE_CONFIG, PROMPT_VERSIONS, SCHEMA_VERSION, GenerationRequest, Provider
from .fixture import FixtureProvider
from .jobs import AIJobs
from ..web.library import Library
from ..world.demo import FIXTURE, seed
from ..world.semantic import Semantic


OWNERSHIP = {"acquisition", "transfer", "loss"}


def score(expected, observed):
    wanted, returned = Counter(expected), Counter(observed)
    correct = sum((wanted & returned).values())
    return {
        "expected": sum(wanted.values()),
        "observed": sum(returned.values()),
        "matched": correct,
        "precision": round(correct / returned.total(), 3) if returned else None,
        "recall": round(correct / wanted.total(), 3) if wanted else None,
        "missing": list((wanted - returned).elements()),
        "unexpected": list((returned - wanted).elements()),
    }


def editorial_key(scene, kind, original=None, replacement=None):
    return (*scene, kind, original, replacement)


def ownership_key(scene, kind, item=None, holder=None, giver=None, unresolved=()):
    return (*scene, kind, item, holder, giver, tuple(sorted(unresolved)))


def evaluate(provider: Provider, model: str):
    """Run validators before scoring. The fixture database exists for one run."""
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    expected_edit = [editorial_key(row["scene"], row["kind"], row.get("original"), row.get("replacement"))
                     for row in fixture["expected_editorial"]]
    expected_world = [
        ownership_key(row["scene"], row["kind"], row.get("item"), row.get("holder", row.get("recipient")),
                      row.get("giver"), ("giver_id",) if row["kind"] == "transfer" and row.get("giver") is None else ())
        for row in fixture["expected"] if row["kind"] in OWNERSHIP
    ]
    negative = {tuple(row["scene"]) for row in fixture["expected"] if row.get("confirmed") is False}
    editorial, worlds = [], []
    unsupported_confirmations = []
    with TemporaryDirectory(prefix="stenographer-evaluation-") as directory:
        library = Library(Path(directory) / "library.sqlite3")
        world, sessions, entities = seed(library)
        jobs, semantic = AIJobs(library), Semantic(world)
        names = {value: key for key, value in entities.items()}
        for sequence, ident in sessions.items():
            transcript = library.transcript(ident)
            lines = {line["id"]: line for line in transcript["segments"]}
            jobs.enqueue({"task": "proofread", "session_id": ident})
            while job := jobs.claim({"provider": FIXTURE_CONFIG["provider"], "tasks": ["proofread"]}):
                result = provider.generate(GenerationRequest(
                    "proofread", job["context"], SCHEMA_VERSION, PROMPT_VERSIONS["proofread"], model,
                ))
                jobs.complete(job["id"], job["lease"], {"suggestions": result})
                for output in result:
                    line = lines[output["segment_id"]]
                    editorial.append(editorial_key((sequence, line["start_ms"]), output["kind"],
                                                    output.get("original"), output.get("replacement")))
            context = semantic.context(ident, list(lines))
            result = provider.generate(GenerationRequest("extract", context, SCHEMA_VERSION, PROMPT_VERSIONS["extract"], model))
            semantic.stage(context, f"{provider.name}/{model}", result)
            for output in result:
                payload = output["payload"]
                confirmed = output["kind"] == "event" or (
                    output["kind"] == "relationship" and payload.get("state", "confirmed") == "confirmed"
                )
                if confirmed:
                    for cite in output["evidence"]:
                        scene = (sequence, lines[cite["segment_id"]]["start_ms"])
                        if scene in negative:
                            unsupported_confirmations.append(scene)
                if output["kind"] != "event" or payload["kind"] not in OWNERSHIP:
                    continue
                worlds.append(ownership_key((sequence, payload["at_ms"]), payload["kind"],
                                            names.get(payload.get("item_id")), names.get(payload.get("recipient_id")),
                                            names.get(payload.get("giver_id")), output.get("unresolved", ())))
    return {
        "fixture": fixture["campaign"], "provider": provider.name, "model": model,
        "proofreading": score(expected_edit, editorial), "ownership": score(expected_world, worlds),
        "unsupported_confirmations": sorted(set(unsupported_confirmations)),
        "unscored_world_fixtures": [row for row in fixture["expected"]
                                   if row["kind"] not in OWNERSHIP and row["kind"] != "speaker boundary flag"],
    }


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    print(json.dumps(evaluate(FixtureProvider(), FIXTURE_CONFIG["model"]), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
