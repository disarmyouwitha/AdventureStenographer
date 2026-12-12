"""Pull and process approved transcription jobs on Wintermute."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Event, Thread
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import UUID

from ..contracts.session_package import ARCHIVE_LIMIT
from ..contracts.worker import EVENT_PREFIX, JOB_API, MAX_AUDIO_BYTES

DOWNLOAD_RANGE_BYTES = 64 * 1024 * 1024


class WorkerError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, *args, **kwargs):
        return None


class Worker:
    def __init__(self, base, token, state=None):
        self.base = base.rstrip("/") + JOB_API
        self.token = token
        self.opener = build_opener(ProxyHandler({}), NoRedirects())
        if state is None:
            state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state") / "stenographer"
        self.results = state / "worker-results" / hashlib.sha256(self.base.encode()).hexdigest()

    def request(self, action, *, payload=None, job=None, timeout=20, byte_range=None):
        headers = {"Authorization": "Bearer " + self.token}
        if byte_range is not None:
            headers["Range"] = byte_range
        if job is not None:
            headers["X-Job-Lease"] = job["lease"]
            action = f'{job["id"]}/{action}'
        body = None
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
            if len(body) > ARCHIVE_LIMIT:
                raise WorkerError("The transcript exceeds the server result size limit.")
            headers["Content-Type"] = "application/json"
        try:
            return self.opener.open(Request(f"{self.base}/{action}", data=body, headers=headers), timeout=timeout)
        except HTTPError as error:
            try:
                data = json.loads(error.read(4096))
                detail = data.get("error")
            except (OSError, ValueError, AttributeError):
                detail = None
            finally:
                error.close()
            raise WorkerError(detail or f"Stenographer returned HTTP {error.code}.", error.code) from error
        except (URLError, OSError) as error:
            raise WorkerError("Could not reach the Stenographer server.") from error

    def post(self, action, payload, job=None):
        with self.request(action, payload=payload, job=job, timeout=90 if action == "complete" else 20) as result:
            try:
                value = json.load(result)
            except (ValueError, OSError) as error:
                raise WorkerError("Stenographer returned an invalid response.") from error
        return value

    def download(self, job, directory):
        filename = job["filename"]
        size = job["size"]
        if (not isinstance(filename, str) or filename in ("", ".", "..") or "\0" in filename
                or Path(filename).name != filename):
            raise WorkerError("The server provided an invalid recording name.")
        if type(size) is not int or not 0 < size <= MAX_AUDIO_BYTES:
            raise WorkerError("The server provided an invalid recording size.")
        source = directory / filename
        digest = hashlib.sha256()
        with source.open("xb") as recording:
            # Bound each response so a reverse proxy can stream large recordings
            # without reaching its response-buffer limit.
            for start in range(0, size, DOWNLOAD_RANGE_BYTES):
                end = min(start + DOWNLOAD_RANGE_BYTES, size) - 1
                with self.request("audio", job=job, byte_range=f"bytes={start}-{end}") as response:
                    remaining = end - start + 1
                    if (response.status != 206
                            or response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}"
                            or response.headers.get("Content-Length") != str(remaining)):
                        raise WorkerError("The server returned an unexpected recording range.")
                    while remaining:
                        chunk = response.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            raise WorkerError("The recording download ended early.")
                        remaining -= len(chunk)
                        recording.write(chunk)
                        digest.update(chunk)
        if digest.hexdigest() != job["sha256"]:
            raise WorkerError("The downloaded audio did not match the hosted recording.")
        return source

    def keep_lease(self, job, finished):
        while not finished.wait(25):
            try:
                self.post("heartbeat", {}, job)
            except WorkerError as error:
                if error.status in (401, 409):
                    return

    def run_engine(self, job, source, output):
        args = [
            sys.executable, "-m", "stenographer.wisp", str(source),
            "--output", str(output), "--profile", job["profile"], "--json-events",
        ]
        if job.get("diarize") is False:
            args.append("--no-diarize")
        if job["speakers"] is not None:
            speakers = str(job["speakers"])
            args.extend(["--min-speakers", speakers, "--max-speakers", speakers])
        error = None
        completed = None
        process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   text=True, errors="replace", start_new_session=True)
        try:
            with process.stdout:
                for line in process.stdout:
                    if not line.startswith(EVENT_PREFIX):
                        continue
                    event = json.loads(line[len(EVENT_PREFIX):])
                    kind = event["event"]
                    if kind in ("stage", "warning"):
                        key = "message" if kind == "stage" else "warning"
                        try:
                            self.post("heartbeat", {key: event["message"][:500]}, job)
                        except WorkerError as exc:
                            if exc.status in (401, 409):
                                raise
                    elif kind == "complete":
                        completed = Path(event["path"])
                    elif kind == "error":
                        error = event["message"]
            if process.wait() or completed is None or completed.parent != output:
                raise WorkerError(error or "WhisperX stopped before producing a transcript.")
        finally:
            if process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
        return completed

    def run(self, job):
        try:
            valid_claim = all(str(UUID(job[key])) == job[key] for key in ("id", "lease"))
        except (KeyError, TypeError, ValueError, AttributeError):
            valid_claim = False
        if not valid_claim:
            raise WorkerError("The server provided an invalid job claim.")
        print(f'Processing job {job["id"]}.', flush=True)
        pending = self.results / f'{job["id"]}.json'
        finished = Event()
        heartbeat = Thread(target=self.keep_lease, args=(job, finished), daemon=True)
        heartbeat.start()
        try:
            if not pending.is_file():
                with TemporaryDirectory(prefix="stenographer-worker-") as scratch:
                    directory = Path(scratch)
                    source = self.download(job, directory)
                    completed = self.run_engine(job, source, directory / "runs")
                    payload = {key: json.loads((completed / f"{key}.json").read_text(encoding="utf-8"))
                               for key in ("run", "transcript")}
                    self.results.mkdir(mode=0o700, parents=True, exist_ok=True)
                    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.results, delete=False) as cache:
                        staged = Path(cache.name)
                        try:
                            json.dump(payload, cache, ensure_ascii=False, allow_nan=False)
                            cache.flush()
                            os.fsync(cache.fileno())
                            staged.replace(pending)
                        finally:
                            staged.unlink(missing_ok=True)
            else:
                print(f'Resuming transcript delivery for job {job["id"]}.', flush=True)
                payload = json.loads(pending.read_text(encoding="utf-8"))
            self.announce_delivery(job)
            for attempt in range(3):
                try:
                    result = self.post("complete", payload, job)
                except WorkerError as error:
                    if error.status == 409:
                        break
                    if error.status is not None and error.status < 500:
                        raise
                    if attempt < 2:
                        sleep(2 ** attempt)
                else:
                    pending.unlink(missing_ok=True)
                    print(f'Job {job["id"]}: {result["status"]}.', flush=True)
                    return True
            # Stop renewing the lease. Ranna will requeue the job and the
            # next claim can send the saved transcript with a fresh lease.
            print(f'Transcript saved locally for delivery retry: {job["id"]}.', file=sys.stderr, flush=True)
            return False
        except (WorkerError, OSError, ValueError, KeyError, KeyboardInterrupt) as error:
            if isinstance(error, KeyboardInterrupt) and pending.is_file():
                raise  # Let the next worker claim resume delivery.
            message = ("Worker stopped. The original audio is still in the queue." if isinstance(error, KeyboardInterrupt)
                       else str(error) if isinstance(error, WorkerError) else "The worker could not process the recording.")
            try:
                self.post("fail", {"message": message[:500]}, job)
            except WorkerError:
                pass  # The host can reclaim an expired lease after a disconnect.
            if isinstance(error, KeyboardInterrupt):
                raise
            print(message, file=sys.stderr, flush=True)
            return False
        finally:
            finished.set()
            heartbeat.join()

    def announce_delivery(self, job):
        try:
            self.post("heartbeat", {"message": "Sending transcript to Ranna"}, job)
        except WorkerError:
            pass  # The completion response determines whether delivery succeeded.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", required=True, help="HTTPS base URL or the loopback end of an SSH tunnel.")
    parser.add_argument("--token-file", type=Path, required=True)
    parser.add_argument("--watch", action="store_true", help="Keep pulling approved jobs until stopped.")
    args = parser.parse_args()
    parsed = urlsplit(args.server)
    if (not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment
            or (parsed.scheme != "https" and not (parsed.scheme == "http"
                    and parsed.hostname in ("127.0.0.1", "::1", "localhost")))):
        parser.error("Use an HTTPS server URL or HTTP on the loopback end of a trusted tunnel.")
    try:
        token = args.token_file.expanduser().read_text().strip()
    except (OSError, UnicodeError):
        parser.error("Could not read the private worker token file.")
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", token):
        parser.error("Invalid worker token file.")

    def interrupt(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    worker = Worker(args.server, token)
    try:
        while True:
            try:
                job = worker.post("claim", {})["job"]
                if job is not None:
                    succeeded = worker.run(job)
                    if not args.watch:
                        return 0 if succeeded else 1
                elif not args.watch:
                    print("No approved transcription jobs are waiting.")
                    return 0
            except WorkerError as error:
                print(str(error), file=sys.stderr, flush=True)
                if not args.watch or error.status in (401, 403):
                    return 1
            sleep(3)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
