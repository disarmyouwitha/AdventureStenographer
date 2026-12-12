"""Run the local Stenographer transcript library on the loopback interface."""

import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from hmac import compare_digest
import json
import os
import re
import secrets
import shutil
from pathlib import Path
import signal
import socket
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
from urllib.parse import parse_qs, unquote, urlsplit

from .access import Membership, valid_username
from .audio import AUDIO_TYPES, attach_audio, byte_range, recording_path
from .jobs import Jobs
from .library import Conflict, Library, Missing, require_id
from .signin import SignIn
from .transcript_text import transcript_text
from ..investigation.state import Analysis, FILES as ANALYSIS_FILES
from ..ai.contracts import AI_RESULT_LIMIT, AI_WORKER_API, configured_codex
from ..ai.jobs import AIJobs
from ..persistence.database import DatabaseError, MySQL
from ..world.notes import DMNotes
from ..world.model import KINDS, World, choice, number
from ..world.semantic import Semantic
from ..contracts.session_package import ARCHIVE_LIMIT, PackageError, without_speakers
from ..contracts.worker import JOB_API, MAX_AUDIO_BYTES


INVESTIGATION_API = "/api/investigation-worker"

APP = Path(__file__).resolve().parent
ROOT = APP.parent.parent


FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


OPERATOR_POSTS = {
    "/api/jobs", "/api/jobs/start", "/api/jobs/retry", "/api/jobs/save", "/api/jobs/remove", "/api/analysis",
    "/api/world/review/decision",
}


