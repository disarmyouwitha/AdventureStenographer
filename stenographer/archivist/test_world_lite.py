"""Verify World Lite against approved records and source transcripts."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from .world_lite import render_world_lite
from ..web.campaign import project_world


class WorldLiteTests(unittest.TestCase):
    def test_profiles_cover_current_world_and_preserve_provenance(self):
        def cite(segment, run="run-1"):
            return [{"session_id": "session-1", "run_id": run, "segment_id": segment}]

        def entity(ident, kind, name):
            return {"op": "add_entity", "id": ident, "type": kind, "name": name,
                    "aliases": [], "evidence": cite("opening")}

        claim = {"op": "add", "id": "claim-first", "type": "claim", "support": "reported",
                 "subject_id": "lex", "text": "A witness said Lex dropped the ring.", "evidence": cite("opening")}
        correction = claim | {"op": "correct", "id": "claim-correction", "supersedes": claim["id"],
                              "support": "unresolved", "text": "The witness may have seen someone else.",
                              "evidence": cite("receipt")}
        relationship = {"op": "add", "id": "ring-owner", "type": "relationship", "support": "inferred",
                        "subject_id": "ring", "predicate": "held_by", "object_id": "lex",
                        "text": "Lex may still hold the ring.", "evidence": cite("missing", run="previous-run")}
        transfer = {"op": "add", "id": "a-transfer", "type": "event", "event_type": "item_transfer",
                    "support": "observed", "text": "Lex received one ring.",
                    "participants": [{"entity_id": "ring", "role": "item"},
                                     {"entity_id": None, "role": "giver"},
                                     {"entity_id": "lex", "role": "recipient"}],
                    "quantity": {"amount": 1, "unit": "ring"}, "evidence": cite("receipt")}
        prior_event = transfer | {"id": "z-transfer", "evidence": cite("opening"),
                                  "text": "An earlier transfer.", "support": "reported"}
        alias = {"op": "add_alias", "id": "lex-alias", "entity_id": "lex", "alias": "L",
                 "evidence": cite("receipt")}
        history = [entity("lex", "character", "Lex"), entity("ring", "item", "Ring"),
                   entity("duplicate", "character", "Lex"), claim, correction, relationship,
                   transfer, prior_event, alias]
        entities, statements = project_world(history)
        snapshot = {"version": "fixture", "entities": entities, "statements": statements, "history": history,
                    "provenance": {row["id"]: {"introduced_in_session": 1, "approved_at": "metadata"}
                                   for row in history}}
        catalog = [{"id": "session-1", "run_id": "run-1", "session_number": 1}]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "session-1.txt").write_text(
                "Session 1\n\n[00:00:01.500] [opening] First\n[00:02:00.040] [receipt] Later\n",
                encoding="utf-8",
            )
            output = render_world_lite(snapshot, catalog, transcripts=root)
            self.assertEqual(render_world_lite(snapshot, catalog, transcripts=root), output)
            renamed = snapshot | {"entities": [entities[0] | {"name": "Lex the First"}, *entities[1:]]}
            self.assertEqual(output.keys(), render_world_lite(renamed, catalog, transcripts=root).keys())

        evidence = [json.loads(line) for line in output["evidence.jsonl"].splitlines()]
        sources = {row["source"]: row for row in evidence if "source" in row}
        records = {row["id"]: row for row in evidence if "ref" in row}
        self.assertEqual(set(records), {row["id"] for row in history} - {"claim-first"})
        for operation in history:
            if operation["id"] not in records:
                continue
            anchors = records[operation["id"]]["evidence"]
            self.assertEqual([{"session_id": sources[source]["session_id"],
                               "run_id": sources[source]["run_id"], "segment_id": segment}
                              for source, segment, *_ in anchors], operation["evidence"])
        self.assertEqual(records["ring-owner"]["evidence"][0][1:], ["missing"])
        self.assertEqual(records["a-transfer"]["evidence"][0][1:], ["receipt", "00:02:00.040"])
        self.assertEqual(records["claim-correction"]["supersedes"], "claim-first")
        profile = output["entities/characters/lex.md"]
        self.assertIn("Aliases: L", profile)
        self.assertIn(f'unresolved; {records["claim-correction"]["ref"]}', profile)
        self.assertNotIn(claim["text"], profile)
        self.assertIn("ring\theld_by\tlex", output["relationships.tsv"])
        self.assertIn("\tinferred\t", output["relationships.tsv"])
        self.assertIn("observed", output["timeline.md"])
        self.assertLess(output["timeline.md"].index(prior_event["text"]), output["timeline.md"].index(transfer["text"]))
        self.assertIn("Latest recorded transfer: unknown → Lex", output["entities/items/ring.md"])
        self.assertIn("3. Active statements: 4", output["index.md"])
        self.assertTrue(all("approved_at" not in value for value in output.values()))
