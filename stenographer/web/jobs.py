"""Hosted transcription queue and recording storage."""

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
from subprocess import SubprocessError
from tempfile import TemporaryDirectory
from time import time
from uuid import UUID, uuid4, uuid5

from .audio import audio_filename, receive_audio
from .compression import encode_wav, sync_directory
from .library import Conflict, Missing, StenographerRuns, now, require_id, run_title
from ..contracts.session_package import LIMITS, PackageError, normalize_run
from ..contracts.worker import LEASE_SECONDS, MAX_AUDIO_BYTES, PROFILES

MAX_PENDING_BYTES = 6 * 1024**3
COMPRESSION_FAILED = "WAV conversion failed. The upload is retained. Retry or upload an MP3."


def audio_digest(stream):
    digest = hashlib.sha256()
    for fragment in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(fragment)
    return digest.hexdigest()


class Jobs:
    def __init__(self, library, directory, wav_mp3_kbps=None):
        self.library = library
        self.wav_mp3_kbps = wav_mp3_kbps
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        if library.mysql is not None:
            return
        with closing(library.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY, filename TEXT NOT NULL, size INTEGER NOT NULL,
                speakers INTEGER, profile TEXT NOT NULL, status TEXT NOT NULL,
                message TEXT NOT NULL, warning TEXT, created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL, started_at TEXT, run_id TEXT, session_id TEXT
            )""")
            db.execute("""CREATE TABLE IF NOT EXISTS job_transport (
                job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
                sha256 TEXT, lease TEXT, expires REAL
            )""")

    def recover(self):
        with closing(self.library.connect()) as db, db:
            abandoned = db.execute("SELECT id FROM jobs WHERE status = 'uploading'").fetchall()
            db.execute("""UPDATE jobs SET status='failed', message='Interrupted when the server stopped.',
                       updated_at=? WHERE status='uploading' OR (
                           status='processing' AND id NOT IN (SELECT job_id FROM job_transport WHERE lease IS NOT NULL)
                       )""", (now(),))
        for row in abandoned:
            (self.directory / row["id"] / "upload.partial").unlink(missing_ok=True)

    def prepare_waiting(self, job_id):
        require_id(job_id)
        with closing(self.library.connect()) as db, db:
            changed = db.execute("""UPDATE jobs SET status='queued', message='Waiting for Stenographer',
                                  updated_at=? WHERE id=? AND status='waiting'""", (now(), job_id)).rowcount
        if not changed:
            job = self.get(job_id)
            if job["status"] not in ("queued", "processing", "completed"):
                raise Conflict("This job is not waiting to be started.")
        return self.get(job_id)

    def list(self):
        with closing(self.library.connect()) as db:
            return [dict(row) for row in db.execute("SELECT * FROM jobs ORDER BY created_at DESC")]

    def get(self, job_id):
        require_id(job_id)
        with closing(self.library.connect()) as db:
            job = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if job is None:
            raise Missing("This transcription job was not found.")
        return dict(job)

    def upload(self, stream, length, filename, speakers, profile):
        if not 0 < length <= MAX_AUDIO_BYTES:
            raise PackageError("Choose an audio file up to 2 GB.")
        filename = audio_filename(filename)
        if profile not in PROFILES:
            raise PackageError("Choose GPU or CPU processing.")
        if speakers is not None and (type(speakers) is not int or not 1 <= speakers <= 100):
            raise PackageError("Enter a speaker count from 1 to 100, or leave it blank for Auto.")

        job_id = str(uuid4())
        with closing(self.library.connect()) as db, db:
            self.check_capacity(db, length)
            db.execute("""INSERT INTO jobs (id, filename, size, speakers, profile, status, message, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?, 'uploading', 'Receiving audio', ?, ?)""",
                       (job_id, filename, length, speakers, profile, now(), now()))

        folder = self.directory / job_id
        try:
            folder.mkdir(mode=0o700)
            digest = receive_audio(stream, length, folder / filename)
        except (OSError, PackageError):
            self.update(job_id, status="failed", message="The upload did not finish. Choose the file again.")
            raise
        with closing(self.library.connect()) as db, db:
            db.execute("INSERT INTO job_transport(job_id, sha256) VALUES (?, ?)", (job_id, digest))
            compress = self.wav_mp3_kbps is not None and filename.endswith(".wav")
            status, message = ("compressing", "Preparing MP3") if compress else ("waiting", "Ready to transcribe")
            db.execute("UPDATE jobs SET status=?, message=?, updated_at=? WHERE id=?", (status, message, now(), job_id))
        return self.get(job_id)

    def compress_next(self):
        """Run one conversion. Only the hosted background thread calls this."""
        with closing(self.library.connect()) as db:
            job = db.execute("""SELECT j.*, t.sha256 AS digest FROM jobs j JOIN job_transport t ON t.job_id=j.id
                                WHERE j.status='compressing' ORDER BY j.created_at, j.id LIMIT 1""").fetchone()
        if job is None:
            return False
        folder = self.directory / job["id"]
        source = folder / job["filename"]
        output = source.with_suffix(".mp3")
        if source.suffix == ".wav":
            partial = folder / "compression.partial"
            try:
                duration, channels = encode_wav(source, partial, self.wav_mp3_kbps)
                with partial.open("rb") as stream:
                    digest = audio_digest(stream)
                    size = os.fstat(stream.fileno()).st_size
                if not 0 < size <= MAX_AUDIO_BYTES:
                    raise ValueError("Unexpected compressed audio size.")
                metadata = {"filename": source.name, "sha256": job["digest"], "bytes": job["size"],
                            "duration_seconds": duration, "channels": channels, "mp3_kbps": self.wav_mp3_kbps}
                with (folder / "original.json").open("w", encoding="utf-8") as stream:
                    json.dump(metadata, stream)
                    stream.flush()
                    os.fsync(stream.fileno())
                partial.replace(output)
                sync_directory(folder)
            except (SubprocessError, OSError, ValueError, KeyError, IndexError):
                partial.unlink(missing_ok=True)
                self.update(job["id"], status="failed", message=COMPRESSION_FAILED)
                return True
            with closing(self.library.connect()) as db, db:
                db.execute("UPDATE job_transport SET sha256=? WHERE job_id=?", (digest, job["id"]))
                db.execute("UPDATE jobs SET filename=?, size=?, updated_at=? WHERE id=?",
                           (output.name, size, now(), job["id"]))
        if not output.is_file():
            raise OSError("The prepared recording is unavailable.")
        # The stored job points at the verified MP3 before the WAV is removed.
        # A restart at this boundary resumes cleanup without re-encoding.
        output.with_suffix(".wav").unlink(missing_ok=True)
        sync_directory(folder)
        self.update(job["id"], status="waiting", message="MP3 ready to transcribe")
        return True

    @staticmethod
    def check_capacity(db, length):
        totals = db.execute(
            """SELECT count(*) AS pending_count, COALESCE(sum(size), 0) AS pending_bytes FROM jobs
               WHERE status IN ('uploading', 'compressing', 'waiting', 'queued', 'processing')"""
        ).fetchone()
        if totals[0] >= 10 or totals[1] + length > MAX_PENDING_BYTES:
            raise Conflict("The transcription queue is full. Try again after a job finishes.")

    def update(self, job_id, *, status=None, message=None, warning=None, run_id=None, session_id=None):
        with closing(self.library.connect()) as db, db:
            db.execute("""UPDATE jobs SET status=COALESCE(?,status), message=COALESCE(?,message),
                       warning=COALESCE(?,warning), run_id=COALESCE(?,run_id),
                       session_id=COALESCE(?,session_id), updated_at=? WHERE id=?""",
                       (status, message, warning, run_id, session_id, now(), job_id))

    def save_result(self, job_id):
        job = self.get(job_id)
        if not job["run_id"]:
            raise Conflict("This job has no completed transcript yet.")
        if job["status"] == "completed":
            return job
        runs = StenographerRuns(self.directory / job_id / "runs")
        manifest, transcript, title = runs.prepare(job["run_id"], self.library.campaign_id)
        source = self.directory / job_id / job["filename"]
        result = self.library.save(manifest, transcript, title)
        if result["status"] == "conflict":
            self.update(job_id, status="conflict", session_id=result["session_id"],
                        message="Transcript ready. Move the saved run to Trash to use this version.")
        else:
            if source.is_file() and not source.is_symlink():
                self.library.register_recording(manifest["source_sha256"], job_id, job["filename"])
            self.update(job_id, status="completed", session_id=result["session_id"], message="Transcript ready")
        return self.get(job_id)

    def saved_audio(self, session_id):
        """Find audio retained by jobs completed before recordings were cataloged."""
        with closing(self.library.connect()) as db:
            row = db.execute("""SELECT j.id, j.filename FROM jobs j JOIN sessions s ON j.run_id = s.run_id
                             WHERE s.id = ? AND j.status = 'completed'""", (session_id,)).fetchone()
        if row:
            source = self.directory / row["id"] / row["filename"]
            if source.is_file() and not source.is_symlink() and not source.parent.is_symlink():
                return source
        return None

    def retry(self, job_id):
        job = self.get(job_id)
        if job["status"] != "failed" or not (self.directory / job_id / job["filename"]).is_file():
            raise Conflict("This job cannot be retried. Choose the original audio to upload it again.")
        if job["run_id"]:
            return self.save_result(job_id)
        with closing(self.library.connect()) as db, db:
            self.check_capacity(db, job["size"])
            compress = job["message"] == COMPRESSION_FAILED
            if compress and self.wav_mp3_kbps is None:
                raise Conflict("WAV compression is unavailable. Upload an MP3 instead.")
            status, message = ("compressing", "Preparing MP3") if compress else ("queued", "Waiting for Stenographer")
            changed = db.execute("""UPDATE jobs SET status=?, message=?,
                                 warning=NULL, started_at=NULL, updated_at=? WHERE id=? AND status='failed'""",
                                 (status, message, now(), job_id)).rowcount
            if not changed:
                raise Conflict("This job is already queued.")
        return self.get(job_id)

    @staticmethod
    def active_lease(db, job_id, lease, *, completed=False):
        require_id(job_id)
        require_id(lease)
        row = db.execute(
            """SELECT j.*, t.sha256 FROM jobs j JOIN job_transport t ON t.job_id=j.id
               WHERE j.id=? AND t.lease=? AND (
                   (j.status='processing' AND t.expires > ?) OR (? AND j.status IN ('completed','conflict') AND j.run_id=?)
               )""", (job_id, lease, time(), completed, lease),
        ).fetchone()
        if row is None:
            raise Conflict("This worker no longer has the job lease.")
        return row

    def claim(self):
        lease = str(uuid4())
        with closing(self.library.connect()) as db, db:
            db.execute(
                """UPDATE jobs SET status='queued', message='Worker disconnected. Waiting for Stenographer.',
                   started_at=NULL, updated_at=? WHERE status='processing' AND id IN (
                       SELECT job_id FROM job_transport WHERE expires <= ?
                   )""", (now(), time()),
            )
            if db.execute("SELECT 1 FROM jobs WHERE status='processing'").fetchone():
                return None
            job = db.execute("""SELECT j.*, t.sha256 FROM jobs j LEFT JOIN job_transport t ON t.job_id=j.id
                                WHERE j.status='queued' ORDER BY j.created_at, j.id LIMIT 1""").fetchone()
            if job is None:
                return None
            db.execute("""UPDATE jobs SET status='processing', message='Downloading recording',
                       warning=NULL, started_at=?, updated_at=? WHERE id=?""", (now(), now(), job["id"]))
            expires = time() + LEASE_SECONDS
            if db.execute("SELECT 1 FROM job_transport WHERE job_id=?", (job["id"],)).fetchone():
                db.execute("UPDATE job_transport SET lease=?, expires=? WHERE job_id=?", (lease, expires, job["id"]))
            else:
                db.execute("INSERT INTO job_transport (job_id, lease, expires) VALUES (?, ?, ?)",
                           (job["id"], lease, expires))
        digest = job["sha256"]
        if not digest:
            # Original uploads already in the library predate the digest column.
            try:
                with (self.directory / job["id"] / job["filename"]).open("rb") as recording:
                    digest = audio_digest(recording)
            except OSError as error:
                self.fail(job["id"], lease, {"message": "The original recording is unavailable."})
                raise Missing("The original recording is unavailable.") from error
            with closing(self.library.connect()) as db, db:
                db.execute("UPDATE job_transport SET sha256=? WHERE job_id=? AND lease=?", (digest, job["id"], lease))
        result = {key: job[key] for key in ("id", "filename", "size", "speakers", "profile")}
        return {**result, "lease": lease, "sha256": digest}

    def worker_audio(self, job_id, lease):
        with closing(self.library.connect()) as db:
            job = self.active_lease(db, job_id, lease)
        source = self.directory / job_id / job["filename"]
        if source.parent.is_symlink() or source.is_symlink() or not source.is_file():
            raise Missing("The original recording is unavailable.")
        return source

    def heartbeat(self, job_id, lease, data):
        message, warning = data.get("message"), data.get("warning")
        if any(value is not None and (not isinstance(value, str) or len(value) > 500) for value in (message, warning)):
            raise PackageError("Invalid worker progress.")
        with closing(self.library.connect()) as db, db:
            self.active_lease(db, job_id, lease)
            db.execute("UPDATE job_transport SET expires=? WHERE job_id=?", (time() + LEASE_SECONDS, job_id))
            db.execute("""UPDATE jobs SET message=COALESCE(?, message), warning=COALESCE(?, warning),
                          updated_at=? WHERE id=?""", (message, warning, now(), job_id))
        return {"status": "processing"}

    def fail(self, job_id, lease, data):
        message = data.get("message")
        if not isinstance(message, str) or not 1 <= len(message) <= 500:
            raise PackageError("Invalid worker failure message.")
        with closing(self.library.connect()) as db, db:
            self.active_lease(db, job_id, lease)
            db.execute("UPDATE jobs SET status='failed', message=?, updated_at=? WHERE id=?", (message, now(), job_id))
            db.execute("UPDATE job_transport SET lease=NULL, expires=NULL WHERE job_id=?", (job_id,))
        return {"status": "failed"}

    def complete(self, job_id, lease, data):
        with closing(self.library.connect()) as db:
            job = self.active_lease(db, job_id, lease, completed=True)
        if job["status"] in ("completed", "conflict"):
            return self.get(job_id)

        try:
            run, transcript = data["run"], data["transcript"]
            source = run["source"]
            if source["sha256"] != job["sha256"] or source["bytes"] != job["size"] or source["filename"] != job["filename"]:
                raise PackageError("The returned transcript does not match the uploaded recording.")
            if run["min_speakers"] != job["speakers"] or run["max_speakers"] != job["speakers"]:
                raise PackageError("The returned transcript does not match the requested speaker count.")
            model, device, compute, _ = PROFILES[job["profile"]]
            if (run["model"], run["device"], run["compute_type"]) != (model, device, compute):
                raise PackageError("The returned transcript does not match the requested processing profile.")
            run = {**run, "run_id": lease}
            original_path = self.directory / job_id / "original.json"
            if job["filename"].endswith(".mp3") and original_path.is_file():
                original = json.loads(original_path.read_text(encoding="utf-8"))
                run["source"] = {key: original[key] for key in ("filename", "sha256", "bytes")}
                run["processed_source"] = source
            campaign_id = self.library.campaign_id
            session_id = str(uuid5(UUID(campaign_id), run["source"]["sha256"]))
            manifest, normalized = normalize_run(
                campaign_id=campaign_id, session_id=session_id, run=run, transcript=transcript,
            )
            run_bytes = json.dumps(run, ensure_ascii=True, allow_nan=False).encode()
            original_bytes = json.dumps(transcript, ensure_ascii=True, allow_nan=False).encode()
            if len(run_bytes) > LIMITS["manifest.json"] or len(original_bytes) > LIMITS["transcript.json"]:
                raise PackageError("The returned transcript exceeds the result size limit.")
        except PackageError:
            raise
        except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
            raise PackageError("Invalid transcription result.") from error

        directory = self.directory / job_id / "runs"
        directory.mkdir(exist_ok=True, mode=0o700)
        with TemporaryDirectory(prefix=".incoming-", dir=directory) as scratch:
            staged = Path(scratch) / lease
            staged.mkdir()
            (staged / "run.json").write_bytes(run_bytes)
            (staged / "transcript.json").write_bytes(original_bytes)
            with closing(self.library.connect()) as db, db:
                current = self.active_lease(db, job_id, lease, completed=True)
                if current["status"] in ("completed", "conflict"):
                    return dict(current)
                destination = directory / lease
                if destination.exists():
                    if ((destination / "run.json").read_bytes() != run_bytes or
                            (destination / "transcript.json").read_bytes() != original_bytes):
                        raise Conflict("A different result was already staged for this job.")
                else:
                    staged.rename(destination)
                result = self.library.save_in_transaction(db, manifest, normalized, run_title(run))
                status = "conflict" if result["status"] == "conflict" else "completed"
                if status == "completed":
                    self.library.record_audio(db, manifest["source_sha256"], job_id, job["filename"])
                message = "Transcript ready. Move the saved run to Trash to use this version." if status == "conflict" else "Transcript ready"
                db.execute("""UPDATE jobs SET run_id=?, session_id=?, status=?, message=?, updated_at=?
                              WHERE id=?""", (lease, result["session_id"], status, message, now(), job_id))
        return self.get(job_id)
