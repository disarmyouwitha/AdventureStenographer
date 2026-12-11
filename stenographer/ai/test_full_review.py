"""Synthetic tests for a single full-session pass and inline human decisions."""

import unittest

from . import test_ai
from .contracts import CODEX_CONFIG, GenerationRequest
from .jobs import AIJobs
from ..contracts.session_package import PackageError
from ..web.library import Conflict


class FullReviewTests(unittest.TestCase):
    setUp = test_ai.AITests.setUp
    add_transcript = test_ai.AITests.add_transcript

    def prepare(self):
        self.jobs = AIJobs(self.library, CODEX_CONFIG)
        self.server.ai = self.jobs
        self.capabilities = {"provider": "codex", "tasks": ["proofread", "extract"]}
        self.session = self.add_transcript([
            (i * 100, i * 100 + 90, "SPEAKER_00", f"take the kee {i}") for i in range(62)
        ])
        self.world = self.jobs.semantic.world
        self.world.create("Synthetic campaign")
        self.world.add_session(self.session, 1)
        self.player = self.world.add_entity({"kind": "player", "name": "Lee"})
        self.character = self.library.save_character({"name": "Dodo"})["id"]
        self.transcript = self.library.transcript(self.session)
        return self.transcript["segments"]

    def claim(self, task):
        queued, = self.jobs.enqueue({"task": task, "session_id": self.session})
        job = self.jobs.claim(self.capabilities)
        self.assertEqual(job["id"], queued["id"])
        return job

    def finish(self, job, records):
        return self.jobs.complete(job["id"], job["lease"], {"suggestions": records})

    def test_cleanup_and_inline_attribution(self):
        first, *_, last = self.prepare()
        self.library.revise_dialogue({"session_id": self.session, "run_id": self.transcript["run_id"],
            "segment_id": last["id"], "revision": 0, "text": "Verified by a human"}, actor="DM")
        job = self.claim("proofread")
        context = job["context"]
        self.assertEqual(job["model"], CODEX_CONFIG["model"])
        self.assertEqual(len(context["segments"]), 62)
        self.assertEqual(context["characters"][0]["name"], "Dodo")
        self.assertEqual(context["players"][0]["name"], "Lee")
        self.assertFalse(context["segments"][-1]["editable"])
        response = {"segment_id": first["id"], "segment_revision": 0}
        evidence = {"reason": "Introduced themselves across the session", "evidence": [first["id"], last["id"]]}
        output = [
            {"kind": "cleanup", "text": "Take the key 0.", **response},
            {"kind": "speaker_character", "identity_id": self.character, **response, **evidence},
            {"kind": "player", "identity_id": self.player, **response, **evidence},
        ]
        with self.assertRaises(PackageError):
            self.finish(job, [*output, {"kind": "cleanup", "segment_id": last["id"],
                                        "segment_revision": 1, "text": "Overwrite a human"}])
        self.assertEqual(self.library.transcript(self.session)["segments"][0]["text"], first["text"])
        self.finish(job, output)
        self.finish(job, output)
        result = self.library.transcript(self.session)
        self.assertEqual(result["segments"][0]["text"], "Take the key 0.")
        self.assertEqual(result["segments"][0]["original_text"], first["text"])
        self.assertEqual(result["segments"][-1]["text"], "Verified by a human")
        self.assertEqual(self.jobs.detail(job["id"])["cleaned_lines"], 1)
        status, payload = test_ai.AITests.request(self, "GET", f"/api/sessions/{self.session}")
        self.assertEqual(status, 200)
        suggestions = payload["ai_review"]
        self.assertEqual({entry["kind"] for entry in suggestions}, {"speaker_character", "player"})
        for suggestion in suggestions:
            status, _ = test_ai.AITests.request(self, "POST", "/api/ai/attribution/decision",
                {"id": suggestion["id"], "decision": "accepted"})
            self.assertEqual(status, 200)
        result = self.library.transcript(self.session)
        self.assertEqual(result["assignments"][0]["character_id"], self.character)
        self.assertEqual(result["assignments"][0]["scope"], "speaker")
        self.assertEqual(result["speaker_players"]["SPEAKER_00"], "Lee")
        self.assertEqual(self.jobs.transcript_review(self.session, result["run_id"]), [])

    def test_character_from_world_only_can_be_accepted_without_a_duplicate_identity(self):
        first, *_ = self.prepare()
        world_character = self.world.add_entity({"kind": "character", "name": "Mira", "character_role": "npc"})
        job = self.claim("proofread")
        self.assertIn(world_character, {item["id"] for item in job["context"]["characters"]})
        self.finish(job, [{"kind": "character", "segment_id": first["id"], "segment_revision": 0,
                           "identity_id": world_character, "evidence": [first["id"]], "reason": "Identifies herself."}])
        suggestion, = self.jobs.transcript_review(self.session, self.transcript["run_id"])
        self.jobs.decide_attribution({"id": suggestion["id"], "decision": "accepted"}, "DM")
        self.assertEqual(self.library.transcript(self.session)["assignments"][0]["character_id"], world_character)
        self.assertIn(world_character, {entry["id"] for entry in self.library.characters()})

    def test_world_cites_both_ends_of_cleaned_session(self):
        first, *_, last = self.prepare()
        run = self.transcript["run_id"]
        self.library.revise_dialogue({"session_id": self.session, "run_id": run,
            "segment_id": last["id"], "revision": 0, "text": "The company reached the Archive."}, actor="DM")
        job = self.claim("extract")
        self.assertTrue(job["context"]["full_session"])
        self.assertEqual(len(job["context"]["segments"]), 62)
        self.assertEqual(job["context"]["segments"][-1]["text"], "The company reached the Archive.")
        evidence = [{"run_id": run, "segment_id": first["id"], "segment_revision": 0},
                    {"run_id": run, "segment_id": last["id"], "segment_revision": 1}]
        result = self.finish(job, [{"kind": "entity", "payload": {"kind": "location", "name": "Archive"},
                                   "evidence": evidence}])
        proposals = self.jobs.semantic.proposals(result["world_run_id"])
        self.assertEqual(proposals[0]["status"], "pending")

    def test_changed_source_rejects_automatic_cleanup(self):
        first, *_ = self.prepare()
        job = self.claim("proofread")
        self.library.revise_dialogue({"session_id": self.session, "run_id": self.transcript["run_id"],
            "segment_id": first["id"], "revision": 0, "text": "I checked the audio."}, actor="DM")
        with self.assertRaises(Conflict):
            self.finish(job, [{"kind": "cleanup", "segment_id": first["id"], "segment_revision": 0, "text": "New text"}])

    def test_full_schema_advertises_edits_instead_of_offsets(self):
        request = GenerationRequest("proofread", {}, 1, "proofread-v2", CODEX_CONFIG["model"])
        self.assertIn("entire", request.instructions())
        schema = request.output_schema()["properties"]["suggestions"]
        self.assertGreater(schema["maxItems"], 48)
        self.assertIn("text", schema["items"]["oneOf"][0]["properties"])
