from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from .__main__ import JSON_OUTPUTS, eligible, now, process, status, write_json


class InvestigationTests(unittest.TestCase):
    def setUp(self):
        time = now()
        self.item = {"id": str(uuid4()), "run_id": str(uuid4()), "imported_at": time.isoformat()}
        self.bundle = {"session": self.item, "manifest": {}, "readable": "Synthetic test.",
                       "canonical": {"segments": [{"id": str(uuid4()), "start_ms": 5, "end_ms": 20, "text": "Test."}]}}

    def fake(self, work, _model):
        self.assertEqual((work / "input/transcript.txt").read_text(), "Synthetic test.")
        for name in JSON_OUTPUTS:
            write_json(work / f"output/{name}.json", self.bundle["canonical"] if name == "transcript" else {})
        (work / "output/transcript.txt").write_text("Test.")
        (work / "output/session.md").write_text("# Test session")

    def test_publishes_once_with_original_source_anchors(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            before = now() - timedelta(seconds=5)
            self.assertTrue(eligible(root, self.item, before))
            self.assertFalse(eligible(root, self.item, now()))
            process(root, self.item, self.bundle, None, self.fake)
            directory = root / self.item["id"] / self.item["run_id"]
            self.assertEqual(status(directory / "status.json")["status"], "completed")
            self.assertTrue((directory / "result/output/world.json").is_file())
            self.assertFalse(eligible(root, self.item, before))
            process(root, self.item, self.bundle, None, lambda *_: self.fail("already published"))

    def test_invalid_reconstruction_is_never_published(self):
        def corrupt(work, model):
            self.fake(work, model)
            write_json(work / "output/transcript.json", {"segments": []})

        with TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(ValueError):
                process(root, self.item, self.bundle, None, corrupt)
            directory = root / self.item["id"] / self.item["run_id"]
            self.assertEqual(status(directory / "status.json")["status"], "failed")
            self.assertFalse((directory / "result").exists())
