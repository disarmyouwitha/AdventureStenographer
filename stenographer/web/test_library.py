from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
from http.client import HTTPConnection
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from .library import Library, StenographerRuns
from .server import LocalServer
from ..contracts.session_package import PackageError
from ..contracts.worker import JOB_API
from ..worker.__main__ import Worker, WorkerError


class LocalLibraryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.library = Library(self.root / "library.sqlite3")
        self.runs = self.root / "runs"
        self.run_id = "synthetic-example"
        self.run = {
            "run_id": self.run_id, "completed_at": "2026-12-09T23:00:00+00:00",
            "model": "test-model", "source": {"sha256": "5" * 64, "filename": "Synthetic session.wav"},
        }
        self.transcript = {"language": "en", "segments": [
            {
                "start": 0.123, "end": 1.25, "speaker": "SPEAKER_00", "text": "<em>hello</em>",
                "words": [{"start": 0.123, "end": 1.25, "word": "hello", "speaker": "SPEAKER_00"}],
            },
            {"start": 1.3, "end": 2.4, "text": "Goodbye", "words": []},
        ]}
        self.write_run(self.run)
        self.worker_token = "synthetic-test-token-for-the-worker"
        self.server = LocalServer(0, self.library, self.worker_token)
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def write_run(self, run):
        folder = self.runs / run["run_id"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "run.json").write_text(json.dumps(run), encoding="utf-8")
        (folder / "transcript.json").write_text(json.dumps(self.transcript), encoding="utf-8")

    def api(self, method, path, data=None, **headers):
        if isinstance(data, dict):
            headers.setdefault("Content-Type", "application/json")
            data = json.dumps(data).encode()
        if method == "POST":
            headers.setdefault("Origin", self.server.origin)
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as conn:
            conn.request(method, path, body=data, headers=headers)
            response = conn.getresponse()
            return response.status, json.loads(response.read())

    def save_run(self):
        run = StenographerRuns(self.runs).prepare(self.run_id, self.library.campaign_id)
        return self.library.save(*run)

    def test_save_and_reopen_keep_original_word_evidence(self):
        self.assertEqual(self.library.sessions(), [])
        result = self.save_run()
        self.assertEqual(result["status"], "saved")
        reopened = Library(self.library.database)
        self.assertEqual(reopened.campaign_id, self.library.campaign_id)
        self.assertEqual(reopened.sessions()[0]["title"], "Synthetic session")
        code, transcript = self.api("GET", f"/api/sessions/{result['session_id']}")
        self.assertEqual(code, 200)
        self.assertEqual(transcript["segments"][0]["text"], "<em>hello</em>")
        self.assertEqual(transcript["segments"][0]["start_ms"], 123)
        with closing(reopened.connect()) as db:
            stored = json.loads(db.execute("SELECT transcript FROM sessions").fetchone()[0])
        self.assertEqual(stored["segments"][0]["words"][0]["speaker"], "SPEAKER_00")

    def test_concurrent_saves_of_same_run_are_idempotent(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.save_run(), range(2)))
        self.assertEqual(sorted(result["status"] for result in results), ["duplicate", "saved"])
        self.assertEqual(len(self.library.sessions()), 1)

    def test_different_run_for_same_recording_does_not_replace_session(self):
        saved = self.save_run()
        self.run_id = "other-run"
        self.write_run({**self.run, "run_id": self.run_id})
        conflict = self.save_run()
        self.assertEqual(conflict["status"], "conflict")
        self.assertEqual(conflict["session_id"], saved["session_id"])
        self.assertEqual(len(self.library.sessions()), 1)

    def test_legacy_import_routes_are_unavailable(self):
        for route in ("/api/import/preview", "/api/import/save"):
            self.assertEqual(self.api("POST", route, {"run_id": self.run_id})[0], 404)
        self.assertEqual(self.library.sessions(), [])

    def test_cross_origin_host_and_worker_run_path_checks(self):
        self.assertEqual(self.api("GET", "/api/library", Host="example.invalid")[0], 403)
        self.assertEqual(self.api("POST", "/api/jobs", {}, Origin="https://example.invalid")[0], 403)
        runs = StenographerRuns(self.runs)
        (self.runs / "linked-run").symlink_to(self.runs / self.run_id, target_is_directory=True)
        for run_id in ("../other", "linked-run"):
            with self.assertRaises(PackageError):
                runs.prepare(run_id, self.library.campaign_id)
        self.assertEqual(self.library.sessions(), [])

    def test_trash_frees_source_and_restore_preserves_assignments(self):
        saved = self.save_run()
        session_id = saved["session_id"]
        _, character = self.api("POST", "/api/characters", {"name": "Example character"})
        segment_id = self.library.transcript(session_id)["segments"][0]["id"]
        assignment = {"session_id": session_id, "scope": "segment", "target": segment_id,
                      "revision": 0, "character_id": character["id"]}
        self.assertEqual(self.api("POST", "/api/assignments", assignment)[0], 200)
        self.assertEqual(self.api("POST", "/api/assignments", assignment)[0], 409)
        _, removed = self.api("POST", "/api/sessions/trash", {"id": session_id})
        self.assertEqual(self.api("GET", f"/api/sessions/{session_id}")[0], 404)
        self.assertEqual(self.save_run()["status"], "saved")
        self.assertEqual(self.api("POST", "/api/sessions/restore", {"id": removed["trash_id"]})[0], 409)
        self.api("POST", "/api/sessions/trash", {"id": session_id})
        self.assertEqual(self.api("POST", "/api/sessions/restore", {"id": removed["trash_id"]})[0], 200)
        transcript = self.library.transcript(session_id)
        self.assertEqual(transcript["segments"][0]["speaker"], "SPEAKER_00")
        self.assertEqual(transcript["assignments"][0]["character_id"], character["id"])

    def test_character_rename_and_speaker_default_use_session_scope(self):
        saved = self.save_run()
        _, character = self.api("POST", "/api/characters", {"name": "Example character"})
        edit = {"id": character["id"], "revision": 1, "name": "Updated character"}
        self.assertEqual(self.api("POST", "/api/characters", edit)[0], 200)
        self.assertEqual(self.api("POST", "/api/characters", edit)[0], 409)
        assignment = {"session_id": saved["session_id"], "scope": "speaker", "target": "SPEAKER_55",
                      "revision": 0, "character_id": character["id"]}
        self.assertEqual(self.api("POST", "/api/assignments", assignment)[0], 400)
        assignment["target"] = "SPEAKER_00"
        self.assertEqual(self.api("POST", "/api/assignments", assignment)[0], 200)

    def test_queue_upload_is_streamed_persistent_and_claimed_in_order(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "first.mp3", "X-Speaker-Count": "5"}
        code, first = self.api("POST", "/api/jobs", b"synthetic test upload", **headers)
        self.assertEqual(code, 202)
        headers["X-Audio-Name"] = "second.wav"
        code, second = self.api("POST", "/api/jobs", b"second synthetic test upload", **headers)
        self.assertEqual(code, 202)
        restored = LocalServer(0, Library(self.library.database))
        self.addCleanup(restored.server_close)
        self.assertIsNone(restored.jobs.claim())
        restored.jobs.prepare_waiting(first["id"])
        restored.jobs.prepare_waiting(second["id"])
        first_claim = restored.jobs.claim()
        self.assertEqual(first_claim["id"], first["id"])
        self.assertIsNone(restored.jobs.claim())
        restored.jobs.fail(first_claim["id"], first_claim["lease"], {"message": "Synthetic failure"})
        self.assertEqual(restored.jobs.claim()["id"], second["id"])
        self.assertIsNone(restored.jobs.claim())
        self.assertEqual(first["speakers"], 5)
        self.assertEqual((restored.jobs.directory / first["id"] / "first.mp3").read_bytes(), b"synthetic test upload")

    def test_queue_rejects_invalid_audio_selection(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "bad.txt"}
        self.assertEqual(self.api("POST", "/api/jobs", b"text", **headers)[0], 400)
        headers.update({"X-Audio-Name": "valid.wav", "X-Speaker-Count": "0"})
        self.assertEqual(self.api("POST", "/api/jobs", b"test data", **headers)[0], 400)
        self.assertEqual(self.api("GET", "/api/jobs")[1]["jobs"], [])

    def test_upload_waits_until_transcribe_is_clicked_even_with_old_auto_header(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "manual.mp3", "X-Start-Mode": "auto"}
        code, job = self.api("POST", "/api/jobs", b"synthetic test upload", **headers)
        self.assertEqual(code, 202)
        self.assertEqual(job["status"], "waiting")
        self.assertIsNone(self.server.jobs.claim())
        code, started = self.api("POST", "/api/jobs/start", {"id": job["id"]})
        self.assertEqual(code, 200)
        self.assertEqual(started["status"], "queued")
        self.assertEqual(self.server.jobs.claim()["id"], job["id"])

    def test_exact_recording_attachment_and_byte_range(self):
        original = b"0123456789"
        self.run["source"]["sha256"] = hashlib.sha256(original).hexdigest()
        self.write_run(self.run)
        saved = self.save_run()
        session = f"/api/sessions/{saved['session_id']}"
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "synthetic.mp3"}
        self.assertEqual(self.api("POST", session + "/audio", b"different", **headers)[0], 400)
        self.assertFalse(self.api("GET", session)[1]["audio_available"])
        self.assertEqual(self.api("POST", session + "/audio", original, **headers)[0], 200)
        self.assertTrue(self.api("GET", session)[1]["audio_available"])
        for requested, expected_status, body, range_header in (
            ("bytes=3-5", 206, b"345", "bytes 3-5/10"),
            ("bytes=-2", 206, b"89", "bytes 8-9/10"),
            ("bytes=10-", 416, b"", "bytes */10"),
        ):
            with closing(HTTPConnection(*self.server.server_address, timeout=3)) as conn:
                conn.request("GET", session + "/audio", headers={"Range": requested})
                response = conn.getresponse()
                self.assertEqual(response.status, expected_status)
                self.assertEqual(response.getheader("Content-Range"), range_header)
                self.assertEqual(response.read(), body)
        self.assertEqual(self.api("GET", session + "/audio", **{"Sec-Fetch-Site": "cross-site"})[0], 403)

    def test_dialogue_edit_conflict_history_and_trash_restore(self):
        saved = self.save_run()
        session_id = saved["session_id"]
        segment_id = self.library.transcript(session_id)["segments"][0]["id"]
        change = {"session_id": session_id, "segment_id": segment_id, "run_id": self.run_id,
                  "revision": 0, "text": "Corrected dialogue"}
        self.assertEqual(self.api("POST", "/api/dialogue", change)[1]["revision"], 1)
        self.assertEqual(self.api("POST", "/api/dialogue", change)[0], 409)
        self.assertEqual(self.api("POST", "/api/dialogue", {**change, "run_id": "other-run", "revision": 1})[0], 409)
        self.assertEqual(self.api("POST", "/api/dialogue", {**change, "text": "<em>hello</em>", "revision": 1})[1]["revision"], 2)
        _, removed = self.api("POST", "/api/sessions/trash", {"id": session_id})
        self.assertEqual(self.api("POST", "/api/sessions/restore", {"id": removed["trash_id"]})[0], 200)
        code, history = self.api("GET", f"/api/sessions/{session_id}/segments/{segment_id}/history")
        self.assertEqual(code, 200)
        self.assertEqual(history["original"], "<em>hello</em>")
        self.assertEqual([r["text"] for r in history["revisions"]], ["<em>hello</em>", "Corrected dialogue"])

    def test_remote_worker_lease_and_result_are_bound_to_the_original_audio(self):
        original = b"synthetic recording"
        upload = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav", "X-Speaker-Count": "2"}
        _, queued = self.api("POST", "/api/jobs", original, **upload)
        auth = {"Authorization": "Bearer " + self.worker_token}
        self.assertEqual(self.api("POST", JOB_API + "/claim", {})[0], 401)
        self.assertIsNone(self.api("POST", JOB_API + "/claim", {}, **auth)[1]["job"])
        self.api("POST", "/api/jobs/start", {"id": queued["id"]})
        _, result = self.api("POST", JOB_API + "/claim", {}, **auth)
        job = result["job"]
        self.assertEqual(job["sha256"], hashlib.sha256(original).hexdigest())
        self.assertIsNone(self.api("POST", JOB_API + "/claim", {}, **auth)[1]["job"])
        self.assertNotIn("lease", self.api("GET", "/api/jobs")[1]["jobs"][0])
        job_url = f"{JOB_API}/{job['id']}"
        self.assertEqual(self.api("GET", job_url + "/audio")[0], 401)
        auth["X-Job-Lease"] = job["lease"]
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as client:
            client.request("GET", job_url + "/audio", headers=auth)
            response = client.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.read(), original)
        worker = Worker(self.server.local_origin, self.worker_token)
        with patch("stenographer.worker.__main__.DOWNLOAD_RANGE_BYTES", 5):
            with tempfile.TemporaryDirectory() as directory:
                downloaded = worker.download(job, Path(directory))
                self.assertEqual(downloaded.read_bytes(), original)
            with tempfile.TemporaryDirectory() as directory:
                with self.assertRaisesRegex(WorkerError, "did not match"):
                    worker.download({**job, "sha256": "0" * 64}, Path(directory))
        self.assertEqual(self.api("POST", job_url + "/heartbeat", {"message": "Aligning words"}, **auth)[0], 200)
        result = {"run": {**self.run, "source": {"filename": job["filename"], "bytes": len(original), "sha256": "0" * 64},
                          "min_speakers": 2, "max_speakers": 2, "model": "large-v3", "device": "cuda", "compute_type": "float16"},
                  "transcript": self.transcript}
        self.assertEqual(self.api("POST", job_url + "/complete", result, **auth)[0], 400)
        result["run"]["source"]["sha256"] = job["sha256"]
        code, saved = self.api("POST", job_url + "/complete", result, **auth)
        self.assertEqual((code, saved["status"]), (200, "completed"))
        self.assertEqual(self.api("POST", job_url + "/complete", result, **auth)[1]["session_id"], saved["session_id"])
        self.assertEqual(len(self.library.sessions()), 1)
        self.assertTrue(self.api("GET", f"/api/sessions/{saved['session_id']}")[1]["audio_available"])

    def test_worker_can_reclaim_an_expired_lease_and_stale_worker_cannot_mutate(self):
        upload = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav"}
        _, queued = self.api("POST", "/api/jobs", b"synthetic recording", **upload)
        self.server.jobs.prepare_waiting(queued["id"])
        previous = self.server.jobs.claim()
        with closing(self.library.connect()) as db, db:
            db.execute("UPDATE job_transport SET expires=0 WHERE job_id=?", (previous["id"],))
        resumed = self.server.jobs.claim()
        self.assertEqual(previous["id"], resumed["id"])
        self.assertNotEqual(previous["lease"], resumed["lease"])
        code, _ = self.api("POST", f"{JOB_API}/{previous['id']}/fail", {"message": "stale worker"}, **{
            "Authorization": "Bearer " + self.worker_token, "X-Job-Lease": previous["lease"],
        })
        self.assertEqual(code, 409)

    def test_worker_retries_saved_transcript_after_disconnect_and_restart(self):
        original = b"synthetic recording"
        upload = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav"}
        _, queued = self.api("POST", "/api/jobs", original, **upload)
        self.server.jobs.prepare_waiting(queued["id"])
        worker = Worker(self.server.local_origin, self.worker_token, self.root)
        job = worker.post("claim", {})["job"]
        run = {**self.run, "source": {"filename": job["filename"], "bytes": len(original), "sha256": job["sha256"]},
               "min_speakers": None, "max_speakers": None, "model": "large-v3", "device": "cuda", "compute_type": "float16"}
        fake_output = self.root / "engine-output"
        fake_output.mkdir()
        (fake_output / "run.json").write_text(json.dumps(run))
        (fake_output / "transcript.json").write_text(json.dumps(self.transcript))

        def disconnected(action, payload, claim):
            if action == "complete":
                raise WorkerError("Network unavailable.")
            return Worker.post(worker, action, payload, claim)

        with patch.object(worker, "run_engine", return_value=fake_output), patch.object(worker, "post", side_effect=disconnected):
            with patch("stenographer.worker.__main__.sleep"):
                self.assertFalse(worker.run(job))
        pending = worker.results / f"{job['id']}.json"
        self.assertEqual(pending.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.server.jobs.get(job["id"])["status"], "processing")
        with closing(self.library.connect()) as db, db:
            db.execute("UPDATE job_transport SET expires=0 WHERE job_id=?", (job["id"],))

        restarted = Worker(self.server.local_origin, self.worker_token, self.root)
        fresh_claim = restarted.post("claim", {})["job"]
        self.assertNotEqual(job["lease"], fresh_claim["lease"])
        with patch.object(restarted, "download", side_effect=AssertionError("downloaded again")):
            self.assertTrue(restarted.run(fresh_claim))
        self.assertEqual(self.server.jobs.get(job["id"])["status"], "completed")
        self.assertEqual(len(self.library.sessions()), 1)
        self.assertFalse(pending.exists())

    def test_hosted_browser_and_worker_authentication_are_separate(self):
        self.server.public_origin = self.server.origin = "https://staging.example.org"
        self.server.host = "staging.example.org"
        host = {"Host": self.server.host}
        self.assertEqual(self.api("GET", "/api/library", **host)[0], 401)
        worker = {**host, "Authorization": "Bearer " + self.worker_token}
        self.assertEqual(self.api("GET", "/api/library", **worker)[0], 401)
        self.assertEqual(self.api("POST", JOB_API + "/claim", {}, **worker)[0], 200)
        browser = {**host, "X-Stenographer-User": "editor"}
        self.assertEqual(self.api("GET", "/api/library", **browser)[0], 200)
        self.assertEqual(self.api("POST", JOB_API + "/claim", {}, **browser)[0], 401)
        self.assertEqual(self.api("POST", "/api/characters", {"name": "Example"}, **{
            **browser, "Origin": "https://other.example.org",
        })[0], 403)
        self.assertEqual(self.api("POST", "/api/characters", {"name": "Example"}, **browser)[0], 200)


if __name__ == "__main__":
    unittest.main()
