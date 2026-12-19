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
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
from time import monotonic, sleep
from urllib.parse import parse_qs, unquote, urlsplit

from .access import Membership, valid_username
from .audio import AUDIO_TYPES, attach_audio, byte_range, recording_path
from .campaign import Campaign
from .character import CharacterProfiles, PROFILE_REQUEST_BYTES
from .jobs import Jobs
from .library import Conflict, Library, Missing, require_id
from .signin import SignIn
from .sanctum import BUILTINS, SanctumAccounts
from .transcript_text import transcript_text
from .workshop import Workshop
from ..archivist.chat import Archivist, SANCTUM_IDENTITIES
from ..archivist.attachments import MAX_UPLOAD_BYTES
from ..investigation.state import Analysis, MAX_FILE_BYTES
from ..persistence.database import DatabaseError, MySQL
from ..contracts.session_package import ARCHIVE_LIMIT, PackageError, without_speakers
from ..contracts.worker import JOB_API, MAX_AUDIO_BYTES


INVESTIGATION_API = "/api/investigation-worker"
SANCTUM_CHARACTERS = "/api/sanctum/characters"

APP = Path(__file__).resolve().parent
ROOT = APP.parent.parent


FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/character.js": ("character.js", "text/javascript; charset=utf-8"),
    "/archivist.js": ("archivist.js", "text/javascript; charset=utf-8"),
    "/campaign-explorer": ("campaign-explorer.html", "text/html; charset=utf-8"),
    "/campaign-explorer.css": ("campaign-explorer.css", "text/css; charset=utf-8"),
    "/campaign-explorer.js": ("campaign-explorer.js", "text/javascript; charset=utf-8"),
}


OPERATOR_POSTS = {
    "/api/jobs", "/api/jobs/start", "/api/jobs/retry", "/api/jobs/save", "/api/jobs/remove", "/api/analysis",
    "/api/campaign/review/apply",
}


