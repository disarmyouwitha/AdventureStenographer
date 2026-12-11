"""Leases, evidence validation and human decisions through the local HTTP origin."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Thread
import unittest
from uuid import uuid4

from .codex import CodexProvider
from .contracts import AI_WORKER_API, GenerationRequest
from .evaluate import evaluate
from .fixture import FixtureProvider
from .jobs import AIJobs
from .worker import AIWorker
from ..contracts.session_package import PackageError, normalize_run
from ..contracts.worker import JOB_API
from ..persistence.database import MySQL
from ..persistence.migrate import TRANSFER_TABLES
from ..persistence.test_migrate import clear_test_rows
from ..web.access import Membership
from ..web.library import Conflict, Library
from ..web.server import LocalServer
from ..world.demo import FIXTURE, seed


class AITests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        config = os.environ.get("STENOGRAPHER_MYSQL_TEST_CONFIG")
        mysql = MySQL.from_file(config) if config else None
        if mysql:
            if not mysql.settings["database"].endswith("rehearsal"):
                raise ValueError("AI tests need an isolated rehearsal schema.")
            with closing(mysql.connect()) as db:
                if any(db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() for table in TRANSFER_TABLES):
                    raise ValueError("AI tests need an empty rehearsal schema.")
                db.execute("INSERT INTO library_settings VALUES (1, ?)", (str(uuid4()),))
                db.db.commit()
            self.addCleanup(clear_test_rows, mysql)
        self.library = Library(Path(temp.name) / "library.sqlite3", mysql=mysql)
        self.token = "synthetic-rehearsal-ai-token-123456"
        self.transcription_token = "synthetic-worker-token-for-whisperx"
        self.server = LocalServer(0, self.library, self.transcription_token, ai_token=self.token, world=True)
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        self.jobs = AIJobs(self.library)
        self.capabilities = {"provider": "fixture", "tasks": ["proofread"]}

    def request(self, method, path, data=None, *, token=None, origin=None):
        headers = {"Content-Type": "application/json", "Origin": origin or self.server.origin}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        with closing(HTTPConnection(*self.server.server_address, timeout=5)) as conn:
            conn.request(method, path, json.dumps(data) if data is not None else None, headers)
            with conn.getresponse() as response:
                return response.status, json.load(response)

    def add_transcript(self, lines):
        ident = str(uuid4())
        manifest, transcript = normalize_run(
            campaign_id=self.library.campaign_id, session_id=ident,
            run={"run_id": f"synthetic-ai-{ident}", "completed_at": "2026-12-10T00:00:00+00:00",
                 "model": "fixture", "source": {"filename": "Synthetic only.wav", "sha256": sha256(ident.encode()).hexdigest()}},
            transcript={"language": "en", "segments": [
                {"start": start / 1000, "end": end / 1000, "speaker": label, "text": line, "words": []}
                for start, end, label, line in lines
            ]},
        )
        self.library.save(manifest, transcript, "Synthetic review")
        return ident

    def test_hosted_codex_keeps_worker_access_local_and_requires_review(self):
        origin = "https://proofreading.example.test"
        server = LocalServer(0, self.library, self.transcription_token, origin, 1024**3,
                             ai_token=self.token, invite_only=True, codex_ai=True, world=True)
        self.addCleanup(server.server_close)
        thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        members = Membership(self.library)
        members.grant("proofreader", "admin")
        members.grant("reader", "member")
        original = "I will recieve the parcel tomorrow."
        session = self.add_transcript([[0, 1500, "SPEAKER_00", original]])
        route = "/api/ai/jobs"
        claim = AI_WORKER_API + "/claim"
        capabilities = {"provider": "codex", "tasks": ["proofread"]}
        payload = {"task": "proofread", "session_id": session}

        def request(method, path, data=None, *, actor="proofreader", local=False, token=None):
            headers = {"Host": server.local_host if local else server.host, "Origin": origin,
                       "Content-Type": "application/json"}
            if actor:
                headers["X-Stenographer-User"] = actor
            if token:
                headers["Authorization"] = f"Bearer {token}"
            with closing(HTTPConnection(*server.server_address, timeout=5)) as conn:
                conn.request(method, path, json.dumps(data) if data is not None else None, headers)
                with conn.getresponse() as response:
                    return response.status, json.load(response)

        self.assertEqual(request("GET", "/api/library")[1]["ai_tasks"], ["proofread", "extract"])
        self.assertFalse(request("GET", "/api/library", actor="reader")[1]["ai_enabled"])
        self.assertEqual(request("GET", route, actor="reader")[0], 403)
        self.assertEqual(request("POST", route, payload, actor="reader")[0], 403)
        self.assertEqual(request("POST", route, {**payload, "task": "extract"})[0], 404)
        status, queued = request("POST", route, payload)
        self.assertEqual(status, 202)
        job, = queued["jobs"]
        self.assertEqual(request("POST", claim, capabilities, token=self.token)[0], 404)
        self.assertEqual(request("POST", claim, capabilities, token=self.transcription_token, local=True)[0], 401)
        self.assertEqual(request("POST", claim, {**capabilities, "tasks": ["unknown"]},
                                 token=self.token, local=True)[0], 400)
        world = server.world
        world.create("Synthetic Codex World")
        scene = self.add_transcript([
            [2000, 3500, "SPEAKER_00", "Mira picked up the Ember Key and put it in her pocket. Mira now carries the Ember Key."],
            [4000, 5500, "SPEAKER_00", "Earlier, someone guessed that Orrin might have taken the Ember Key. Nobody saw him take it."],
        ])
        world.add_session(scene, 1)
        item = world.add_entity({"kind": "item", "name": "Ember Key"})
        mira = world.add_entity({"kind": "character", "name": "Mira", "character_role": "npc"})
        orrin = world.add_entity({"kind": "character", "name": "Orrin", "character_role": "npc"})
        actual, rumor = self.library.transcript(scene)["segments"]
        extraction = {"task": "extract", "session_id": scene, "segment_ids": [actual["id"], rumor["id"]]}
        self.assertEqual(request("POST", route, extraction, actor="reader")[0], 403)
        status, queued = request("POST", route, extraction)
        self.assertEqual(status, 202)
        extraction_job, = queued["jobs"]
        if os.environ.get("STENOGRAPHER_TEST_CODEX") != "1":
            return

        worker = AIWorker(server.local_origin, self.token, CodexProvider(), ["proofread", "extract"])
        self.assertTrue(worker.process_one())
        detail = request("GET", f"{route}/{job['id']}")[1]
        self.assertEqual(detail["status"], "completed", detail.get("error_code"))
        suggestion = next(item for item in detail["suggestions"] if item["patch"].get("replacement") == "receive")
        self.assertEqual(suggestion["status"], "pending")
        self.assertEqual(self.library.transcript(session)["segments"][0]["text"], original)
        decision = {"id": suggestion["id"], "revision": 0, "decision": "accepted", "reason": "Verified synthetic typo."}
        self.assertEqual(request("POST", "/api/ai/editorial/decision", decision, actor="reader")[0], 403)
        self.assertEqual(request("POST", "/api/ai/editorial/decision", decision)[0], 200)
        self.assertEqual(self.library.transcript(session)["segments"][0]["text"], original.replace("recieve", "receive"))

        self.assertTrue(worker.process_one())
        detail = request("GET", f"{route}/{extraction_job['id']}")[1]
        self.assertEqual(detail["status"], "completed", detail.get("error_code"))
        proposals = server.semantic.proposals(detail["world_run_id"])
        self.assertTrue(proposals, "Codex should propose the witnessed acquisition.")
        self.assertFalse(any(p["kind"] == "event" and p["payload"].get("recipient_id") == orrin for p in proposals))
        acquisition = next(p for p in proposals if p["kind"] == "event" and p["payload"]["kind"] == "acquisition"
                           and p["payload"].get("item_id") == item and p["payload"].get("recipient_id") == mira)
        review = "/api/world/review"
        self.assertIn(acquisition["id"], [entry["id"] for entry in request("GET", review)[1]["entries"]])
        proposal = request("GET", f"{review}/{acquisition['id']}")[1]
        self.assertEqual(proposal["status"], "pending")
        self.assertIn(actual["id"], [anchor["segment_id"] for anchor in proposal["evidence"]])
        self.assertIsNone(world.detail(item)["holder_id"])
        decision = {"id": proposal["id"], "decision": "accepted", "reason": "Confirmed in the synthetic dialogue.",
                    "context_revision": proposal["context_revision"], "decision_revision": proposal["decision_revision"]}
        self.assertEqual(request("POST", review + "/decision", decision, actor="reader")[0], 403)
        self.assertEqual(request("POST", review + "/decision", decision)[0], 200)
        self.assertEqual(request("POST", review + "/decision", decision)[0], 409)
        self.assertEqual(world.detail(item)["holder_id"], mira)
        reviewed = request("GET", f"{review}/{acquisition['id']}")[1]
        self.assertEqual(reviewed["decisions"][0]["actor"], "proofreader")

    def test_editorial_worker_and_human_approval_before_world_is_configured(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        session = self.add_transcript(fixture["sessions"][0]["dialogue"])
        self.assertIsNone(self.jobs.semantic.world.roster()["campaign"])
        for token in (None, self.transcription_token):
            self.assertEqual(self.request("POST", AI_WORKER_API + "/claim", self.capabilities, token=token)[0], 401)
        self.assertEqual(self.request("POST", JOB_API + "/claim", {}, token=self.token)[0], 401)
        payload = {"task": "proofread", "session_id": session,
                   "expected_source": self.library.transcript(session)["snapshot_version"]}
        self.assertEqual(self.request("POST", "/api/ai/jobs", payload, origin="http://foreign.test")[0], 403)
        status, result = self.request("POST", "/api/ai/jobs", payload)
        self.assertEqual(status, 202)
        (job,) = result["jobs"]
        self.assertEqual(self.request("POST", "/api/ai/jobs", payload)[1], result)
        worker = AIWorker(self.server.origin, self.token, FixtureProvider(), ["proofread"])
        self.assertTrue(worker.process_one())
        self.assertFalse(worker.process_one())
        detail = self.request("GET", "/api/ai/jobs/" + job["id"])[1]
        self.assertEqual(detail["status"], "completed")
        self.assertNotIn("snapshot", detail)
        self.assertNotIn("lease", detail)
        self.assertEqual(detail["prompt_version"], "proofread-v1")
        self.assertEqual(detail["schema_version"], 1)
        self.assertEqual(len(detail["input_digest"]), 64)
        patch = next(item for item in detail["suggestions"] if item["kind"] == "word_correction")
        flag = next(item for item in detail["suggestions"] if item["kind"] == "speaker_boundary")
        self.assertEqual(flag["patch"], {})
        self.assertTrue(all(line["physical_player"] is None for line in flag["evidence"]))
        stored = self.library.transcript(session)
        self.assertTrue(all("revision" not in line for line in stored["segments"]))
        before = next(line for line in stored["segments"] if line["id"] == patch["segment_id"])
        decision = {"id": patch["id"], "revision": 0, "decision": "accepted", "replacement": "Tide Compass",
                    "reason": "Verified scene in the synthetic reference."}
        self.assertEqual(self.request("POST", "/api/ai/editorial/decision", decision), (200, {"status": "accepted", "applied_revision": 1}))
        self.assertEqual(self.request("POST", "/api/ai/editorial/decision", decision)[0], 409)
        history = self.library.segment_history(session, before["id"])
        self.assertEqual(history["original"], before["text"])
        self.assertEqual(history["revisions"][0]["actor"], "Local editor")
        after = next(line for line in self.library.transcript(session)["segments"] if line["id"] == before["id"])
        self.assertEqual(after["start_ms"], before["start_ms"])
        self.assertEqual(after["speaker"], before["speaker"])
        self.assertIn("Tide Compass", after["text"])
        self.assertEqual(self.request("POST", "/api/ai/jobs", payload)[0], 409)
        applied = next(item for item in self.jobs.detail(job["id"])["suggestions"] if item["id"] == patch["id"])
        self.assertFalse(applied["source_changed"])
        self.assertEqual(applied["decisions"][0]["applied_revision"], 1)
        supporting = flag["evidence"][0]
        self.library.revise_dialogue({"session_id": session, "run_id": stored["run_id"], "segment_id": supporting["segment_id"],
                                     "revision": 0, "text": "A different question appeared in the notes."})
        changed = next(item for item in self.jobs.detail(job["id"])["suggestions"] if item["id"] == flag["id"])
        self.assertTrue(changed["source_changed"])

    def test_historian_runs_while_proofreading_remains_leased(self):
        world, sessions, entities = seed(self.library)
        ident = sessions[1]
        self.jobs.enqueue({"task": "proofread", "session_id": ident})
        editorial = self.jobs.claim(self.capabilities)
        lines = self.library.transcript(ident)["segments"]
        (queued,) = self.jobs.enqueue({"task": "extract", "session_id": ident, "segment_ids": [line["id"] for line in lines]})
        worker = AIWorker(self.server.origin, self.token, FixtureProvider(), ["extract"])
        self.assertTrue(worker.process_one())
        self.assertEqual(self.jobs.detail(editorial["id"])["status"], "processing")
        run_id = self.jobs.detail(queued["id"])["world_run_id"]
        (proposal,) = self.jobs.semantic.proposals(run_id)
        self.assertEqual(proposal["status"], "pending")
        self.assertEqual(world.detail(entities["Tide Compass"])["ownership_state"], "unknown")
        worker.post("complete", {"suggestions": FixtureProvider().generate(GenerationRequest(
            "proofread", editorial["context"], editorial["schema_version"], editorial["prompt_version"], editorial["model"],
        ))}, editorial)
        hints = self.jobs.detail(editorial["id"])["suggestions"]
        self.assertTrue(any(item["patch"] and item["patch"]["original"] == "Low Lanturn"
                            and item["patch"]["replacement"] == "Low Lantern" for item in hints))

    def test_claim_recovery_retry_and_cancellation(self):
        session = self.add_transcript([(100, 500, "SPEAKER_00", "A synthetic line.")])
        (job,) = self.jobs.enqueue({"task": "proofread", "session_id": session})
        barrier = Barrier(2)
        def claim(_):
            barrier.wait(timeout=3)
            return self.jobs.claim(self.capabilities)
        with ThreadPoolExecutor(max_workers=2) as pool:
            leases = list(pool.map(claim, range(2)))
        original, = [lease for lease in leases if lease is not None]
        with closing(self.library.connect()) as db, db:
            db.execute("UPDATE ai_jobs SET lease_expires=0 WHERE id=?", (job["id"],))
        active = self.jobs.claim(self.capabilities)
        self.assertNotEqual(active["lease"], original["lease"])
        with self.assertRaises(Conflict):
            self.jobs.complete(job["id"], original["lease"], {"suggestions": []})
        self.jobs.fail(job["id"], active["lease"], {"code": "provider_failed"})
        self.assertEqual(self.jobs.change_status(job["id"], "retry"), {"status": "queued"})
        active = self.jobs.claim(self.capabilities)
        self.assertEqual(self.jobs.change_status(job["id"], "cancel"), {"status": "cancelled"})
        with self.assertRaises(Conflict):
            self.jobs.heartbeat(job["id"], active["lease"], {})

    def test_bounded_chunks_overlap_validation_and_completion_replay(self):
        session = self.add_transcript([(1000 * i, 1000 * i + 500, "SPEAKER_00", "One line about the tide compas.")
                                       for i in range(75)])
        request = {"task": "proofread", "session_id": session}
        jobs = self.jobs.enqueue(request)
        self.assertEqual(len(jobs), 4)
        self.assertEqual(self.jobs.enqueue(request), jobs)
        all_core = set()
        for _ in jobs:
            work = self.jobs.claim(self.capabilities)
            context = work["context"]
            core = {line["segment_id"] for line in context["segments"] if line["editable"]}
            self.assertLessEqual(len(core), 24)
            self.assertLessEqual(len(context["segments"]), 28)
            self.assertFalse(all_core & core)
            all_core |= core
            overlap = next(line for line in context["segments"] if not line["editable"])
            invalid = {"kind": "word_correction", "segment_id": overlap["segment_id"], "segment_revision": 0,
                       "start": 0, "end": 3, "original": "One", "replacement": "Any",
                       "reason": "Invalid overlap edit.", "evidence": [overlap["segment_id"]]}
            with self.assertRaises(PackageError):
                self.jobs.complete(work["id"], work["lease"], {"suggestions": [invalid]})
            done = self.jobs.complete(work["id"], work["lease"], {"suggestions": []})
            self.assertEqual(self.jobs.complete(work["id"], work["lease"], {"suggestions": []}), done)
            with self.assertRaises(Conflict):
                self.jobs.complete(work["id"], work["lease"], {"suggestions": [invalid]})
        self.assertEqual(len(all_core), 75)

    def test_provider_can_use_versioned_prompt_and_schema_without_database_access(self):
        request = GenerationRequest("proofread", {}, 1, "proofread-v1", "fixture-v1")
        schema = request.output_schema()
        choices = schema["properties"]["suggestions"]["items"]["oneOf"]
        self.assertEqual([item["properties"]["kind"]["enum"][0] for item in choices],
                         ["word_correction", "speaker_boundary"])
        self.assertIn("zero-based Unicode character offsets", request.instructions())
        historic = GenerationRequest("extract", {}, 1, "extract-v1", "fixture-v1")
        self.assertIn("canonical IDs", historic.instructions())
        self.assertEqual(len(historic.output_schema()["properties"]["suggestions"]["items"]["oneOf"]), 3)

    def test_fixture_evaluation_reports_editorial_ownership_and_unscored_scenes(self):
        baseline = evaluate(FixtureProvider(), "fixture-v1")
        self.assertEqual(baseline["proofreading"]["matched"], 5)
        self.assertEqual(baseline["ownership"]["matched"], 3)
        self.assertEqual(baseline["unsupported_confirmations"], [])
        self.assertTrue(any(row["kind"] == "discovery" for row in baseline["unscored_world_fixtures"]))
