from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
from io import BytesIO
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
from threading import Barrier, Thread
import unittest
from unittest.mock import patch
from uuid import UUID, uuid4, uuid5
import wave

from .compression import audio_info, sync_directory
from .import_transcript import apply_package, preview_package
from .library import Conflict, Library, StenographerRuns
from ..persistence.testing import rehearsal_database
from .server import LocalServer
from ..contracts.session_package import PackageError, write_package
from ..contracts.worker import JOB_API
from ..investigation.state import Analysis
from ..worker.__main__ import Worker, WorkerError


def synthetic_wav():
    audio = BytesIO()
    with wave.open(audio, "wb") as output:
        output.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        output.writeframes(b"\0" * 32000)
    return audio.getvalue()


class LocalLibraryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.library = Library(rehearsal_database(self))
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
        self.server = LocalServer(0, self.library, self.worker_token, data_dir=self.root)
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

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg audio tools required")
    def test_hosted_wav_compression_preserves_stereo_and_source_identity(self):
        path = self.root / "Test stereo.wav"
        with wave.open(str(path), "wb") as audio:
            audio.setparams((2, 2, 48000, 0, "NONE", "not compressed"))
            audio.writeframes(struct.pack("<hh", 120, -80) * 48000 * 4)
        original = path.read_bytes()
        original_digest = hashlib.sha256(original).hexdigest()
        self.server.jobs.wav_mp3_kbps = 80
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": path.name}
        status, uploaded = self.api("POST", "/api/jobs", original, **headers)
        self.assertEqual((status, uploaded["status"]), (202, "compressing"))
        job_id = uploaded["id"]
        folder = self.server.jobs.directory / job_id
        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": job_id})[0], 409)
        self.assertIsNone(self.server.jobs.claim())
        self.assertTrue(self.server.jobs.compress_next())
        prepared = self.server.jobs.get(job_id)
        self.assertEqual((prepared["status"], prepared["filename"]), ("waiting", "Test stereo.mp3"))
        self.assertFalse((folder / path.name).exists())
        duration, channels = audio_info(folder / prepared["filename"], "mp3")
        self.assertEqual(channels, 2)
        self.assertAlmostEqual(duration, 4, delta=.15)
        self.assertLess(prepared["size"], len(original) // 8)
        self.assertEqual(json.loads((folder / "original.json").read_text())["sha256"], original_digest)

        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": job_id})[0], 200)
        worker = Worker(self.server.local_origin, self.worker_token)
        claim = worker.post("claim", {})["job"]
        with tempfile.TemporaryDirectory() as directory:
            downloaded = worker.download(claim, Path(directory))
            self.assertEqual(downloaded.read_bytes(), (folder / prepared["filename"]).read_bytes())
        run = {**self.run, "source": {"filename": claim["filename"], "bytes": claim["size"], "sha256": claim["sha256"]},
               "min_speakers": None, "max_speakers": None, "model": "large-v3", "device": "cuda", "compute_type": "float16"}
        result = worker.post("complete", {"run": run, "transcript": self.transcript}, claim)
        session = str(uuid5(UUID(self.library.campaign_id), original_digest))
        self.assertEqual(result["session_id"], session)
        self.assertEqual(self.library.session_source(session), original_digest)
        saved = json.loads((folder / "runs" / claim["lease"] / "run.json").read_text())
        self.assertEqual(saved["processed_source"], run["source"])
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as client:
            client.request("GET", f"/api/sessions/{session}/audio", headers={"Range": "bytes=128-383"})
            with client.getresponse() as response:
                self.assertEqual((response.status, response.headers["Content-Type"], len(response.read())),
                                 (206, "audio/mpeg", 256))

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg audio tools required")
    def test_wave64_upload_becomes_transcription_mp3(self):
        path = self.root / "Wave64.w64"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi",
                        "-i", "sine=frequency=440:duration=2", "-ac", "2", "-f", "w64", str(path)], check=True)
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": path.name}
        self.assertEqual(self.api("POST", "/api/jobs", path.read_bytes(), **headers)[0], 400)
        self.server.jobs.wav_mp3_kbps = 48
        code, uploaded = self.api("POST", "/api/jobs", path.read_bytes(), **headers, **{"X-Auto-Transcribe": "1"})
        self.assertEqual((code, uploaded["status"]), (202, "compressing"))
        self.assertTrue(self.server.jobs.compress_next())
        job = self.server.jobs.get(uploaded["id"])
        self.assertEqual((job["status"], job["filename"]), ("queued", "Wave64.mp3"))
        folder = self.server.jobs.directory / job["id"]
        self.assertFalse((folder / path.name).exists())
        self.assertEqual(audio_info(folder / job["filename"], "mp3")[1], 1)

    def test_auto_transcribe_leaves_an_upload_waiting_when_queue_is_full(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav", "X-Auto-Transcribe": "1"}
        for _ in range(10):
            _, uploaded = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
            self.assertEqual(uploaded["status"], "queued")
        _, overflow = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
        self.assertEqual(overflow["status"], "waiting")
        self.assertIn("Queue full", overflow["message"])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg audio tools required")
    def test_48_kbps_upload_uses_mono_for_transcription(self):
        path = self.root / "Stereo.mp3"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi",
                        "-i", "sine=frequency=440:duration=2", "-ac", "2", "-b:a", "224k", str(path)], check=True)
        self.server.jobs.wav_mp3_kbps = 48
        _, uploaded = self.api("POST", "/api/jobs", path.read_bytes(),
                               **{"Content-Type": "application/octet-stream", "X-Audio-Name": path.name})
        self.assertEqual(uploaded["status"], "compressing")
        self.assertTrue(self.server.jobs.compress_next())
        job = self.server.jobs.get(uploaded["id"])
        self.assertEqual((job["status"], job["filename"]), ("waiting", path.name))
        output = self.server.jobs.directory / job["id"] / job["filename"]
        facts = json.loads(subprocess.check_output(
            ["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
             "stream=channels,sample_rate,bit_rate", "-of", "json", str(output)]))["streams"][0]
        self.assertEqual(facts, {"channels": 1, "sample_rate": "32000", "bit_rate": "48000"})

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg audio tools required")
    def test_hosted_mp3_compression_and_resume_keep_source_identity(self):
        source = self.root / "Uploaded.mp3"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi",
                        "-i", "sine=frequency=440:duration=4", "-b:a", "256k", str(source)],
                       check=True)
        original = source.read_bytes()
        self.server.jobs.wav_mp3_kbps = 80
        status, uploaded = self.api("POST", "/api/jobs", original,
                                    **{"Content-Type": "application/octet-stream", "X-Audio-Name": "Uploaded.compressed.mp3"})
        self.assertEqual((status, uploaded["status"]), (202, "compressing"))
        job_id = uploaded["id"]
        folder = self.server.jobs.directory / job_id
        retained = folder / "compression.source"
        with patch("stenographer.web.jobs.sync_directory",
                   side_effect=[None, OSError("Interrupted after replacing the recording")]), self.assertRaises(OSError):
            self.server.jobs.compress_next()
        sync_directory(folder)
        self.assertEqual(self.server.jobs.get(job_id)["size"], len(original))
        self.assertEqual(retained.read_bytes(), original)
        unlink = Path.unlink

        def interrupt_cleanup(path, *args, **kwargs):
            if path == retained:
                raise OSError("Interrupted after publishing the job")
            return unlink(path, *args, **kwargs)

        with patch("stenographer.web.jobs.encode_mp3") as encoder, patch.object(Path, "unlink", interrupt_cleanup), self.assertRaises(OSError):
            self.server.jobs.compress_next()
        encoder.assert_not_called()
        published = self.server.jobs.get(job_id)
        self.assertEqual((published["status"], published["filename"]), ("compressing", "Uploaded.mp3"))
        self.assertEqual(retained.read_bytes(), original)
        with patch("stenographer.web.jobs.encode_mp3") as encoder:
            self.assertTrue(self.server.jobs.compress_next())
            encoder.assert_not_called()
        with closing(self.library.connect()) as db:
            digest = db.execute("SELECT sha256 FROM job_transport WHERE job_id=%s", (job_id,)).fetchone()["sha256"]
        prepared = (folder / published["filename"]).read_bytes()
        self.assertEqual(hashlib.sha256(prepared).hexdigest(), digest)
        self.assertEqual(json.loads((folder / "original.json").read_text())["sha256"],
                         hashlib.sha256(original).hexdigest())
        self.assertLess(len(prepared), len(original) // 2)
        self.assertFalse(retained.exists())
        self.assertEqual(self.server.jobs.get(job_id)["status"], "waiting")

    def test_upload_slots_are_independent_of_active_transcription_capacity(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "example.wav"}
        jobs = []
        for _ in range(11):
            status, job = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
            self.assertEqual((status, job["status"]), (202, "waiting"))
            jobs.append(job["id"])

        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": jobs[0]})[0], 200)
        self.assertEqual(self.server.jobs.claim()["id"], jobs[0])
        for job_id in jobs[1:10]:
            self.assertEqual(self.api("POST", "/api/jobs/start", {"id": job_id})[0], 200)
        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": jobs[1]})[0], 200)
        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": jobs[10]})[0], 409)
        self.assertEqual(self.server.jobs.get(jobs[10])["status"], "waiting")

        status, job = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
        self.assertEqual((status, job["status"]), (202, "waiting"))
        self.server.jobs.update(jobs[0], status="failed")
        self.assertEqual(self.api("POST", "/api/jobs/start", {"id": jobs[10]})[0], 200)
        self.assertEqual(self.api("POST", "/api/jobs/retry", {"id": jobs[0]})[0], 409)

    def test_valid_wav_can_retry_failed_conversion_without_losing_the_upload(self):
        self.server.jobs.wav_mp3_kbps = 80
        original = synthetic_wav()
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "broken.wav"}
        status, job = self.api("POST", "/api/jobs", original, **headers)
        self.assertEqual(status, 202)
        with patch("stenographer.web.jobs.encode_mp3", side_effect=ValueError("Bad WAV")):
            self.assertTrue(self.server.jobs.compress_next())
        self.assertEqual(self.server.jobs.get(job["id"])["status"], "failed")
        self.assertEqual((self.server.jobs.directory / job["id"] / "broken.wav").read_bytes(), original)
        _, retried = self.api("POST", "/api/jobs/retry", {"id": job["id"]})
        self.assertEqual(retried["status"], "compressing")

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
        reopened = self.library.reopen()
        self.assertEqual(reopened.campaign_id, self.library.campaign_id)
        self.assertEqual(reopened.sessions()[0]["title"], "Synthetic session")
        code, transcript = self.api("GET", f"/api/sessions/{result['session_id']}")
        self.assertEqual(code, 200)
        self.assertEqual(transcript["segments"][0]["text"], "<em>hello</em>")
        self.assertEqual(transcript["segments"][0]["start_ms"], 123)
        with closing(reopened.connect()) as db:
            stored = json.loads(db.execute("SELECT transcript FROM sessions").fetchone()["transcript"])
        self.assertEqual(stored["segments"][0]["words"][0]["speaker"], "SPEAKER_00")

    def test_concurrent_saves_of_same_run_are_idempotent(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.save_run(), range(2)))
        self.assertEqual(sorted(result["status"] for result in results), ["duplicate", "saved"])
        self.assertEqual(len(self.library.sessions()), 1)

    def test_concurrent_claims_have_one_winner(self):
        self.assertEqual(self.api("POST", "/api/jobs", synthetic_wav(), **{
            "Content-Type": "application/octet-stream", "X-Audio-Name": "claim.wav",
        })[0], 202)
        self.server.jobs.prepare_waiting(self.server.jobs.list()[0]["id"])
        gate = Barrier(2)

        def claim(_):
            gate.wait(timeout=3)
            return self.server.jobs.claim()

        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = list(pool.map(claim, range(2)))
        self.assertEqual(sum(claim is not None for claim in claims), 1)

    def test_database_rolls_back_a_failed_write(self):
        with self.assertRaises(RuntimeError), closing(self.library.connect()) as db, db:
            db.execute("UPDATE library_settings SET campaign_id=%s WHERE singleton=1", (str(uuid4()),))
            raise RuntimeError("synthetic failure")
        self.assertEqual(self.library.reopen().campaign_id, self.library.campaign_id)

    def test_different_run_for_same_recording_does_not_replace_session(self):
        saved = self.save_run()
        self.run_id = "other-run"
        self.write_run({**self.run, "run_id": self.run_id})
        conflict = self.save_run()
        self.assertEqual(conflict["status"], "conflict")
        self.assertEqual(conflict["session_id"], saved["session_id"])
        self.assertEqual(len(self.library.sessions()), 1)

    def test_operator_package_import_preview_idempotence_and_conflict(self):
        from uuid import uuid4

        package = self.root / "session.adventure"
        session = str(uuid4())
        identity = {"campaign_id": self.library.campaign_id, "session_id": session}
        write_package(package, **identity, run=self.run, transcript=self.transcript)
        storage = {"session_id": session}
        preview, _, _ = preview_package(self.library, package, **storage)
        self.assertEqual(preview["status"], "new")
        self.assertEqual(self.library.sessions(), [])
        with self.assertRaises(PackageError):
            preview_package(self.library, package, session_id=str(uuid4()))
        accepted = apply_package(self.library, package, "Imported", **storage)
        self.assertEqual(accepted["session_id"], session)
        source = self.library.transcript(session)
        line = source["segments"][0]
        self.assertEqual(apply_package(self.library, package, "Another title", **storage)["status"], "duplicate")
        changed = self.root / "different.adventure"
        write_package(changed, **identity, run={**self.run, "run_id": "different-import"}, transcript=self.transcript)
        self.assertEqual(apply_package(self.library, changed, "Alternate", **storage)["status"], "conflict")
        self.assertEqual(self.library.sessions()[0]["title"], "Imported")
        self.assertEqual(self.library.transcript(session)["segments"][0], line)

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

    def test_browser_transcript_hides_speakers_and_retired_routes_are_unavailable(self):
        session_id = self.save_run()["session_id"]
        for path in ("/api/characters", "/api/assignments", "/api/sessions/trash", "/api/sessions/restore"):
            self.assertEqual(self.api("POST", path, {"id": session_id})[0], 404)
        status, transcript = self.api("GET", f"/api/sessions/{session_id}")
        self.assertEqual(status, 200)
        self.assertNotIn("speaker", transcript["segments"][0])
        self.assertNotIn("assignments", transcript)

    def test_queue_upload_is_streamed_persistent_and_claimed_in_order(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "first.wav", "X-Speaker-Count": "5"}
        code, first = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
        self.assertEqual(code, 202)
        headers["X-Audio-Name"] = "second.wav"
        code, second = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
        self.assertEqual(code, 202)
        restored = LocalServer(0, self.library.reopen(), data_dir=self.root)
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
        self.assertEqual((restored.jobs.directory / first["id"] / "first.wav").read_bytes(), synthetic_wav())

    def test_queue_rejects_invalid_audio_selection(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "bad.txt"}
        self.assertEqual(self.api("POST", "/api/jobs", b"text", **headers)[0], 400)
        headers.update({"X-Audio-Name": "valid.wav", "X-Speaker-Count": "0"})
        self.assertEqual(self.api("POST", "/api/jobs", b"test data", **headers)[0], 400)
        headers.pop("X-Speaker-Count")
        self.assertEqual(self.api("POST", "/api/jobs", b"Not audio", **headers)[0], 400)
        headers.update({"X-Audio-Name": "mismatch.mp3", "X-Auto-Transcribe": "1"})
        self.assertEqual(self.api("POST", "/api/jobs", synthetic_wav(), **headers)[0], 400)
        self.assertEqual(self.api("GET", "/api/jobs")[1]["jobs"], [])
        self.assertEqual(list(self.server.jobs.directory.iterdir()), [])

    def test_upload_waits_until_transcribe_is_clicked_even_with_old_auto_header(self):
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "manual.wav", "X-Start-Mode": "auto"}
        code, job = self.api("POST", "/api/jobs", synthetic_wav(), **headers)
        self.assertEqual(code, 202)
        self.assertEqual(job["status"], "waiting")
        self.assertIsNone(self.server.jobs.claim())
        code, started = self.api("POST", "/api/jobs/start", {"id": job["id"]})
        self.assertEqual(code, 200)
        self.assertEqual(started["status"], "queued")
        self.assertEqual(self.server.jobs.claim()["id"], job["id"])

    def test_exact_recording_attachment_and_byte_range(self):
        original = synthetic_wav()
        self.run["source"]["sha256"] = hashlib.sha256(original).hexdigest()
        self.write_run(self.run)
        saved = self.save_run()
        session = f"/api/sessions/{saved['session_id']}"
        headers = {"Content-Type": "application/octet-stream", "X-Audio-Name": "synthetic.wav"}
        self.assertEqual(self.api("POST", session + "/audio", b"different", **headers)[0], 400)
        self.assertFalse(self.api("GET", session)[1]["audio_available"])
        self.assertEqual(self.api("POST", session + "/audio", original, **headers)[0], 200)
        self.assertTrue(self.api("GET", session)[1]["audio_available"])
        for requested, expected_status, body, range_header in (
            ("bytes=3-5", 206, original[3:6], f"bytes 3-5/{len(original)}"),
            ("bytes=-2", 206, original[-2:], f"bytes {len(original)-2}-{len(original)-1}/{len(original)}"),
            (f"bytes={len(original)}-", 416, b"", f"bytes */{len(original)}"),
        ):
            with closing(HTTPConnection(*self.server.server_address, timeout=3)) as conn:
                conn.request("GET", session + "/audio", headers={"Range": requested})
                response = conn.getresponse()
                self.assertEqual(response.status, expected_status)
                self.assertEqual(response.getheader("Content-Range"), range_header)
                self.assertEqual(response.read(), body)
        self.assertEqual(self.api("GET", session + "/audio", **{"Sec-Fetch-Site": "cross-site"})[0], 403)

    def test_transcript_search_groups_current_dialogue_by_session_and_preserves_anchors(self):
        self.transcript["segments"][0]["text"] = "Under the old\nbridge."
        self.write_run(self.run)
        first = self.save_run()["session_id"]
        segment = self.library.transcript(first)["segments"][0]
        self.run_id = str(uuid4())
        self.run = {**self.run, "run_id": self.run_id, "source": {"sha256": "6" * 64, "filename": "Session 12.wav"}}
        self.transcript["segments"][0]["text"] = "OLD bridge outside the city."
        self.write_run(self.run)
        second = self.save_run()["session_id"]
        code, response = self.api("GET", "/api/transcript-search?q=old%20bridge")
        self.assertEqual(code, 200)
        results = {session["id"]: session for session in response["sessions"]}
        self.assertEqual(set(results), {first, second})
        self.assertEqual(results[first]["matches"], [{
            "id": segment["id"], "start_ms": segment["start_ms"],
            "before": "Under the ", "match": "old bridge", "after": ".",
        }])
        self.assertEqual(results[second]["session_number"], 12)
        self.assertEqual(self.api("GET", "/api/transcript-search?q=hello")[1]["sessions"], [])
        self.assertEqual(self.api("GET", "/api/transcript-search?q=x")[0], 400)

    def test_transcript_text_export_uses_original_dialogue(self):
        session_id = self.save_run()["session_id"]
        segment_id = self.library.transcript(session_id)["segments"][0]["id"]
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as conn:
            conn.request("GET", f"/api/sessions/{session_id}/transcript.txt")
            with conn.getresponse() as response:
                self.assertEqual(response.status, 200)
                self.assertTrue(response.getheader("Content-Type").startswith("text/plain"))
                text = response.read().decode()
                self.assertIn(f"[00:00:00.123] [{segment_id}] <em>hello</em>", text)
                self.assertNotIn("SPEAKER_00", text)

    def test_investigation_source_is_private_and_preserves_worker_segment_ids(self):
        self.run_id = str(uuid4())
        self.write_run({**self.run, "run_id": self.run_id})
        saved = self.save_run()
        session_id = saved["session_id"]
        path = "/api/investigation-worker/source"
        data = {"id": session_id, "run_id": self.run_id}
        self.assertEqual(self.api("POST", path, data)[0], 404)
        token = "synthetic-investigation-token"
        self.server.investigation_token = token
        self.assertEqual(self.api("POST", path, data)[0], 401)
        self.assertEqual(self.api("POST", path, data, Host="example.invalid",
                                  Authorization=f"Bearer {token}")[0], 404)
        status, bundle = self.api("POST", path, data, Authorization=f"Bearer {token}")
        self.assertEqual(status, 200)
        canonical = bundle["canonical"]["segments"][0]
        self.assertIn(canonical["id"], bundle["readable"])
        self.assertIn("words", canonical)
        self.assertNotIn("speaker", canonical)
        self.assertNotIn("speaker", canonical["words"][0])
        self.assertNotIn("SPEAKER_00", bundle["readable"])
        self.assertEqual(canonical["id"], self.library.transcript(session_id)["segments"][0]["id"])

    def test_analysis_status_and_output_routes_are_scoped_to_saved_run(self):
        self.run_id = str(uuid4())
        self.write_run({**self.run, "run_id": self.run_id})
        session_id = self.save_run()["session_id"]
        route = f"/api/sessions/{session_id}/analysis"
        analysis = self.server.analysis = Analysis(self.root / "analyses")
        self.assertEqual(self.api("GET", route)[1]["status"], "available")
        self.assertEqual(self.api("POST", "/api/analysis", {"id": session_id, "run_id": str(uuid4())})[0], 409)
        self.assertEqual(self.api("POST", "/api/analysis", {"id": session_id, "run_id": self.run_id})[0], 202)
        self.assertEqual(self.api("GET", route)[1]["status"], "queued")
        self.assertEqual(self.api("GET", "/api/jobs")[1]["analyses"][0]["analysis"], "queued")
        (analysis.root / "paused").touch()
        self.assertEqual(self.api("GET", route)[1]["status"], "paused")
        folder = analysis.directory({"id": session_id, "run_id": self.run_id}) / "review-result/output"
        folder.mkdir(parents=True)
        (folder / "session.md").write_text("# Test recap")
        (folder / "campaign-changes.json").write_text('{"schema_version": 1}')
        (folder / "world.json").symlink_to(folder / "session.md")
        self.assertEqual(self.api("GET", route)[1],
                         {"status": "completed", "files": ["session.md", "campaign-changes.json"]})
        self.assertEqual(self.api("GET", route + "/campaign-changes.json"), (200, {"schema_version": 1}))
        self.assertEqual(self.api("GET", route + "/world.json")[0], 404)
        self.assertEqual(self.api("GET", route + "/private.json")[0], 404)
        with closing(HTTPConnection(*self.server.server_address, timeout=3)) as conn:
            conn.request("GET", route + "/session.md")
            with conn.getresponse() as response:
                self.assertEqual(response.getheader("Content-Disposition"), 'attachment; filename="session.md"')
                self.assertEqual(response.read(), b"# Test recap")

    def test_review_gates_campaign_memory_and_applies_only_edited_selection(self):
        sessions = []
        for number in (1, 2):
            self.run_id = str(uuid4())
            self.run = self.run | {"run_id": self.run_id, "source": {
                "sha256": str(number) * 64, "filename": f"DnD Session {number} 12-12-26.wav",
            }}
            self.write_run(self.run)
            ident = self.save_run()["session_id"]
            session = self.library.transcript(ident)
            sessions.append({"id": ident, "run_id": self.run_id, "with_memory": True,
                             "evidence": [{"session_id": ident, "run_id": self.run_id,
                                           "segment_id": session["segments"][0]["id"]}]})
        first, second = sessions
        self.server.analysis = Analysis(self.root / "analyses")
        self.server.analysis.root.mkdir()
        (self.server.analysis.root / "enabled.json").write_text('{"at":"2000-01-01T00:00:00+00:00"}')
        job_id = str(uuid4())
        with closing(self.library.connect()) as db, db:
            db.execute("""INSERT INTO jobs (id, filename, size, profile, status, message, created_at, updated_at,
                       run_id, session_id) VALUES (%s, 'Session 2.wav', 1, 'gpu', 'completed', 'Saved', '', '', %s, %s)""",
                       (job_id, second["run_id"], second["id"]))
        self.server.investigation_token = "synthetic-investigation-token"
        auth = {"Authorization": "Bearer " + self.server.investigation_token}
        worker = "/api/investigation-worker"
        world = "/api/campaign/world"
        stage = worker + "/stage"
        self.assertEqual(self.api("POST", worker + "/source", second, **auth)[0], 409)
        empty = self.api("POST", worker + "/source", first, **auth)[1]["memory"]
        self.assertIsNone(empty["version"])
        entity = {"op": "add_entity", "id": "character-a", "type": "character",
                  "name": "Wrong name", "aliases": [], "evidence": first["evidence"]}
        item = entity | {"id": "item-b", "type": "item", "name": "Lantern"}
        claim = {"op": "add", "id": "claim-1", "type": "claim", "subject_id": "character-a",
                 "support": "reported", "text": "The character carries a lantern.", "evidence": first["evidence"]}
        proposal = {"schema_version": 1, "session_id": first["id"], "run_id": first["run_id"],
                    "base_memory_version": None, "operations": [entity, item, claim]}
        self.assertEqual(self.api("POST", stage, first | {"proposal": proposal})[0], 401)
        self.assertEqual(self.api("POST", stage, first | {"proposal": proposal}, **auth), (200, {"status": "review"}))
        self.assertEqual(self.api("POST", stage, first | {"proposal": proposal}, **auth)[0], 200)
        self.assertEqual(self.api("GET", "/api/campaign/reviews")[1]["reviews"][0]["id"], first["id"])
        queue = "/api/jobs"
        blocker = {"id": first["id"], "session_number": 1, "review_ready": True}
        self.assertEqual(self.api("GET", queue)[1]["jobs"][0]["analysis_blocker"], blocker)
        self.assertEqual(self.api("POST", queue + "/remove", {"id": job_id, "status": "completed"})[0], 200)
        rows = self.api("GET", queue)[1]
        self.assertEqual(rows["jobs"], [])
        self.assertEqual([row["analysis"] for row in rows["analyses"]], ["review", "blocked"])
        self.assertEqual(rows["analyses"][1]["analysis_blocker"], blocker)
        self.assertEqual(self.api("GET", world)[1]["entities"], [])
        preview_url = world + "?preview=" + first["id"]
        preview = self.api("GET", preview_url)[1]
        self.assertEqual(preview["entities"], [entity, item])
        self.assertEqual(preview["statements"], [claim])
        self.assertEqual(preview["history"], [])
        self.assertEqual(preview["preview"]["changed_ids"], ["character-a", "item-b", "claim-1"])
        review = f"/api/sessions/{first['id']}/analysis/review"
        self.assertEqual(self.api("GET", review)[1]["proposal"], proposal)
        self.assertEqual(self.api("POST", worker + "/source", second, **auth)[0], 409)
        apply = "/api/campaign/review/apply"
        self.assertEqual(self.api("POST", apply, first | {"operations": [claim]})[0], 400)
        reviewed = [entity | {"name": "Corrected name"}, claim]
        self.assertEqual(self.api("POST", apply, first | {"operations": reviewed}), (200, {"status": "applied"}))
        self.assertEqual(self.api("GET", preview_url)[0], 404)
        self.assertEqual(self.api("POST", apply, first | {"operations": reviewed})[0], 200)
        self.assertEqual(self.api("POST", apply, first | {"operations": [entity]})[0], 409)
        self.assertEqual(self.api("GET", queue)[1]["analyses"][0]["analysis"], "queued")
        run_dir = self.server.analysis.directory(second)
        run_dir.mkdir(parents=True)
        progress = {"started_at": "2026-12-12T20:00:00+00:00", "activity": "tool_finished",
                    "activity_at": "2026-12-12T20:00:15+00:00"}
        (run_dir / "status.json").write_text(json.dumps(progress | {"status": "analyzing", "attempts": 1}))
        row = self.api("GET", queue)[1]["analyses"][0]
        self.assertEqual(row["analysis"], "analyzing")
        self.assertEqual(row["analysis_progress"], progress)
        memory = self.api("POST", worker + "/source", second, **auth)[1]["memory"]
        self.assertEqual([r["name"] for r in memory["entities"]], ["Corrected name"])
        self.assertEqual(set(memory["provenance"]), {"character-a", "claim-1"})
        self.assertEqual(memory["provenance"]["character-a"]["introduced_in_session"], 1)
        self.assertTrue(memory["provenance"]["character-a"]["approved_at"])
        self.assertTrue(memory["version"])
        update = claim | {"op": "correct", "id": "claim-2", "supersedes": "claim-1",
                          "text": "The lantern was lent to the character.", "evidence": second["evidence"]}
        follow_up = proposal | {"session_id": second["id"], "run_id": second["run_id"], "operations": [update]}
        self.assertEqual(self.api("POST", stage, second | {"proposal": follow_up}, **auth)[0], 400)
        follow_up["base_memory_version"] = memory["version"]
        self.assertEqual(self.api("POST", stage, second | {"proposal": follow_up}, **auth)[0], 200)
        self.assertEqual(self.api("GET", queue)[1]["analyses"][0]["analysis"], "review")
        preview = self.api("GET", world + "?preview=" + second["id"])[1]
        self.assertEqual(preview["statements"], [update])
        self.assertEqual(preview["history"], reviewed)
        self.assertEqual(self.api("GET", world)[1]["statements"], [claim])
        self.assertEqual(self.api("POST", apply, second | {"operations": [update]})[0], 200)
        self.assertEqual([r["id"] for r in self.api("GET", world)[1]["statements"]], ["claim-2"])
        provenance = self.api("GET", world)[1]["provenance"]
        self.assertEqual(provenance["claim-1"]["introduced_in_session"], 1)
        self.assertEqual(provenance["claim-2"]["introduced_in_session"], 2)
        self.assertEqual(provenance["character-a"], memory["provenance"]["character-a"])
        self.assertEqual([r["id"] for r in self.api("GET", world + "?through=1")[1]["statements"]], ["claim-1"])

    def test_remote_worker_lease_and_result_are_bound_to_the_original_audio(self):
        original = synthetic_wav()
        upload = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav",
                  "X-Speaker-Count": "2", "X-Session-Title": "An%20%C3%A9cu"}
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
        with patch("stenographer.worker.__main__.DOWNLOAD_RANGE_BYTES", 4096):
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
        session_path = f"/api/sessions/{saved['session_id']}"
        self.assertEqual(self.api("GET", session_path)[1]["session_title"], "An écu")
        edit = {"session_id": saved["session_id"], "title": "An expedition", "previous": "An écu"}
        self.assertEqual(self.api("POST", "/api/session-title", edit)[1]["session_title"], "An expedition")
        self.assertEqual(self.api("POST", "/api/session-title", {**edit, "title": "Stale update"})[0], 409)
        self.assertEqual(self.api("GET", "/api/library")[1]["sessions"][0]["session_title"], "An expedition")
        self.assertEqual(self.api("POST", "/api/session-title",
                                  {**edit, "title": "", "previous": "An expedition"})[1]["session_title"], None)
        staged = self.server.jobs.directory / job["id"] / "runs" / job["lease"] / "transcript.json"
        self.assertNotIn("SPEAKER_00", staged.read_text())
        canonical = self.library.transcript(saved["session_id"], include_source=True)["canonical"]
        self.assertNotIn("speaker", canonical["segments"][0])
        self.assertNotIn("speaker", canonical["segments"][0]["words"][0])
        self.assertEqual(self.api("POST", job_url + "/complete", result, **auth)[1]["session_id"], saved["session_id"])
        self.assertEqual(len(self.library.sessions()), 1)
        self.assertTrue(self.api("GET", f"/api/sessions/{saved['session_id']}")[1]["audio_available"])
        analysis = self.server.analysis = Analysis(self.root / "analyses")
        analysis.request(self.library.sessions()[0])
        remove = {"id": job["id"], "status": "completed"}
        self.assertEqual(self.api("POST", "/api/jobs/remove", remove)[0], 200)
        self.assertEqual(self.api("POST", "/api/jobs/remove", remove)[0], 200)
        self.assertEqual(self.api("GET", "/api/jobs")[1]["jobs"], [])
        self.assertEqual(self.api("GET", "/api/jobs")[1]["analyses"], [])
        self.assertEqual(self.server.jobs.completed_sessions()[0]["id"], saved["session_id"])
        self.assertEqual(self.api("POST", job_url + "/complete", result, **auth)[0], 200)
        self.assertTrue(self.api("GET", f"/api/sessions/{saved['session_id']}")[1]["audio_available"])

    def test_remove_failed_job_cleans_up_audio_and_rejects_stale_status(self):
        _, uploaded = self.api("POST", "/api/jobs", synthetic_wav(),
                               **{"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav"})
        ident = uploaded["id"]
        folder = self.server.jobs.directory / ident
        remove = {"id": ident, "status": "failed"}
        self.assertEqual(self.api("POST", "/api/jobs/remove", remove)[0], 409)
        self.assertTrue((folder / "test.wav").is_file())
        self.server.jobs.update(ident, status="failed")
        self.assertEqual(self.api("POST", "/api/jobs/remove", remove)[0], 200)
        self.assertEqual(self.api("POST", "/api/jobs/remove", remove)[0], 200)
        self.assertFalse(folder.exists())
        with closing(self.library.connect()) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM job_transport WHERE job_id=%s", (ident,)).fetchone())

    def test_worker_can_reclaim_an_expired_lease_and_stale_worker_cannot_mutate(self):
        upload = {"Content-Type": "application/octet-stream", "X-Audio-Name": "test.wav"}
        _, queued = self.api("POST", "/api/jobs", synthetic_wav(), **upload)
        self.server.jobs.prepare_waiting(queued["id"])
        previous = self.server.jobs.claim()
        with closing(self.library.connect()) as db, db:
            db.execute("UPDATE job_transport SET expires=0 WHERE job_id=%s", (previous["id"],))
        resumed = self.server.jobs.claim()
        self.assertEqual(previous["id"], resumed["id"])
        self.assertNotEqual(previous["lease"], resumed["lease"])
        code, _ = self.api("POST", f"{JOB_API}/{previous['id']}/fail", {"message": "stale worker"}, **{
            "Authorization": "Bearer " + self.worker_token, "X-Job-Lease": previous["lease"],
        })
        self.assertEqual(code, 409)

    def test_worker_retries_saved_transcript_after_disconnect_and_restart(self):
        original = synthetic_wav()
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
            db.execute("UPDATE job_transport SET expires=0 WHERE job_id=%s", (job["id"],))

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
        edit = {"session_id": self.save_run()["session_id"], "title": "Example"}
        self.assertEqual(self.api("POST", "/api/session-title", edit, **{
            **browser, "Origin": "https://other.example.org",
        })[0], 403)
        self.assertEqual(self.api("POST", "/api/session-title", edit, **browser)[0], 200)


if __name__ == "__main__":
    unittest.main()
