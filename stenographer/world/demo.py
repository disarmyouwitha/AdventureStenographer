"""Create a new, entirely synthetic local world for development."""

import argparse
import json
from pathlib import Path
from uuid import UUID, uuid5

from .model import World
from .semantic import Semantic
from ..contracts.session_package import normalize_run
from ..web.library import Library

FIXTURE = Path(__file__).with_name("fixtures") / "signal-at-low-tide.json"


def anchor(context, segment):
    return {"run_id": context["run_id"], "segment_id": segment["segment_id"],
            "segment_revision": segment["segment_revision"]}


def mock_extract(context):
    """Exercise the extraction boundary with deterministic fixture-specific rules."""
    names = {row["name"]: row["id"] for row in context["entities"]}
    names.update((row["preferred"], row["entity_id"]) for row in context["aliases"] if row["entity_id"])
    compass = names.get("Tide Compass")
    proposals = []
    for segment in context["segments"]:
        line = segment["text"].casefold()
        tags = {}
        if "pockets the tide compas" in line and compass and names.get("Ivo"):
            fields = {"kind": "acquisition", "title": "Ivo finds the Tide Compass", "recipient_id": names["Ivo"]}
        elif "give the tide compas" in line and compass and names.get("Mira"):
            fields = {"kind": "transfer", "title": "Mira receives the Tide Compass", "recipient_id": names["Mira"]}
            tags = {"unresolved": {"giver_id": segment["speaker_label"] or "unlabeled speaker"},
                    "uncertainty": "The recording does not establish who spoke the transfer line."}
        elif "drops into the surf" in line and compass and names.get("Mira"):
            fields = {"kind": "loss", "title": "Mira loses the Tide Compass", "giver_id": names["Mira"]}
        else:
            continue
        proposals.append({"kind": "event", "payload": {**fields, "item_id": compass, "at_ms": segment["start_ms"]},
                          "evidence": [anchor(context, segment)], **tags})
    return proposals


def seed(library):
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    if library.sessions() or library.characters():
        raise ValueError("The synthetic fixture requires an empty development library.")
    world = World(library)
    world.create(fixture["campaign"])
    entities = {}
    for label in ("Dan (DM)", "Alex", "Ren"):
        entities[label] = world.add_entity({"kind": "player", "name": label})
    for name, role, player in (("Ivo", "pc", "Alex"), ("Mira", "pc", "Ren"), ("Vell", "npc", None)):
        ident = library.save_character({"name": name})["id"]
        entities[name] = world.adopt_workshop_character(ident, role=role, player_id=entities.get(player))
    for kind, name in (("item", "Tide Compass"), ("location", "Glass Quay"), ("location", "Low Lantern"),
                       ("faction", "Salt Wardens"), ("quest", "Find Mira's brother"),
                       ("mystery", "Who paid the keeper?"), ("plot", "The North Shoal trail")):
        entities[name] = world.add_entity({"kind": kind, "name": name})
    for wrong, name in (("tide compas", "Tide Compass"), ("Meera", "Mira"), ("Low Lanturn", "Low Lantern")):
        world.add_term(wrong, name, actor="Synthetic fixture", entity_id=entities[name])
    sessions = {}
    for index, entry in enumerate(fixture["sessions"], 1):
        session_id = str(uuid5(UUID(library.campaign_id), str(index)))
        source = {"filename": entry["title"] + ".wav", "sha256": str(index) * 64}
        run = {"run_id": f"synthetic-signal-{index}", "completed_at": "2026-01-01T00:00:00+00:00",
               "model": "synthetic-fixture", "source": source}
        raw = {"language": "en", "segments": [{"start": start / 1000, "end": end / 1000, "speaker": label,
                                               "text": line, "words": []}
                                               for start, end, label, line in entry["dialogue"]]}
        manifest, transcript = normalize_run(campaign_id=library.campaign_id, session_id=session_id, run=run, transcript=raw)
        library.save(manifest, transcript, entry["title"])
        world.add_session(session_id, entry["sequence"])
        sessions[index] = session_id
    world.map_speaker(sessions[1], "SPEAKER_00", entities["Dan (DM)"])
    world.map_speaker(sessions[1], "SPEAKER_01", entities["Alex"])
    world.map_speaker(sessions[2], "SPEAKER_00", entities["Ren"])
    world.map_speaker(sessions[2], "SPEAKER_01", entities["Dan (DM)"])
    world.map_speaker(sessions[3], "SPEAKER_02", entities["Dan (DM)"])
    library.assign_character({"session_id": sessions[1], "scope": "speaker", "target": "SPEAKER_01",
                              "character_id": entities["Ivo"], "revision": 0})
    first = library.transcript(sessions[1])
    offer = next(segment for segment in first["segments"] if segment["start_ms"] == 21250)
    world.record_assertion({"session_id": sessions[1], "subject_id": entities["Mira"], "predicate": "ally",
                            "object_id": entities["Ivo"], "state": "disputed",
                            "evidence": [{"run_id": first["run_id"], "segment_id": offer["id"], "segment_revision": 0}]},
                           actor="Synthetic fixture")
    return world, sessions, entities


def demo(library, *, pending_transfer=False):
    world, sessions, _ = seed(library)
    semantic = Semantic(world)
    for ident in sessions.values():
        transcript = library.transcript(ident)
        context = semantic.context(ident, [entry["id"] for entry in transcript["segments"]])
        run = semantic.stage(context, "fixture-rules-v1", mock_extract(context))
        # These authored decisions apply exclusively to the isolated demo.
        if context["sequence"] == 1 or (context["sequence"] == 2 and not pending_transfer):
            proposal, = semantic.proposals(run)
            options = {"giver_id": next(row["id"] for row in world.roster()["characters"] if row["name"] == "Ivo")}
            semantic.decide(proposal["id"], "accepted", actor="Synthetic fixture",
                            reason="Authored fixture outcome", context_revision=context["context_revision"],
                            replace=options if context["sequence"] == 2 else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_data_directory", type=Path)
    parser.add_argument("--pending-transfer", action="store_true", help="Leave the ambiguous transfer in the review queue.")
    args = parser.parse_args()
    path = args.new_data_directory.expanduser()
    path.mkdir(mode=0o700, parents=True, exist_ok=False)
    demo(Library(path / "library.sqlite3"), pending_transfer=args.pending_transfer)
    print("Created the isolated synthetic Signal at Low Tide campaign.")


if __name__ == "__main__":
    main()
