"""Durable local transcription queue with one Stenographer worker."""

from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
from threading import Event, Lock, Thread
from uuid import uuid4

from audio import MAX_AUDIO_BYTES, audio_filename, receive_audio
from library import Conflict, Missing, StenographerRuns, now, require_id
from shared.session_package import PackageError
from stenographer.wisp import EVENT_PREFIX, PROFILES

MAX_PENDING_BYTES = 6 * 1024**3


class Jobs:
    def __init__(self, library, directory, python):
        self.library = library
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.python = python
        self.wake = Event()
        self.stopping = Event()
        self.process_lock = Lock()
        self.process = None
        self.thread = None
        self.lock_file = None
        with closing(library.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY, filename TEXT NOT NULL, size INTEGER NOT NULL,
                speakers INTEGER, profile TEXT NOT NULL, status TEXT NOT NULL,
                message TEXT NOT NULL, warning TEXT, created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL, started_at TEXT, run_id TEXT, session_id TEXT
            )""")

    def start(self):
        self.lock_file = (self.directory / ".worker.lock").open("a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            self.lock_file.close()
            raise Conflict("This library already has a running transcription worker.") from error
        with closing(self.library.connect()) as db, db:
            abandoned = db.execute("SELECT id FROM jobs WHERE status = 'uploading'").fetchall()
            db.execute("""UPDATE jobs SET status = 'failed', message = 'Interrupted when the server stopped.',
                       updated_at = ? WHERE status IN ('uploading', 'processing')""", (now(),))
        for row in abandoned:
            (self.directory / row["id"] / "upload.partial").unlink(missing_ok=True)
        self.thread = Thread(target=self.work, daemon=True, name="Stenographer queue")
        self.thread.start()

    def prepare_waiting(self, job_id):
        require_id(job_id)
        with closing(self.library.connect()) as db, db:
            changed = db.execute("""UPDATE jobs SET status='queued', message='Waiting for Stenographer',
                                  updated_at=? WHERE id=? AND status='waiting'""", (now(), job_id)).rowcount
        if not changed:
            job = self.get(job_id)
            if job["status"] not in ("queued", "processing", "completed"):
                raise Conflict("This job is not waiting to be started.")
        self.wake.set()
        return self.get(job_id)

    def stop(self):
        self.stopping.set()
        self.wake.set()
        with self.process_lock:
            if self.process is not None:
                try:
                    os.killpg(self.process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
        if self.thread is not None:
            self.thread.join(timeout=3)
        if self.lock_file is not None and (self.thread is None or not self.thread.is_alive()):
            self.lock_file.close()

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
            receive_audio(stream, length, folder / filename)
        except (OSError, PackageError):
            self.update(job_id, status="failed", message="The upload did not finish. Choose the file again.")
            raise
        self.update(job_id, status="waiting", message="Ready to transcribe")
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

    def claim(self):
        with closing(self.library.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at, id LIMIT 1").fetchone()
            if row is None:
                return None
            db.execute("""UPDATE jobs SET status='processing', message='Starting Stenographer',
                       started_at=?, updated_at=? WHERE id=?""", (now(), now(), row["id"]))
            return dict(row)

    def work(self):
        while not self.stopping.is_set():
            self.wake.clear()
            try:
                job = self.claim()
            except sqlite3.OperationalError:
                self.stopping.wait(1)
                continue
            if job is None:
                self.wake.wait()
                continue
            try:
                self.transcribe(job)
            except (Conflict, PackageError, OSError, sqlite3.Error) as error:
                message = str(error) if isinstance(error, (Conflict, PackageError)) else "Could not run Stenographer. Check the worker environment and available disk space."
                try:
                    self.update(job["id"], status="failed", message=message)
                except sqlite3.Error:
                    self.stopping.wait(1)

    def transcribe(self, job):
        job_id = job["id"]
        folder = self.directory / job_id
        output = folder / "runs"
        args = [
            str(self.python), "-m", "stenographer.wisp", str(folder / job["filename"]),
            "--output", str(output), "--profile", job["profile"], "--json-events",
        ]
        if job["speakers"] is not None:
            speakers = str(job["speakers"])
            args.extend(["--min-speakers", speakers, "--max-speakers", speakers])

        with self.process_lock:
            if self.stopping.is_set():
                return
            process = subprocess.Popen(args, cwd=Path(__file__).resolve().parent.parent,
                                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                       errors="replace", start_new_session=True)
            self.process = process
        error = None
        completed = None
        try:
            with process.stdout:
                for line in process.stdout:
                    if not line.startswith(EVENT_PREFIX):
                        continue
                    try:
                        event = json.loads(line[len(EVENT_PREFIX):])
                    except json.JSONDecodeError:
                        continue
                    kind = event["event"]
                    if kind == "stage":
                        self.update(job_id, message=event["message"])
                    elif kind == "warning":
                        self.update(job_id, warning=event["message"])
                    elif kind == "complete":
                        completed = Path(event["path"])
                    elif kind == "error":
                        error = event["message"]
            code = process.wait()
        finally:
            with self.process_lock:
                self.process = None

        if code or completed is None or completed.parent != output:
            self.update(job_id, status="failed", message=error or "Stenographer stopped before producing a transcript.")
            return
        self.update(job_id, run_id=completed.name)
        self.save_result(job_id)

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
        self.wake.set()
        return self.get(job_id)