class LocalServer(ThreadingHTTPServer):
    def __init__(self, port, library, worker_token=None, public_origin=None, storage_limit=None, *,
                 world=False, ai_token=None, invite_only=False, codex_ai=False, wav_mp3_kbps=None,
                 investigation_token=None, investigation_state=None, password_file=None):
        if ai_token and (ai_token == worker_token or public_origin and (not invite_only or not codex_ai)):
            raise ValueError("Hosted AI requires signed-in members, Codex and a separate worker token.")
        if codex_ai and not ai_token:
            raise ValueError("Codex requires a separate AI worker token.")
        if invite_only and not public_origin:
            raise ValueError("Invite-only access requires a trusted authentication proxy.")
        if password_file and not invite_only:
            raise ValueError("Form sign-in requires invite-only HTTPS.")
        super().__init__(("127.0.0.1", port), Handler)
        self.library = library
        self.jobs = Jobs(library, library.database.parent / "audio-jobs", wav_mp3_kbps)
        self.world = World(library) if world else None
        self.semantic = Semantic(self.world) if self.world else None
        self.dm_notes = DMNotes(library) if world else None
        self.membership = Membership(library) if invite_only else None
        self.signin = SignIn(password_file) if password_file else None
        self.ai = AIJobs(library, configured_codex() if codex_ai else None) if ai_token else None
        self.ai_token = ai_token
        self.worker_token = worker_token
        self.investigation_token = investigation_token
        self.analysis = Analysis(investigation_state) if investigation_state else None
        self.public_origin = public_origin
        self.local_origin = f"http://127.0.0.1:{self.server_port}"
        self.local_host = urlsplit(self.local_origin).netloc
        self.origin = public_origin or self.local_origin
        self.host = urlsplit(self.origin).netloc
        self.storage_limit = storage_limit
        self.upload_lock = Lock()
        self.transcript_search_lock = Lock()

    def check_storage(self, length):
        if self.storage_limit is None:
            return
        if shutil.disk_usage(self.jobs.directory).free - length < 4 * 1024**3:
            raise Conflict("There isn’t enough disk space to accept this recording.")
        used = sum(path.stat().st_size for path in self.jobs.directory.rglob("*") if path.is_file())
        if used + length > self.storage_limit:
            raise Conflict("This recording would exceed the library’s storage limit.")


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(20)
        super().setup()

    def log_message(self, _template, *_args):
        pass

    def send_data(self, status, body, content_type, *, filename=None, cookie=None, redirect=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        if cookie:
            self.send_header("Set-Cookie", cookie)
        if redirect:
            self.send_header("Location", redirect)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self';")
        self.end_headers()
        self.wfile.write(body)

    def respond(self, status, data, *, cookie=None):
        self.send_data(status, json.dumps(data, ensure_ascii=True).encode(), "application/json; charset=utf-8", cookie=cookie)

    def trusted_host(self):
        if self.headers.get_all("Host") == [self.server.host]:
            return True
        self.respond(HTTPStatus.FORBIDDEN, {"error": "Open Stenographer at its configured address."})
        return False

    def browser_user(self):
        if not self.server.public_origin:
            return "Local editor", "admin"
        signin = self.server.signin
        if signin:
            actor = signin.identity(signin.token(self.headers))
        else:
            users = self.headers.get_all("X-Stenographer-User") or []
            actor = users[0] if len(users) == 1 else None
        if not valid_username(actor):
            if signin and self.command == "GET" and self.path in ("/", "/login"):
                self.send_data(HTTPStatus.OK, (APP / "static/signin.html").read_bytes(), "text/html; charset=utf-8")
            else:
                self.respond(HTTPStatus.UNAUTHORIZED, {"error": "Sign in to Stenographer."})
            return None
        if self.server.membership is None:
            return actor, "admin"
        role = self.server.membership.role(actor)
        if role is None:
            self.respond(HTTPStatus.FORBIDDEN, {"error": "This account is not invited to the campaign."})
            return None
        return actor, role

    def post_signin(self):
        signin = self.server.signin
        if self.headers.get_all("Origin") != [self.server.origin]:
            self.respond(HTTPStatus.FORBIDDEN, {"error": "Open the Stenographer sign-in page."})
            return
        if self.path == "/logout":
            self.respond(HTTPStatus.OK, {"signed_out": True}, cookie=signin.end(signin.token(self.headers)))
            return
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            raise PackageError("Use the Stenographer sign-in form.")
        length = self.content_length(4096)
        data = parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True, max_num_fields=2)
        user, = data.get("username", [""])
        password, = data.get("password", [""])
        if (not valid_username(user) or not 1 <= len(password.encode("utf-8")) <= 256
                or any(ch in password for ch in "\0\r\n")
                or not signin.verify(user, password) or not self.server.membership.role(user)):
            self.respond(HTTPStatus.UNAUTHORIZED, {"error": "Check your username and password and try again."})
            return
        cookie = signin.start(user, signin.token(self.headers))
        self.send_data(HTTPStatus.SEE_OTHER, b"", "text/plain; charset=utf-8", cookie=cookie, redirect="/")

    def world_available(self, actor):
        return self.server.world is not None and (not self.server.public_origin or actor != "public")

    def world_setup_available(self, role):
        return self.server.world is not None and role == "admin" and (
            self.server.public_origin is None or self.server.membership is not None
        )

    def dm_notes_available(self, role):
        return self.server.dm_notes is not None and role in {"admin", "dm"} and (
            self.server.public_origin is None or self.server.membership is not None
        )

    def operator_required(self, role):
        if role in {"admin", "dm"}:
            return True
        self.respond(HTTPStatus.FORBIDDEN, {"error": "This action is limited to campaign operators."})
        return False

    def do_GET(self):
        if not self.trusted_host():
            return
        try:
            if self.path.startswith(JOB_API + "/"):
                if not self.trusted_bearer(self.server.worker_token, "A Stenographer worker token is required."):
                    return
                job_id, _, action = self.path.removeprefix(JOB_API + "/").partition("/")
                if action == "audio":
                    path = self.server.jobs.worker_audio(job_id, self.headers.get("X-Job-Lease"))
                    self.stream_audio(path)
                    return
                self.respond(HTTPStatus.NOT_FOUND, {"error": "Unknown worker action."})
                return
            if self.server.signin and self.path in ("/style.css", "/signin.js"):
                name = self.path[1:]
                content_type = "text/css" if name == "style.css" else "text/javascript"
                self.send_data(HTTPStatus.OK, (APP / "static" / name).read_bytes(), content_type + "; charset=utf-8")
                return
            user = self.browser_user()
            if user is None:
                return
            actor, role = user
            if self.server.signin and self.path == "/login":
                self.send_data(HTTPStatus.SEE_OTHER, b"", "text/plain; charset=utf-8", redirect="/")
                return
            if self.path in FILES:
                filename, content_type = FILES[self.path]
                self.send_data(HTTPStatus.OK, (APP / "static" / filename).read_bytes(), content_type)
                return
            if self.path == "/api/library":
                self.respond(HTTPStatus.OK, {
                    "campaign_id": self.server.library.campaign_id,
                    "sign_out_enabled": self.server.signin is not None,
                    "world_enabled": self.world_available(actor),
                    "world_setup_enabled": self.world_setup_available(role),
                    "review_enabled": self.world_available(actor) and role in {"admin", "dm"},
                    "dm_notes_enabled": self.dm_notes_available(role),
                    "operator_enabled": role in {"admin", "dm"},
                    "analysis_enabled": self.server.analysis is not None,
                    "wav_mp3_kbps": self.server.jobs.wav_mp3_kbps,
                    "ai_enabled": self.server.ai is not None and role in {"admin", "dm"},
                    "ai_tasks": self.server.ai.tasks if self.server.ai and role in {"admin", "dm"} else (),
                    "ai_provider": self.server.ai.configuration["provider"] if self.server.ai and role in {"admin", "dm"} else None,
                    "sessions": self.server.library.sessions(),
                    "characters": self.server.library.characters(),
                })
                return
            if urlsplit(self.path).path == "/api/transcript-search":
                if len(self.path) > 3000:
                    raise PackageError("The search query is too long.")
                values = parse_qs(urlsplit(self.path).query).get("q", [])
                if len(values) != 1:
                    raise PackageError("Enter one search term or phrase.")
                if not self.server.transcript_search_lock.acquire(blocking=False):
                    raise Conflict("Another transcript search is running. Try again in a moment.")
                try:
                    results = self.server.library.search_transcripts(values[0])
                finally:
                    self.server.transcript_search_lock.release()
                self.respond(HTTPStatus.OK, {"sessions": results})
                return
            if self.path.startswith("/api/dm-notes/") and self.dm_notes_available(role):
                ident = self.path.removeprefix("/api/dm-notes/")
                self.respond(HTTPStatus.OK, self.server.dm_notes.read(ident))
                return
            if self.server.ai and self.path.startswith("/api/ai/") and not self.operator_required(role):
                return
            if self.server.ai and self.path == "/api/ai/jobs":
                self.respond(HTTPStatus.OK, {"jobs": self.server.ai.list()})
                return
            if self.server.ai and self.path.startswith("/api/ai/jobs/"):
                self.respond(HTTPStatus.OK, self.server.ai.detail(self.path.removeprefix("/api/ai/jobs/")))
                return
            if self.path == "/api/world/setup" and self.world_setup_available(role):
                self.respond(HTTPStatus.OK, self.server.world.setup())
                return
            if self.path == "/api/world" and self.world_available(actor):
                self.respond(HTTPStatus.OK, self.server.world.roster())
                return
            if self.path.startswith("/api/world/review") and self.world_available(actor):
                if not self.operator_required(role):
                    return
                review = urlsplit(self.path)
                if review.path == "/api/world/review":
                    filters = parse_qs(review.query)
                    page = filters.get("page", ["0"])[0]
                    if not re.fullmatch(r"[0-9]{1,7}", page):
                        raise PackageError("Invalid review page.")
                    status = filters.get("status", ["open"])[0]
                    self.respond(HTTPStatus.OK, self.server.semantic.review_queue(status, int(page)))
                    return
                if review.path.startswith("/api/world/review/"):
                    ident = review.path.removeprefix("/api/world/review/")
                    self.respond(HTTPStatus.OK, self.server.semantic.review_detail(ident))
                    return
            if self.path.startswith("/api/world/") and self.world_available(actor):
                route = urlsplit(self.path)
                filters = parse_qs(route.query)
                through = filters.get("through", [None])[0]
                if route.path == "/api/world/search":
                    query = filters.get("q", [""])[0]
                    self.respond(HTTPStatus.OK, self.server.world.search(query, through=through))
                    return
                if route.path == "/api/world/timeline":
                    page = filters.get("page", ["0"])[0]
                    if not re.fullmatch(r"[0-9]{1,6}", page):
                        raise PackageError("Invalid timeline page.")
                    data = self.server.world.timeline(through=through, related=filters.get("related", [None])[0],
                                                       kind=filters.get("kind", [None])[0], page=int(page))
                    self.respond(HTTPStatus.OK, data)
                    return
                if route.path.startswith("/api/world/entities/"):
                    ident = require_id(route.path.removeprefix("/api/world/entities/"))
                    self.respond(HTTPStatus.OK, self.server.world.detail(ident, through=through))
                    return
            if self.path == "/api/jobs":
                if not self.operator_required(role):
                    return
                jobs = self.server.jobs.list()
                sessions = {(s["id"], s["run_id"]): s for s in self.server.library.sessions()}
                other = []
                for job in jobs:
                    session = sessions.pop((job["session_id"], job["run_id"]), None)
                    pending = job.pop("pending_title")
                    override = session["title_override"] if session else pending
                    job.update(self.server.library.session_metadata(Path(job["filename"]).stem, override))
                    if self.server.analysis and job["status"] == "completed" and session:
                        job["analysis"] = self.server.analysis.summary(session, automatic=True)
                if self.server.analysis:
                    other = [s | {"analysis": self.server.analysis.summary(s)} for s in sessions.values()
                             if self.server.analysis.tracked(s)]
                self.respond(HTTPStatus.OK, {"jobs": [job for job in jobs if job["status"] != "dismissed"], "analyses": other,
                                            "analysis_paused": bool(self.server.analysis and self.server.analysis.paused)})
                return
            if self.path.startswith("/api/sessions/"):
                route = self.path.removeprefix("/api/sessions/").split("/")
                if len(route) == 2 and route[1] == "audio":
                    self.send_audio(route[0])
                    return
                if len(route) == 2 and route[1] == "transcript.txt":
                    library = self.server.library
                    session = library.transcript(require_id(route[0]))
                    if session is None:
                        raise Missing("This session was not found.")
                    self.send_data(HTTPStatus.OK, transcript_text(session), "text/plain; charset=utf-8",
                                   filename="transcript.txt")
                    return
                if len(route) in (2, 3) and route[1] == "analysis":
                    session = self.analysis_session(route[0])
                    analysis = self.server.analysis
                    if len(route) == 2:
                        automatic = any(s["id"] == session["id"] and s["run_id"] == session["run_id"]
                                        for s in self.server.jobs.completed_sessions())
                        state = analysis.summary(session, automatic=automatic)
                        self.respond(HTTPStatus.OK, {"status": state, "files": ANALYSIS_FILES if state == "completed" else ()})
                        return
                    data = analysis.output(session, route[2])
                    if data is None:
                        raise Missing("This analysis file is unavailable.")
                    kind = "application/json" if route[2].endswith(".json") else "text/plain"
                    self.send_data(HTTPStatus.OK, data, kind + "; charset=utf-8", filename=route[2])
                    return
                if len(route) == 4 and route[1] == "segments" and route[3] == "history":
                    self.respond(HTTPStatus.OK, self.server.library.segment_history(route[0], route[2]))
                    return
                if len(route) == 1:
                    session = self.server.library.transcript(route[0])
                    if session is not None:
                        if self.server.world is None:
                            session.pop("assignments", None)
                            session.pop("speaker_players", None)
                            for segment in session["segments"]:
                                segment.pop("speaker", None)
                        session["audio_available"] = self.audio_path(route[0]) is not None
                        if self.server.ai and role in {"admin", "dm"}:
                            session["ai_review"] = self.server.ai.transcript_review(session["id"], session["run_id"])
                        self.respond(HTTPStatus.OK, session)
                        return
            self.respond(HTTPStatus.NOT_FOUND, {"error": "This page or session was not found."})
        except Conflict as error:
            self.respond(HTTPStatus.CONFLICT, {"error": str(error)})
        except Missing as error:
            self.respond(HTTPStatus.NOT_FOUND, {"error": str(error)})
        except PackageError as error:
            self.respond(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except (sqlite3.Error, DatabaseError, OSError):
            self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not read the local library."})

    def analysis_session(self, session_id):
        ident = require_id(session_id)
        if self.server.analysis:
            session = next((s for s in self.server.library.sessions() if s["id"] == ident), None)
            if session:
                return session
        raise Missing("Session analysis is unavailable.")

    def audio_path(self, session_id):
        return (recording_path(self.server.library, self.server.jobs.directory, session_id)
                or self.server.jobs.saved_audio(session_id))

    def send_audio(self, session_id):
        if self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site"):
            self.respond(HTTPStatus.FORBIDDEN, {"error": "Open the recording in Stenographer."})
            return
        path = self.audio_path(session_id)
        if path is None:
            raise Missing("This session has no attached recording.")
        self.stream_audio(path)

    def stream_audio(self, path):
        if path.suffix.lower() not in AUDIO_TYPES:
            raise Missing("This session has no attached recording.")
        with path.open("rb") as audio:
            size = os.fstat(audio.fileno()).st_size
            start, end = 0, size - 1
            requested = self.headers.get("Range")
            status = HTTPStatus.OK
            if requested:
                try:
                    start, end = byte_range(requested, size)
                except ValueError:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = HTTPStatus.PARTIAL_CONTENT
            self.send_response(status)
            self.send_header("Content-Type", AUDIO_TYPES[path.suffix.lower()])
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            if requested:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            audio.seek(start)
            remaining = end - start + 1
            try:
                while remaining:
                    block = audio.read(min(remaining, 256 * 1024))
                    if not block:
                        break
                    self.wfile.write(block)
                    remaining -= len(block)
            except (ConnectionError, socket.timeout):
                return

    def content_length(self, limit):
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(lengths) != 1:
            raise PackageError("The request must include one content length.")
        length = lengths[0]
        if not length.isascii() or not length.isdigit() or len(length) > 10:
            raise PackageError("Invalid request length.")
        length = int(length)
        if not 0 < length <= limit:
            raise PackageError("The request is empty or exceeds the size limit.")
        return length

    def read_body(self, limit):
        length = self.content_length(limit)
        body = self.rfile.read(length)
        if len(body) != length:
            raise PackageError("The request ended before the body was received.")
        return body

    def read_object(self, limit=4096):
        if self.headers.get_content_type() != "application/json":
            raise PackageError("Expected a JSON request.")
        data = json.loads(self.read_body(limit))
        if not isinstance(data, dict):
            raise PackageError("Expected a JSON object.")
        return data

    def trusted_bearer(self, expected, message):
        value = self.headers.get_all("Authorization") or []
        if expected and len(value) == 1 and compare_digest(value[0].encode("utf-8"), b"Bearer " + expected.encode("ascii")):
            return True
        self.respond(HTTPStatus.UNAUTHORIZED, {"error": message})
        return False

    def post_worker(self):
        if not self.trusted_bearer(self.server.worker_token, "A Stenographer worker token is required."):
            return
        jobs = self.server.jobs
        if self.path == JOB_API + "/claim":
            self.read_object()
            self.respond(HTTPStatus.OK, {"job": jobs.claim()})
            return
        job_id, _, action = self.path.removeprefix(JOB_API + "/").partition("/")
        handlers = {"heartbeat": jobs.heartbeat, "fail": jobs.fail, "complete": jobs.complete}
        if action not in handlers:
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Unknown worker action."})
            return
        lease = self.headers.get("X-Job-Lease")
        result = handlers[action](job_id, lease, self.read_object(ARCHIVE_LIMIT if action == "complete" else 4096))
        self.respond(HTTPStatus.OK, result)

    def post_ai_worker(self):
        if not self.trusted_bearer(self.server.ai_token, "An AI worker token is required."):
            return
        jobs = self.server.ai
        route = self.path.removeprefix(AI_WORKER_API + "/")
        if route == "claim":
            self.respond(HTTPStatus.OK, {"job": jobs.claim(self.read_object())})
            return
        ident, _, action = route.partition("/")
        handlers = {"heartbeat": jobs.heartbeat, "fail": jobs.fail, "complete": jobs.complete}
        if action not in handlers:
            raise Missing("Unknown AI worker action.")
        payload = self.read_object(AI_RESULT_LIMIT if action == "complete" else 4096)
        self.respond(HTTPStatus.OK, handlers[action](ident, self.headers.get("X-Job-Lease"), payload))

    def post_investigation_worker(self):
        if self.headers.get_all("Host") != [self.server.local_host] or not self.server.investigation_token:
            raise Missing("Unknown route.")
        if not self.trusted_bearer(self.server.investigation_token, "An investigation worker token is required."):
            return
        data = self.read_object()
        library = self.server.library
        if self.path == INVESTIGATION_API + "/sessions":
            sessions = {(s["id"], s["run_id"]): s for s in self.server.jobs.completed_sessions()}
            if self.server.analysis:
                for s in library.sessions():
                    if self.server.analysis.tracked(s):
                        sessions.setdefault((s["id"], s["run_id"]), s)
            self.respond(HTTPStatus.OK, {"sessions": sorted(sessions.values(), key=lambda s: (s["imported_at"], s["id"]))})
        elif self.path == INVESTIGATION_API + "/source":
            session_id, run_id = require_id(data.get("id")), require_id(data.get("run_id"))
            session = library.transcript(session_id, include_source=True)
            if session is None or session["run_id"] != run_id:
                raise Missing("This transcription is no longer available.")
            self.respond(HTTPStatus.OK, {
                "session": {key: session[key] for key in ("id", "run_id", "title", "imported_at", "snapshot_version")},
                "canonical": without_speakers(session["canonical"]),
                "manifest": {key: value for key, value in session["manifest"].items() if key != "files"},
                "readable": transcript_text(session).decode("utf-8"),
            })
        else:
            raise Missing("Unknown route.")

    def do_POST(self):
        if self.path.startswith(INVESTIGATION_API + "/"):
            try:
                self.post_investigation_worker()
            except Missing as error:
                self.respond(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except (PackageError, ValueError):
                self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid investigation request."})
            except (OSError, DatabaseError, sqlite3.Error):
                self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not load investigation source."})
            return
        ai_worker = self.path.startswith(AI_WORKER_API + "/")
        if ai_worker:
            # The HTTPS proxy supplies the public Host. AI jobs carrying private
            # transcript text are available to the local worker listener only.
            if self.headers.get_all("Host") != [self.server.local_host]:
                self.respond(HTTPStatus.NOT_FOUND, {"error": "Unknown route."})
                return
        elif not self.trusted_host():
            return
        try:
            if self.path.startswith(JOB_API + "/"):
                self.post_worker()
                return
            if ai_worker:
                if self.server.ai:
                    self.post_ai_worker()
                else:
                    raise Missing("AI processing is disabled.")
                return
            if self.server.signin and self.path in ("/login", "/logout"):
                self.post_signin()
                return
            user = self.browser_user()
            if user is None:
                return
            actor, role = user
            if self.headers.get_all("Origin") != [self.server.origin]:
                self.respond(HTTPStatus.FORBIDDEN, {"error": "Requests must come from the local Stenographer page."})
                return
            if self.server.ai and self.path.startswith("/api/ai/") and not self.operator_required(role):
                return
            if (self.path in OPERATOR_POSTS or self.path.startswith("/api/sessions/") and self.path.endswith("/audio")):
                if not self.operator_required(role):
                    return
            if self.path == "/api/jobs":
                if self.headers.get_content_type() != "application/octet-stream":
                    raise PackageError("Choose an audio file to upload.")
                hint = self.headers.get("X-Speaker-Count", "")
                if hint and (not hint.isascii() or not hint.isdigit() or len(hint) > 3):
                    raise PackageError("Enter a speaker count from 1 to 100, or leave it blank for Auto.")
                length = self.content_length(MAX_AUDIO_BYTES)
                if not self.server.upload_lock.acquire(blocking=False):
                    raise Conflict("Another upload is finishing. Try again in a moment.")
                try:
                    self.server.check_storage(length)
                    job = self.server.jobs.upload(
                        self.rfile, length, unquote(self.headers.get("X-Audio-Name", "")),
                        int(hint) if hint else None, self.headers.get("X-Processing-Profile", "gpu"),
                        title=unquote(self.headers.get("X-Session-Title", "")),
                        auto_start=self.headers.get("X-Auto-Transcribe") == "1",
                    )
                finally:
                    self.server.upload_lock.release()
                self.respond(HTTPStatus.ACCEPTED, job)
                return

            library = self.server.library
            if self.path.startswith("/api/sessions/") and self.path.endswith("/audio"):
                if self.headers.get_content_type() != "application/octet-stream":
                    raise PackageError("Choose the original audio to attach.")
                session_id = self.path.removeprefix("/api/sessions/").removesuffix("/audio")
                length = self.content_length(MAX_AUDIO_BYTES)
                if not self.server.upload_lock.acquire(blocking=False):
                    raise Conflict("Another upload is finishing. Try again in a moment.")
                try:
                    self.server.check_storage(length)
                    attach_audio(library, self.server.jobs.directory, session_id, self.rfile,
                                 length, unquote(self.headers.get("X-Audio-Name", "")))
                finally:
                    self.server.upload_lock.release()
                self.respond(HTTPStatus.OK, {"audio_available": True})
                return
            if self.path == "/api/dm-notes" and self.dm_notes_available(role):
                data = self.read_object(128 * 1024)
                self.respond(HTTPStatus.OK, self.server.dm_notes.revise(data, actor=actor))
                return
            if self.server.ai and self.path == "/api/ai/jobs":
                self.respond(HTTPStatus.ACCEPTED, {"jobs": self.server.ai.enqueue(self.read_object())})
                return
            if self.server.ai and self.path.startswith("/api/ai/jobs/"):
                path = self.path.removeprefix("/api/ai/jobs/")
                ident, _, action = path.partition("/")
                self.respond(HTTPStatus.OK, self.server.ai.change_status(ident, action))
                return
            if self.server.ai and self.path == "/api/ai/attribution/decision":
                self.respond(HTTPStatus.OK, self.server.ai.decide_attribution(self.read_object(), actor))
                return
            if self.server.ai and self.path == "/api/ai/editorial/decision":
                self.respond(HTTPStatus.OK, self.server.ai.decide_editorial(self.read_object(), actor))
                return
            if self.path == "/api/world/setup" and self.world_setup_available(role):
                data = self.read_object()
                action = data.get("operation")
                world = self.server.world
                if action == "campaign":
                    world.create(data.get("title"))
                elif action == "session":
                    world.add_session(data.get("session_id"), data.get("sequence"))
                elif action == "player":
                    world.add_entity({"kind": "player", "name": data.get("name")})
                elif action == "character":
                    world.adopt_workshop_character(data.get("character_id"), role=data.get("character_role"),
                                                   player_id=data.get("player_id"))
                else:
                    raise PackageError("Unknown World setup action.")
                self.respond(HTTPStatus.OK, {"status": "saved"})
                return
            if self.path == "/api/world/review/decision" and self.world_available(actor):
                data = self.read_object(16 * 1024)
                target = self.server.semantic.decide(
                    data.get("id"), data.get("decision"), actor=actor, reason=data.get("reason", ""),
                    context_revision=data.get("context_revision"), decision_revision=number(data.get("decision_revision")),
                    replace=data.get("replace"), existing_entity=data.get("existing_entity_id"),
                )
                self.respond(HTTPStatus.OK, {"target_id": target})
                return
            if self.path == "/api/world/entities" and self.world_available(actor):
                data = self.read_object(32 * 1024)
                choice(data.get("kind"), KINDS - {"player"})
                ident = self.server.world.add_entity(data)
                self.respond(HTTPStatus.CREATED, {"id": ident})
                return
            if self.path == "/api/world/aliases" and self.world_available(actor):
                data = self.read_object()
                ident = self.server.world.add_term(data.get("term"), data.get("preferred"), actor=actor,
                                                   entity_id=require_id(data.get("entity_id")), session_id=data.get("session_id"))
                self.respond(HTTPStatus.OK, {"id": ident})
                return
            if self.path == "/api/world/relationships" and self.world_available(actor):
                ident = self.server.world.record_assertion(self.read_object(32 * 1024), actor=actor)
                self.respond(HTTPStatus.CREATED, {"id": ident})
                return
            if self.path == "/api/world/relationships/correct" and self.world_available(actor):
                data = self.read_object(32 * 1024)
                ident = self.server.world.correct_assertion(data.get("id"), data, actor=actor)
                self.respond(HTTPStatus.OK, {"id": ident})
                return
            if self.path == "/api/world/events" and self.world_available(actor):
                ident = self.server.world.record_event(self.read_object(32 * 1024), actor=actor)
                self.respond(HTTPStatus.CREATED, {"id": ident})
                return
            if self.path == "/api/world/events/correct" and self.world_available(actor):
                data = self.read_object()
                ident = self.server.world.correct_event(data.get("id"), data, actor=actor)
                self.respond(HTTPStatus.OK, {"id": ident})
                return
            if self.path == "/api/dialogue":
                self.respond(HTTPStatus.OK, library.revise_dialogue(self.read_object(128 * 1024), actor=actor))
                return
            if self.path == "/api/session-title":
                self.respond(HTTPStatus.OK, library.save_session_title(self.read_object()))
                return
            if self.path == "/api/analysis":
                request = self.read_object()
                session = self.analysis_session(request.get("id"))
                if request.get("run_id") != session["run_id"]:
                    raise Conflict("The session has a different transcription run. Reopen it before requesting analysis.")
                try:
                    self.server.analysis.request(session)
                except ValueError as error:
                    raise Missing("This transcript does not support analysis.") from error
                self.respond(HTTPStatus.ACCEPTED, {"status": self.server.analysis.summary(session)})
                return
            if self.path == "/api/assignments" and self.server.world is not None:
                self.respond(HTTPStatus.OK, library.assign_character(self.read_object()))
                return
            actions = {
                "/api/characters": library.save_character,
                "/api/jobs/start": lambda data: self.server.jobs.prepare_waiting(data.get("id")),
                "/api/jobs/retry": lambda data: self.server.jobs.retry(data.get("id")),
                "/api/jobs/save": lambda data: self.server.jobs.save_result(data.get("id")),
                "/api/jobs/remove": lambda data: self.server.jobs.remove(data.get("id"), data.get("status")),
            }
            if self.path in actions:
                self.respond(HTTPStatus.OK, actions[self.path](self.read_object()))
                return
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Unknown action."})
        except Missing as error:
            self.respond(HTTPStatus.NOT_FOUND, {"error": str(error)})
        except Conflict as error:
            self.respond(HTTPStatus.CONFLICT, {"error": str(error)})
        except PackageError as error:
            self.respond(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except (UnicodeError, ValueError, RecursionError):
            self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid request."})
        except (socket.timeout, sqlite3.Error, DatabaseError, OSError):
            self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not complete the request."})


def main(local_worker_default=False):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    store = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    parser.add_argument("--data-dir", type=Path, default=store / "adventure-log")
    parser.add_argument("--invite-only", action="store_true", help="Require membership behind a trusted HTTPS authentication proxy.")
    parser.add_argument("--password-file", type=Path, help="Use an htpasswd file for the HTTPS sign-in page.")
    parser.add_argument("--mysql-config", type=Path, help="Use a migrated MySQL library with this private settings file.")
    parser.add_argument("--session-titles", type=Path, help="Read a JSON object of numbered session titles.")
    parser.add_argument("--investigation-token-file", type=Path, help="Allow a private loopback investigation worker.")
    parser.add_argument("--investigation-state", type=Path, default=Path("/var/lib/stenographer-investigation"))
    parser.add_argument("--worker-token-file", type=Path, help="Enable the worker API with a private token file.")
    parser.add_argument("--public-origin", help="HTTPS origin served by a trusted authentication proxy.")
    parser.add_argument("--storage-limit-gib", type=int, help="Limit total recording and artifact storage.")
    parser.add_argument("--audio-mp3-kbps", "--wav-mp3-kbps", dest="wav_mp3_kbps", choices=(48, 80, 96, 128),
                        type=int, help="Transcode uploaded WAV and MP3 recordings to MP3. The 48 kbps setting uses mono.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--local-worker", dest="local_worker", action="store_true")
    mode.add_argument("--no-worker", dest="local_worker", action="store_false")
    parser.set_defaults(local_worker=local_worker_default)
    parser.add_argument("--worker-python", type=Path, default=ROOT / ".venv/bin/python")
    args = parser.parse_args()
    if args.public_origin and not re.fullmatch(r"https://[a-z0-9][a-z0-9.-]+", args.public_origin):
        parser.error("Use the HTTPS hostname without a path as the public origin.")
    if args.invite_only and not args.public_origin:
        parser.error("Invite-only access requires a trusted HTTPS authentication proxy.")
    if args.password_file:
        args.password_file = args.password_file.expanduser().resolve()
        if not args.invite_only or not shutil.which("htpasswd") or not os.access(args.password_file, os.R_OK):
            parser.error("Form sign-in requires invite-only HTTPS, htpasswd, and a readable password file.")
    if args.public_origin and (not args.storage_limit_gib or args.local_worker):
        parser.error("The public web process requires a positive storage limit and a separate worker.")
    if args.storage_limit_gib is not None and args.storage_limit_gib < 1:
        parser.error("The storage limit must be positive.")
    if not shutil.which("ffprobe"):
        parser.error("Audio validation requires ffprobe.")
    if args.wav_mp3_kbps is not None and not shutil.which("ffmpeg"):
        parser.error("Audio compression requires ffmpeg.")

    if args.worker_token_file:
        try:
            worker_token = args.worker_token_file.expanduser().read_text().strip()
        except (OSError, UnicodeError) as error:
            parser.error(f"Could not read the worker token file: {error}")
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", worker_token):
            parser.error("The worker token must be 32–128 ASCII letters, digits, underscores, or hyphens.")
    else:
        worker_token = secrets.token_urlsafe(32) if args.local_worker else None

    investigation_token = None
    if args.investigation_token_file:
        if args.public_origin and not args.invite_only:
            parser.error("Hosted investigations require --invite-only.")
        try:
            token_path = args.investigation_token_file.expanduser()
            if token_path.stat().st_mode & 0o077:
                parser.error("Make the investigation worker token file private (mode 0600).")
            investigation_token = token_path.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeError):
            parser.error("Could not read the investigation worker token file.")
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", investigation_token) or investigation_token == worker_token:
            parser.error("Use a separate investigation token of 32–128 ASCII letters, digits, underscores, or hyphens.")

    try:
        mysql = MySQL.from_file(args.mysql_config) if args.mysql_config else None
        titles = json.loads(args.session_titles.expanduser().read_text(encoding="utf-8")) if args.session_titles else {}
        if not isinstance(titles, dict) or any(not isinstance(title, str) or not 1 <= len(title) <= 140
                                               or not re.fullmatch("[1-9][0-9]{0,3}", number)
                                               for number, title in titles.items()):
            parser.error("Session titles must map session numbers to titles of up to 140 characters.")
        library = Library(args.data_dir.expanduser() / "library.sqlite3", mysql=mysql, session_titles=titles)
    except (DatabaseError, ImportError, OSError, ValueError):
        parser.exit(1, "Could not open the library. Check the database settings, driver and migrations.\n")

    def interrupt(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    storage_limit = args.storage_limit_gib * 1024**3 if args.storage_limit_gib else None
    with LocalServer(args.port, library, worker_token, args.public_origin, storage_limit,
                     invite_only=args.invite_only, investigation_token=investigation_token,
                     investigation_state=args.investigation_state if investigation_token else None,
                     password_file=args.password_file,
                     wav_mp3_kbps=args.wav_mp3_kbps) as server, TemporaryDirectory(prefix="stenographer-launch-") as scratch:
        server.jobs.recover()
        worker = None
        if args.local_worker:
            token_file = Path(scratch) / "worker.token"
            token_file.write_text(worker_token)
            try:
                worker = subprocess.Popen([
                    str(args.worker_python.expanduser().absolute()), "-m", "stenographer.worker",
                    "--server", server.origin, "--token-file", str(token_file), "--watch",
                ], cwd=ROOT)
            except OSError as error:
                parser.exit(1, f"Could not start the local worker: {error}\n")
        print(f"Stenographer is ready at {server.origin}", flush=True)
        stop_compressor = Event()
        if args.wav_mp3_kbps is not None:
            def compress_queue():
                while not stop_compressor.is_set():
                    try:
                        if server.jobs.compress_next():
                            continue
                    except (OSError, sqlite3.Error, DatabaseError):
                        print("Could not advance the audio compression queue. Retrying.", flush=True)
                    stop_compressor.wait(3)

            Thread(target=compress_queue, name="wav-compression", daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop_compressor.set()
            if worker is not None:
                worker.terminate()
                try:
                    worker.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait()
