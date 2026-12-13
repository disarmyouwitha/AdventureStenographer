from datetime import timedelta
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from .__main__ import codex_activity, codex_event, codex_failure, eligible, now, process, status, write_json
from .changes import verify_changes
from .state import Analysis, CAMPAIGN_EXPORTS, FILES, RETRY_DELAY


class InvestigationTests(unittest.TestCase):
    def test_codex_progress_exposes_event_kinds_without_private_content(self):
        self.assertEqual(codex_activity(codex_event(b'{"type":"turn.started"}')), "started")
        self.assertEqual(codex_activity(codex_event(b'{"type":"item.completed","item":{"type":"command_execution",'
                                                    b'"aggregated_output":"private transcript"}}')), "tool_finished")
        self.assertEqual(codex_activity(codex_event(b'{"type":"item.completed","item":{"type":"file_change"}}')), "files_updated")
        self.assertIsNone(codex_activity(codex_event(b'{"type":"item.completed","item":{"type":"reasoning"}}')))
        self.assertEqual(codex_event(b'[]'), {})
        self.assertEqual(codex_event(b'not JSON'), {})

    def test_codex_failure_classifies_authentication_and_usage_limit(self):
        self.assertEqual(codex_failure({"type": "turn.failed", "error": {
            "message": "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header"}}),
            "authentication")
        self.assertEqual(codex_failure({"type": "error", "message": "You've hit your usage limit"}), "usage_limit")
        self.assertIsNone(codex_failure({"type": "item.completed", "message": "usage limit"}))

    def setUp(self):
        time = now()
        self.item = {"id": str(uuid4()), "run_id": str(uuid4()), "imported_at": time.isoformat()}
        self.bundle = {"session": self.item, "manifest": {}, "readable": "Synthetic test.",
                       "canonical": {"segments": [{"id": str(uuid4()), "start_ms": 5, "end_ms": 20, "text": "Test."}]}}
        self.segment = self.bundle["canonical"]["segments"][0]["id"]
        self.evidence = [{"session_id": self.item["id"], "run_id": self.item["run_id"], "segment_id": self.segment}]

    def changes(self, version=None):
        return {"schema_version": 1, "session_id": self.item["id"], "run_id": self.item["run_id"],
                "base_memory_version": version, "operations": []}

    def test_failures_continue_retrying_and_can_be_requested_now(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            analysis = Analysis(root)
            folder = analysis.directory(self.item)
            folder.mkdir(parents=True)
            failed = {"status": "failed", "attempts": 12}
            since = now() + timedelta(days=1)
            write_json(folder / "status.json", failed | {"at": now().isoformat()})
            self.assertEqual(analysis.summary(self.item), "retrying")
            self.assertFalse(eligible(root, self.item, since))
            analysis.request(self.item)
            self.assertEqual(analysis.summary(self.item), "queued")
            self.assertTrue(eligible(root, self.item, since))
            (folder / "requested").unlink()
            write_json(folder / "status.json", failed | {"at": (now() - RETRY_DELAY).isoformat()})
            self.assertTrue(eligible(root, self.item, since))

    def fake(self, work, _model):
        self.assertEqual((work / "input/transcript.txt").read_text(), "Synthetic test.")
        memory = json.loads((work / "memory/campaign.json").read_text())
        self.assertTrue((work / "CAMPAIGN_CHANGES.md").is_file())
        write_json(work / "output/transcript.json", self.bundle["canonical"])
        write_json(work / "output/manifest.json", {})
        write_json(work / "output/campaign-changes.json", self.changes(memory["version"]))
        for name in CAMPAIGN_EXPORTS:
            write_json(work / "output" / name, {"records": [{"summary": "Test finding."}]})
        (work / "output/transcript.txt").write_text(f"[00:00:00.005] [{self.segment}] Test.")
        (work / "output/session.md").write_text("# Test session")

    def test_publishes_once_with_original_source_anchors(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            before = now() - timedelta(seconds=5)
            self.assertTrue(eligible(root, self.item, before))
            self.assertFalse(eligible(root, self.item, now()))
            memory = {"version": "snapshot-1", "entities": [], "statements": []}
            process(root, self.item, self.bundle, None, self.fake, memory=memory)
            directory = root / self.item["id"] / self.item["run_id"]
            self.assertEqual(status(directory / "status.json")["status"], "completed")
            analysis = Analysis(root)
            self.assertEqual(set(analysis.files(self.item)), set(FILES))
            for name in CAMPAIGN_EXPORTS:
                self.assertEqual(json.loads(analysis.output(self.item, name)),
                                 {"records": [{"summary": "Test finding."}]})
            self.assertEqual(json.loads((directory / "review-result/memory/campaign.json").read_text()), memory)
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

    def test_incomplete_or_malformed_campaign_exports_are_never_published(self):
        for content in (None, {"records": [{"summary": ""}]}):
            with self.subTest(content=content), TemporaryDirectory() as temp:
                root = Path(temp)

                def corrupt_export(work, model):
                    self.fake(work, model)
                    path = work / "output/lexicon.json"
                    if content is None:
                        path.unlink()
                    else:
                        write_json(path, content)

                with self.assertRaises(ValueError):
                    process(root, self.item, self.bundle, None, corrupt_export)
                self.assertEqual(Analysis(root).files(self.item), [])

    def test_prior_statement_and_current_evidence_are_required_for_corrections(self):
        memory = {"version": "snapshot-1", "entities": [{"id": "character-a"}],
                  "statements": [{"id": "first-claim"}]}
        data = self.changes(memory["version"])
        entity = {"op": "add_entity", "id": "item-b", "type": "item", "name": "Lantern",
                  "aliases": [], "evidence": self.evidence}
        correction = {"op": "correct", "id": "second-claim", "type": "relationship",
                      "subject_id": "character-a", "predicate": "carries", "object_id": "item-b",
                      "support": "observed", "text": "The character retrieved the lantern.",
                      "supersedes": "first-claim", "evidence": self.evidence}
        data["operations"] = [entity, correction]
        verify_changes(data, self.item, {self.segment}, memory)
        for invalid in ({"object_id": "unknown"}, {"supersedes": "unknown"},
                        {"evidence": [self.evidence[0] | {"segment_id": str(uuid4())}]}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                verify_changes(data | {"operations": [entity, correction | invalid]},
                               self.item, {self.segment}, memory)
        with self.assertRaisesRegex(ValueError, "different memory version"):
            verify_changes(data | {"base_memory_version": None}, self.item, {self.segment}, memory)

    def test_unknown_campaign_citation_blocks_publication(self):
        def corrupt(work, model):
            self.fake(work, model)
            alias = {"op": "add_alias", "id": "alias-1", "entity_id": "missing", "alias": "Example",
                     "evidence": [self.evidence[0] | {"run_id": str(uuid4())}]}
            write_json(work / "output/campaign-changes.json", self.changes() | {"operations": [alias]})

        with TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaisesRegex(ValueError, "cite an existing segment"):
                process(root, self.item, self.bundle, None, corrupt)
            self.assertEqual(Analysis(root).files(self.item), [])