class LocalServer(ThreadingHTTPServer):
    def __init__(self, port, library, worker_token=None, public_origin=None, storage_limit=None, *,
                 data_dir, invite_only=False, wav_mp3_kbps=None,
                 investigation_token=None, investigation_state=None, password_file=None,
                 archivist_dir=None, archivist_codex_home=None, archivist_model=None, archivist_player_home=None,
                 archivist_admin_alias=None, archivist_atlas=None):
        if invite_only and not public_origin:
            raise ValueError("Invite-only access requires a trusted authentication proxy.")
        if password_file and not invite_only:
            raise ValueError("Form sign-in requires invite-only HTTPS.")
        if archivist_player_home and not (password_file and archivist_dir and archivist_codex_home):
            raise ValueError("DM Sanctum requires form sign-in and two Codex homes.")
        super().__init__(("127.0.0.1", port), Handler)
        self.library = library
        self.data_dir = Path(data_dir).expanduser()
        self.maps_dir = self.data_dir / "campaign-maps"
        self.workshop = Workshop(self.data_dir / "dm-workshop")
        self.characters = CharacterProfiles(self.data_dir / "character-profiles")
        self.jobs = Jobs(library, self.data_dir / "audio-jobs", wav_mp3_kbps)
        self.membership = Membership(library) if invite_only else None
        self.sanctum = archivist_player_home is not None
        self.accounts = SanctumAccounts(self.data_dir / "sanctum-accounts.json") if self.sanctum else None
        session_file = "sanctum-browser-sessions.json" if self.sanctum else "browser-sessions.json"
        self.signin = SignIn(password_file, self.data_dir / session_file) if password_file else None
        self.worker_token = worker_token
        self.investigation_token = investigation_token
        self.analysis = Analysis(investigation_state) if investigation_state else None
        self.campaign = Campaign(library)
        self.archivist = (Archivist(archivist_dir, archivist_codex_home, library, self.campaign,
                                    self.analysis, archivist_model, player_home=archivist_player_home,
                                    maps_dir=self.maps_dir, admin_alias=archivist_admin_alias,
                                    atlas=archivist_atlas) if archivist_dir else None)
        self.public_origin = public_origin
        self.local_origin = f"http://127.0.0.1:{self.server_port}"
        self.local_host = urlsplit(self.local_origin).netloc
        self.origin = public_origin or self.local_origin
        self.host = urlsplit(self.origin).netloc
        self.storage_limit = storage_limit
        self.upload_lock = Lock()
        self.archivist_upload_lock = Lock()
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
        if not valid_username(actor) or self.server.accounts and self.server.accounts.role(actor) is None:
            if signin and self.command == "GET" and self.path in ("/", "/login"):
                self.send_data(HTTPStatus.OK, (APP / "static/signin.html").read_bytes(), "text/html; charset=utf-8")
            elif signin and self.command == "GET" and self.path == "/campaign-explorer":
                self.send_data(HTTPStatus.SEE_OTHER, b"", "text/plain; charset=utf-8", redirect="/")
            else:
                self.respond(HTTPStatus.UNAUTHORIZED, {"error": "Sign in to Stenographer."})
            return None
        if self.server.membership is None or self.server.accounts and actor not in BUILTINS:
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
        accounts = self.server.accounts
        data = parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True,
                        max_num_fields=4 if accounts else 2)
        user, = data.get("username", [""])
        password, = data.get("password", [""])
        if accounts:
            user = user.casefold()
        invite, = data.get("invite", [None])
        if invite is not None and accounts is not None:
            confirmation, = data.get("confirmation", [None])
            accounts.join(invite, user, password, confirmation)
        else:
            safe_input = valid_username(user) and bool(password)
            if accounts and user not in BUILTINS:
                verified = safe_input and accounts.verify(user, password)
            else:
                verified = (safe_input and len(password.encode("utf-8")) <= 256
                            and not any(ch in password for ch in "\0\r\n")
                            and signin.verify(user, password) and self.server.membership.role(user))
            if not verified:
                self.respond(HTTPStatus.UNAUTHORIZED, {"error": "Check your username and password and try again."})
                return
        cookie = signin.start(user, signin.token(self.headers))
        self.send_data(HTTPStatus.SEE_OTHER, b"", "text/plain; charset=utf-8", cookie=cookie, redirect="/")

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
            if self.server.accounts and self.path == "/join":
                self.send_data(HTTPStatus.OK, (APP / "static/signin.html").read_bytes(), "text/html; charset=utf-8")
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
            if self.path == "/api/archivist" or self.path.startswith("/api/archivist/"):
                if self.operator_required(role):
                    self.archivist_request(actor)
                return
            if self.path == "/api/sanctum/accounts" and self.server.accounts:
                if self.sanctum_admin(actor):
                    self.respond(HTTPStatus.OK, {"accounts": self.server.accounts.users()})
                return
            path = urlsplit(self.path).path
            if path == "/api/sanctum/drafts" or path.startswith("/api/sanctum/drafts/"):
                self.workshop_request(actor, path)
                return
            if path == SANCTUM_CHARACTERS or path.startswith(SANCTUM_CHARACTERS + "/"):
                self.sanctum_characters(actor, path.removeprefix(SANCTUM_CHARACTERS))
                return
            identity = SANCTUM_IDENTITIES.get(actor, actor) if self.server.sanctum else actor
            if self.path == "/api/character":
                self.respond(HTTPStatus.OK, self.server.characters.get(actor))
                return
            if path == "/api/character/portrait":
                self.send_data(HTTPStatus.OK, self.server.characters.portrait(actor), "image/jpeg")
                return
            if self.path == "/api/identity":
                self.respond(HTTPStatus.OK, {"identity": identity})
                return
            if self.path == "/api/library":
                self.respond(HTTPStatus.OK, {
                    "campaign_id": self.server.library.campaign_id,
                    "identity": identity,
                    "dm_sanctum": self.server.accounts is not None and self.server.accounts.owner(actor) == "admin",
                    "sanctum_admin": self.server.sanctum and actor == "admin",
                    "sign_out_enabled": self.server.signin is not None,
                    "operator_enabled": role in {"admin", "dm"},
                    "analysis_enabled": self.server.analysis is not None,
                    "archivist_enabled": self.server.archivist is not None and role in {"admin", "dm"},
                    "wav_mp3_kbps": self.server.jobs.wav_mp3_kbps,
                    "sessions": self.server.library.sessions(),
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
            if self.path == "/api/jobs":
                if not self.operator_required(role):
                    return
                self.respond(HTTPStatus.OK, self.queue())
                return
            if self.path == "/api/campaign/reviews":
                if self.operator_required(role):
                    self.respond(HTTPStatus.OK, {"reviews": self.server.campaign.pending()})
                return
            if self.path == "/api/campaign/maps":
                atlas = self.server.maps_dir / "atlas.json"
                if not atlas.is_file():
                    self.respond(HTTPStatus.OK, {"maps": []})
                else:
                    self.send_data(HTTPStatus.OK, atlas.read_bytes(), "application/json; charset=utf-8")
                return
            if self.path.startswith("/api/campaign/maps/"):
                image = self.path.removeprefix("/api/campaign/maps/")
                if not re.fullmatch(r"[a-z0-9-]{1,80}\.jpg", image):
                    raise Missing("Map image not found.")
                path = self.server.maps_dir / image
                if not path.is_file() or path.is_symlink():
                    raise Missing("Map image not found.")
                self.send_data(HTTPStatus.OK, path.read_bytes(), "image/jpeg")
                return
            if urlsplit(self.path).path == "/api/campaign/world":
                filters = parse_qs(urlsplit(self.path).query)
                preview = filters.get("preview", [""])[0]
                if preview:
                    if self.operator_required(role):
                        self.respond(HTTPStatus.OK, self.server.campaign.preview(require_id(preview)))
                    return
                through = filters.get("through", [""])[0]
                if through and not re.fullmatch(r"[1-9][0-9]{0,3}", through):
                    raise PackageError("Choose a numbered session.")
                self.respond(HTTPStatus.OK, self.server.campaign.world(int(through) if through else None))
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
                        files = analysis.files(session)
                        result = {"status": state, "files": files}
                        if state == "retrying" and (failure := analysis.failure(session)):
                            result["failure"] = failure
                        self.respond(HTTPStatus.OK, result)
                        return
                    if route[2] == "review":
                        if self.operator_required(role):
                            self.respond(HTTPStatus.OK, self.server.campaign.review(session["id"], session["run_id"]))
                        return
                    data = analysis.output(session, route[2])
                    if data is None:
                        raise Missing("This analysis file is unavailable.")
                    kind = "application/json" if route[2].endswith(".json") else "text/plain"
                    self.send_data(HTTPStatus.OK, data, kind + "; charset=utf-8", filename=route[2])
                    return
                if len(route) == 1:
                    session = self.server.library.transcript(route[0])
                    if session is not None:
                        session["audio_available"] = self.audio_path(route[0]) is not None
                        self.respond(HTTPStatus.OK, session)
                        return
            self.respond(HTTPStatus.NOT_FOUND, {"error": "This page or session was not found."})
        except Conflict as error:
            self.respond(HTTPStatus.CONFLICT, {"error": str(error)})
        except Missing as error:
            self.respond(HTTPStatus.NOT_FOUND, {"error": str(error)})
        except PackageError as error:
            self.respond(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except (DatabaseError, OSError):
            self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not read the local library."})

    def workshop_request(self, actor, path):
        accounts = self.server.accounts
        if accounts is None or accounts.role(actor) != "dm":
            self.respond(HTTPStatus.FORBIDDEN, {"error": "Only DMs can access the workshop."})
            return
        workshop = self.server.workshop
        if self.command == "GET":
            if path == "/api/sanctum/drafts":
                self.respond(HTTPStatus.OK, {"drafts": workshop.list()})
            elif path.endswith("/image"):
                content, mime = workshop.image(path.removeprefix("/api/sanctum/drafts/").removesuffix("/image"))
                self.send_data(HTTPStatus.OK, content, mime)
            else:
                raise Missing("Draft not found.")
        elif path in ("/api/sanctum/drafts/create", "/api/sanctum/drafts/update"):
            data = self.read_object(96 * 1024)
            editing = path.endswith("/update")
            self.respond(HTTPStatus.OK if editing else HTTPStatus.CREATED, workshop.write(data, editing=editing))
        elif path == "/api/sanctum/drafts/delete":
            workshop.delete(self.read_object())
            self.respond(HTTPStatus.OK, {"deleted": True})
        elif path == "/api/sanctum/drafts/roll":
            data = self.read_object()
            self.respond(HTTPStatus.OK, workshop.roll(data.get("id")))
        else:
            data = self.read_object()
            chat, draft, image = self.server.archivist.workshop_draft("admin", data.get("chat"),
                                                                      data.get("turn"), account=actor)
            self.respond(HTTPStatus.OK, workshop.save(chat, data["turn"], draft, image))

    def sanctum_characters(self, actor, suffix):
        accounts = self.server.accounts
        if accounts is None or accounts.role(actor) != "dm":
            self.respond(HTTPStatus.FORBIDDEN, {"error": "Only DMs can view player character sheets."})
            return
        characters = self.server.characters
        if not suffix:
            players = [row["username"] for row in accounts.users() if row["role"] == "player"]
            if self.server.membership.role("player"):
                players.append("player")
            result = []
            for username in sorted(players):
                fields = characters.get(username)["fields"]
                result.append({"username": username, "player_name": fields.get("player_name", ""),
                               "character_name": fields.get("character_name", "")})
            self.respond(HTTPStatus.OK, {"players": result})
            return
        account_path, _, resource = suffix[1:].partition("/")
        username = unquote(account_path[1:]) if account_path.startswith("@") else ""
        if (not valid_username(username) or accounts.role(username) not in {"player", "dm"}
                or username in BUILTINS and not self.server.membership.role(username)):
            raise Missing("This account was not found.")
        if not resource:
            self.respond(HTTPStatus.OK, characters.get(username))
        elif resource == "portrait":
            self.send_data(HTTPStatus.OK, characters.portrait(username), "image/jpeg")
        else:
            raise Missing("This character resource was not found.")

    def sanctum_admin(self, actor):
        if actor == "admin":
            return True
        self.respond(HTTPStatus.FORBIDDEN, {"error": "Only Admin can manage invitations."})
        return False

    def sanctum_request(self, actor):
        if not self.sanctum_admin(actor):
            return
        self.read_object(4096)
        invite = self.server.accounts.invite()
        self.respond(HTTPStatus.CREATED, {"path": f"/join#invite={invite}"})

    def archivist_request(self, actor):
        archivist = self.server.archivist
        if archivist is None:
            raise Missing("The Archivist is offline.")
        account = actor
        if self.server.accounts:
            actor = self.server.accounts.owner(account)
            if actor is None:
                raise Missing("This conversation was not found.")
        if self.command == "POST":
            if self.path == "/api/archivist/attachments":
                if not self.server.archivist_upload_lock.acquire(blocking=False):
                    raise Conflict("Another attachment is uploading. Try again in a moment.")
                try:
                    filename = unquote(self.headers.get("X-Archivist-Filename", ""))
                    ident = self.headers.get("X-Archivist-Chat")
                    payload = self.read_body(MAX_UPLOAD_BYTES)
                    self.respond(HTTPStatus.CREATED, archivist.upload(actor, ident, filename, payload, account=account))
                finally:
                    self.server.archivist_upload_lock.release()
                return
            data = self.read_object(64_000)
            if self.path == "/api/archivist":
                self.respond(HTTPStatus.ACCEPTED, archivist.send(actor, data, account=account))
            elif self.path == "/api/archivist/stop":
                self.respond(HTTPStatus.OK, archivist.stop(actor, data.get("id"), account=account))
            elif self.path == "/api/archivist/delete":
                self.respond(HTTPStatus.OK, archivist.delete(actor, data.get("id"), account=account))
            else:
                raise Missing("Unknown Archivist action.")
            return
        if self.path == "/api/archivist":
            self.respond(HTTPStatus.OK, {"conversations": archivist.list(actor, account=account)})
            return
        if self.path == "/api/archivist/export":
            data = json.dumps(archivist.export(actor, account=account), ensure_ascii=False, indent=2).encode() + b"\n"
            self.send_data(HTTPStatus.OK, data, "application/json; charset=utf-8", filename="archivist-conversations.json")
            return
        parts = self.path.removeprefix("/api/archivist/").split("/")
        if len(parts) == 1:
            self.send_data(HTTPStatus.OK, archivist.get(actor, parts[0], account=account).encode(), "application/json; charset=utf-8")
        elif len(parts) == 2 and parts[1] == "events":
            self.archivist_stream(archivist, actor, parts[0], account=account)
        elif len(parts) == 3 and parts[1] == "attachments":
            content, name = archivist.attachment(actor, parts[0], parts[2], account=account)
            self.send_data(HTTPStatus.OK, content, "application/octet-stream", filename=name)
        elif len(parts) == 3 and parts[1] == "images":
            content, mime = archivist.image(actor, parts[0], parts[2], account=account)
            self.send_data(HTTPStatus.OK, content, mime)
        else:
            raise Missing("Unknown Archivist resource.")

    def archivist_stream(self, archivist, actor, ident, *, account):
        snapshot = archivist.get(actor, ident, account=account)
        signin = self.server.signin
        token = signin.token(self.headers) if signin else None
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        previous = None
        deadline = monotonic() + 25
        heartbeat = monotonic() + 8
        try:
            while monotonic() < deadline:
                if signin and signin.identity(token) != account:
                    return
                if self.server.accounts and self.server.accounts.owner(account) != actor:
                    return
                if snapshot != previous:
                    self.wfile.write(f"data: {snapshot}\n\n".encode())
                    self.wfile.flush()
                    messages = json.loads(snapshot)["messages"]
                    if not messages or messages[-1]["status"] not in {"running", "stopping"}:
                        return
                    previous = snapshot
                elif monotonic() >= heartbeat:
                    self.wfile.write(b": waiting\n\n")
                    self.wfile.flush()
                    heartbeat = monotonic() + 8
                sleep(.4)
                snapshot = archivist.get(actor, ident, account=account)
        except (OSError, Missing):
            pass

    def queue(self):
        analysis = self.server.analysis
        library = self.server.library
        sessions = {(s["id"], s["run_id"]): s for s in library.sessions()}
        states = self.server.campaign.review_states() if analysis else {}
        first_unreviewed = min((session for key, session in sessions.items()
                                if session["session_number"] and states.get(key) != "approved"),
                               key=lambda session: session["session_number"], default=None)

        def summary(key, session, automatic):
            phase = analysis.summary(session, automatic=automatic)
            if states.get(key) == "review":
                return {"analysis": "review"}
            if phase in {"analyzing", "validating"}:
                return {"analysis": phase, "analysis_progress": analysis.progress(session)}
            if phase == "completed" and not states.get(key) and (analysis.directory(session) / "review-result").is_dir():
                phase = "staging"
            number = session["session_number"]
            if phase in {"queued", "retrying", "staging"} and number and first_unreviewed and first_unreviewed["session_number"] < number:
                blocker = first_unreviewed
                return {"analysis": "blocked", "analysis_blocker": {
                    "id": blocker["id"], "session_number": blocker["session_number"],
                    "review_ready": states.get((blocker["id"], blocker["run_id"])) == "review",
                }}
            result = {"analysis": phase}
            if phase == "retrying" and (failure := analysis.failure(session)):
                result["analysis_failure"] = failure
            return result

        jobs, other = [], []
        completed, attached = set(), set()
        for job in self.server.jobs.list():
            key = job["session_id"], job["run_id"]
            if job["status"] in {"completed", "dismissed"}:
                completed.add(key)
            if job["status"] == "dismissed":
                continue
            session = sessions.get(key)
            pending = job.pop("pending_title")
            override = session["title_override"] if session else pending
            job.update(library.session_metadata(Path(job["filename"]).stem, override))
            if analysis and session and job["status"] == "completed" and key not in attached:
                job.update(summary(key, session, True))
                attached.add(key)
            jobs.append(job)
        if analysis:
            for key, session in sessions.items():
                if key in attached or states.get(key) == "approved":
                    continue
                automatic = key in completed and bool(session["session_number"])
                if key in completed and not automatic:
                    continue
                tracked = analysis.tracked(session)
                if not (key in states or tracked or (automatic and analysis.automatic_candidate(session))):
                    continue
                other.append(session | summary(key, session, automatic))
            other.sort(key=lambda session: (session["session_number"] or float("inf"), session["id"]))
        return {"jobs": jobs, "analyses": other, "analysis_paused": bool(analysis and analysis.paused)}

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

    def post_investigation_worker(self):
        if self.headers.get_all("Host") != [self.server.local_host] or not self.server.investigation_token:
            raise Missing("Unknown route.")
        if not self.trusted_bearer(self.server.investigation_token, "An investigation worker token is required."):
            return
        staging = self.path == INVESTIGATION_API + "/stage"
        data = self.read_object(MAX_FILE_BYTES if staging else 4096)
        library = self.server.library
        if self.path == INVESTIGATION_API + "/sessions":
            sessions = {(s["id"], s["run_id"]): s for s in self.server.jobs.completed_sessions()}
            if self.server.analysis:
                for s in library.sessions():
                    if self.server.analysis.tracked(s):
                        sessions.setdefault((s["id"], s["run_id"]), s)
            by_id = {row["id"]: row["session_number"] for row in library.sessions()}
            numbered = [s | {"session_number": by_id[s["id"]]} for s in sessions.values() if by_id.get(s["id"])]
            self.respond(HTTPStatus.OK, {"sessions": sorted(numbered, key=lambda s: (s["session_number"], s["id"]))})
        elif self.path == INVESTIGATION_API + "/source":
            session_id, run_id = require_id(data.get("id")), require_id(data.get("run_id"))
            session = library.transcript(session_id, include_source=True)
            if session is None or session["run_id"] != run_id:
                raise Missing("This transcription is no longer available.")
            bundle = {
                "session": {key: session[key] for key in ("id", "run_id", "title", "imported_at", "snapshot_version")},
                "canonical": without_speakers(session["canonical"]),
                "manifest": {key: value for key, value in session["manifest"].items() if key != "files"},
                "readable": transcript_text(session).decode("utf-8"),
            }
            if data.get("with_memory") is True:
                bundle["memory"] = self.server.campaign.source_memory(session)
            self.respond(HTTPStatus.OK, bundle)
        elif staging:
            session_id, run_id = require_id(data.get("id")), require_id(data.get("run_id"))
            self.respond(HTTPStatus.OK, self.server.campaign.stage(session_id, run_id, data.get("proposal")))
        else:
            raise Missing("Unknown route.")

    def do_POST(self):
        if self.path.startswith(INVESTIGATION_API + "/"):
            try:
                self.post_investigation_worker()
            except Missing as error:
                self.respond(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except Conflict as error:
                self.respond(HTTPStatus.CONFLICT, {"error": str(error)})
            except (PackageError, ValueError):
                self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid investigation request."})
            except (OSError, DatabaseError):
                self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not load investigation source."})
            return
        if not self.trusted_host():
            return
        try:
            if self.path.startswith(JOB_API + "/"):
                self.post_worker()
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
            if self.path == "/api/archivist" or self.path.startswith("/api/archivist/"):
                if self.operator_required(role):
                    self.archivist_request(actor)
                return
            if self.path in ("/api/sanctum/drafts", "/api/sanctum/drafts/roll", "/api/sanctum/drafts/create",
                             "/api/sanctum/drafts/update", "/api/sanctum/drafts/delete"):
                self.workshop_request(actor, self.path)
                return
            if self.path == "/api/character":
                self.respond(HTTPStatus.OK, self.server.characters.save(actor, self.read_object(PROFILE_REQUEST_BYTES)))
                return
            if self.server.accounts and self.path == "/api/sanctum/invite":
                self.sanctum_request(actor)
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
            if self.path == "/api/campaign/review/apply":
                request = self.read_object(MAX_FILE_BYTES)
                session_id, run_id = require_id(request.get("id")), require_id(request.get("run_id"))
                self.respond(HTTPStatus.OK, self.server.campaign.apply(session_id, run_id,
                                                                       request.get("operations"), actor))
                return
            actions = {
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
        except (socket.timeout, DatabaseError, OSError):
            self.respond(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not complete the request."})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--data-dir", type=Path, required=True, help="Directory for recordings and run artifacts.")
    parser.add_argument("--invite-only", action="store_true", help="Require membership behind a trusted HTTPS authentication proxy.")
    parser.add_argument("--password-file", type=Path, help="Use an htpasswd file for the HTTPS sign-in page.")
    parser.add_argument("--mysql-config", type=Path, required=True, help="Private settings file for an initialized MySQL library.")
    parser.add_argument("--session-titles", type=Path, help="Read a JSON object of numbered session titles.")
    parser.add_argument("--investigation-token-file", type=Path, help="Allow a private loopback investigation worker.")
    parser.add_argument("--investigation-state", type=Path, default=Path("/var/lib/stenographer-investigation"))
    parser.add_argument("--worker-token-file", type=Path, help="Enable the worker API with a private token file.")
    parser.add_argument("--public-origin", help="HTTPS origin served by a trusted authentication proxy.")
    parser.add_argument("--storage-limit-gib", type=int, help="Limit total recording and artifact storage.")
    parser.add_argument("--audio-mp3-kbps", "--wav-mp3-kbps", dest="wav_mp3_kbps", choices=(48, 80, 96, 128),
                        type=int, help="Transcode uploaded WAV and MP3 recordings to MP3. The 48 kbps setting uses mono.")
    parser.add_argument("--local-worker", action="store_true")
    parser.add_argument("--worker-python", type=Path, default=ROOT / ".venv/bin/python")
    parser.add_argument("--archivist-dir", type=Path, default=os.environ.get("STENOGRAPHER_ARCHIVIST_DIR"),
                        help="Enable private Archivist conversation storage.")
    parser.add_argument("--archivist-codex-home", type=Path, default=os.environ.get("STENOGRAPHER_ARCHIVIST_CODEX_HOME"),
                        help="Dedicated Codex home with a ChatGPT login.")
    parser.add_argument("--archivist-player-home", type=Path, default=os.environ.get("STENOGRAPHER_ARCHIVIST_PLAYER_HOME"),
                        help="Enable DM Sanctum with a separate signed-in Codex home for Player.")
    parser.add_argument("--archivist-model", default=os.environ.get("STENOGRAPHER_ARCHIVIST_MODEL"),
                        help="Override the model used by the Archivist.")
    parser.add_argument("--archivist-admin-alias", default=os.environ.get("STENOGRAPHER_ARCHIVIST_ADMIN_ALIAS"),
                        help="Give one invited DM account the built-in Admin's Archivist history.")
    parser.add_argument("--archivist-atlas-source", type=Path, default=os.environ.get("STENOGRAPHER_ARCHIVIST_ATLAS_SOURCE"),
                        help="Editable Atlas source directory for the DM's Archivist.")
    parser.add_argument("--archivist-atlas-socket", type=Path, default=os.environ.get("STENOGRAPHER_ARCHIVIST_ATLAS_SOCKET"),
                        help="Local socket for the Atlas publishing service.")
    args = parser.parse_args()
    atlas = None
    if args.archivist_atlas_source or args.archivist_atlas_socket:
        if not (args.archivist_atlas_source and args.archivist_atlas_socket and args.archivist_player_home):
            parser.error("Atlas editing requires DM Sanctum, an Atlas source directory, and a publisher socket.")
        atlas = args.archivist_atlas_source, args.archivist_atlas_socket
    if args.archivist_admin_alias and not (args.archivist_player_home and valid_username(args.archivist_admin_alias)):
        parser.error("The Archivist Admin alias requires DM Sanctum and a valid username.")
    if args.archivist_player_home and not (args.archivist_dir and args.archivist_codex_home and args.password_file):
        parser.error("DM Sanctum requires form sign-in and both Codex homes.")
    if bool(args.archivist_dir) != bool(args.archivist_codex_home):
        parser.error("Set both Archivist directories to enable research.")
    if args.archivist_dir:
        if args.public_origin and not args.invite_only:
            parser.error("Hosted Archivist requires invite-only access.")
        if args.archivist_dir.expanduser().resolve() == args.archivist_codex_home.expanduser().resolve():
            parser.error("Use separate Archivist storage and Codex home directories.")
        try:
            import openai_codex  # noqa: F401
        except ImportError:
            parser.error("Install the Archivist's openai-codex dependency.")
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
        mysql = MySQL.from_file(args.mysql_config)
        titles = json.loads(args.session_titles.expanduser().read_text(encoding="utf-8")) if args.session_titles else {}
        if not isinstance(titles, dict) or any(not isinstance(title, str) or not 1 <= len(title) <= 140
                                               or not re.fullmatch("[1-9][0-9]{0,3}", number)
                                               for number, title in titles.items()):
            parser.error("Session titles must map session numbers to titles of up to 140 characters.")
        library = Library(mysql, session_titles=titles)
    except (DatabaseError, ImportError, OSError, ValueError):
        parser.exit(1, "Could not open the library. Check the database settings, driver and migrations.\n")

    def interrupt(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    storage_limit = args.storage_limit_gib * 1024**3 if args.storage_limit_gib else None
    with LocalServer(args.port, library, worker_token, args.public_origin, storage_limit,
                     data_dir=args.data_dir, invite_only=args.invite_only, investigation_token=investigation_token,
                     investigation_state=args.investigation_state if investigation_token else None,
                     password_file=args.password_file,
                     wav_mp3_kbps=args.wav_mp3_kbps, archivist_dir=args.archivist_dir,
                     archivist_codex_home=args.archivist_codex_home,
                     archivist_model=args.archivist_model, archivist_player_home=args.archivist_player_home,
                     archivist_admin_alias=args.archivist_admin_alias, archivist_atlas=atlas) as server, TemporaryDirectory(prefix="stenographer-launch-") as scratch:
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
                    except (OSError, DatabaseError):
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
