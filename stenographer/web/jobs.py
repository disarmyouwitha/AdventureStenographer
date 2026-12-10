"""Hosted transcription queue and recording storage."""

from contextlib import closing
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time
from uuid import UUID, uuid4, uuid5

from .audio import audio_filename, receive_audio
from .library import Conflict, Missing, StenographerRuns, now, require_id, run_title
from ..contracts.session_package import LIMITS, PackageError, normalize_run
from ..contracts.worker import LEASE_SECONDS, MAX_AUDIO_BYTES, PROFILES

MAX_PENDING_BYTES = 6 * 1024**3


class Jobs:
    def __init__(self, library, directory):
        self.library = library
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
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
            db.execute("BEGIN IMMEDIATE")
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
            db.execute("UPDATE jobs SET status='waiting', message='Ready to transcribe', updated_at=? WHERE id=?",
                       (now(), job_id))
        return self.get(job_id)

    @staticmethod
    def check_capacity(db, length):
        count, used = db.execute(
            """SELECT count(*), COALESCE(sum(size), 0) FROM jobs
               WHERE status IN ('uploading', 'waiting', 'queued', 'processing')"""
        ).fetchone()
        if count >= 10 or used + length > MAX_PENDING_BYTES:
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
        if source.is_file() and not source.is_symlink():
            self.library.register_recording(manifest["source_sha256"], job_id, job["filename"])
        result = self.library.save(manifest, transcript, title)
        if result["status"] == "conflict":
            self.update(job_id, status="conflict", session_id=result["session_id"],
                        message="Transcript ready. Move the saved run to Trash to use this version.")
        else:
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
            db.execute("BEGIN IMMEDIATE")
            self.check_capacity(db, job["size"])
            changed = db.execute("""UPDATE jobs SET status='queued', message='Waiting for Stenographer',
                                 warning=NULL, started_at=NULL, updated_at=? WHERE id=? AND status='failed'""",
                                 (now(), job_id)).rowcount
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
            db.execute("BEGIN IMMEDIATE")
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
            db.execute("""INSERT INTO job_transport (job_id, lease, expires) VALUES (?, ?, ?)
                          ON CONFLICT(job_id) DO UPDATE SET lease=excluded.lease, expires=excluded.expires""",
                       (job["id"], lease, time() + LEASE_SECONDS))
        digest = job["sha256"]
        if not digest:
            # Original uploads already in the library predate the digest column.
            try:
                with (self.directory / job["id"] / job["filename"]).open("rb") as recording:
                    digest = hashlib.file_digest(recording, "sha256").hexdigest()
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
            db.execute("BEGIN IMMEDIATE")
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
            db.execute("BEGIN IMMEDIATE")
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
            campaign_id = self.library.campaign_id
            session_id = str(uuid5(UUID(campaign_id), job["sha256"]))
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
                db.execute("BEGIN IMMEDIATE")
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
                self.library.record_audio(db, job["sha256"], job_id, job["filename"])
                result = self.library.save_in_transaction(db, manifest, normalized, run_title(run))
                status = "conflict" if result["status"] == "conflict" else "completed"
                message = "Transcript ready. Move the saved run to Trash to use this version." if status == "conflict" else "Transcript ready"
                db.execute("""UPDATE jobs SET run_id=?, session_id=?, status=?, message=?, updated_at=?
                              WHERE id=?""", (lease, result["session_id"], status, message, now(), job_id))
        return self.get(job_id)
