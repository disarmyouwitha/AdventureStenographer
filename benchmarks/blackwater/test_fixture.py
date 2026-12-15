"""Check the frozen benchmark against the real import contract."""

from hashlib import sha256
import json
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
import unittest

from stenographer.contracts.session_package import read_package
from .build_fixture import GOLD, INPUT, build
from .evaluator import gold_facts
from .runner import documents, export_packages

CAMPAIGN = "0c28ca67-0aa5-44c7-ad89-242e15895c47"
SECOND_CAMPAIGN = "214df587-b787-4553-8a6a-a42ba55f1844"


class FullBlackwaterFixture(unittest.TestCase):
    def test_frozen_fixture_matches_source(self):
        for path, expected in build().items():
            with self.subTest(path=path):
                self.assertEqual(path.read_bytes(), expected.encode())

    def test_import_packages_and_evidence(self):
        with TemporaryDirectory() as root:
            output = Path(root) / "packages"
            export_packages(INPUT, CAMPAIGN, output)
            summaries = json.loads((GOLD / "manifest.json").read_bytes())
            self.assertEqual(summaries["gold_sha256"], sha256((GOLD / "facts.tsv").read_bytes()).hexdigest())
            sessions, by_session = [], {}
            all_ids = set()
            for summary in summaries["sessions"]:
                number = summary["session"]
                manifest, transcript = read_package(output / f"session-{number:03d}.adventure", campaign_id=CAMPAIGN)
                _, _, rebound, canonical = documents(INPUT, number, SECOND_CAMPAIGN)
                segments = transcript["segments"]
                identifiers = [segment["id"] for segment in segments]
                self.assertEqual([segment["text"] for segment in segments],
                                 (INPUT / summary["file"]).read_text().splitlines())
                self.assertEqual(manifest["source_sha256"], summary["sha256"])
                self.assertEqual(len(segments), summary["segments"])
                self.assertTrue(2750 <= len(segments) <= 3500)
                self.assertTrue(164 * 60_000 <= segments[-1]["end_ms"] <= 268 * 60_000)
                self.assertTrue(1700 <= median(s["end_ms"] - s["start_ms"] for s in segments) <= 2050)
                self.assertTrue(all(s["end_ms"] < following["start_ms"]
                                    for s, following in zip(segments, segments[1:])))
                self.assertTrue(all(segment.get("speaker") is None for segment in segments))
                self.assertFalse(all_ids.intersection(identifiers))
                all_ids.update(identifiers)
                self.assertEqual(identifiers, [segment["id"] for segment in canonical["segments"]])
                self.assertEqual(manifest["run_id"], rebound["run_id"])
                self.assertEqual(manifest["session_id"], rebound["session_id"])
                self.assertNotEqual(manifest["package_id"], rebound["package_id"])
                sessions.append({"id": manifest["session_id"], "run_id": manifest["run_id"],
                                 "segment_ids": identifiers})
                by_session[number] = {segment["id"]: segment for segment in segments}

            facts = gold_facts(GOLD / "facts.tsv", sessions)
            self.assertEqual(len({fact["id"] for fact in facts}), len(facts))
            self.assertGreaterEqual(len(facts), 50)
            for number in by_session:
                segments = by_session[number]
                length = max(segment["end_ms"] for segment in segments.values())
                thirds = set()
                for fact in facts:
                    if fact["introduction"] != number:
                        continue
                    for anchor in fact["evidence"]:
                        self.assertEqual(anchor["run_id"], sessions[number - 1]["run_id"])
                        start = segments[anchor["segment_id"]]["start_ms"]
                        thirds.add(3 * start // length)
                self.assertEqual(thirds, {0, 1, 2})
