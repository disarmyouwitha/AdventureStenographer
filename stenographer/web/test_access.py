"""Exercise role checks through the app's trusted reverse-proxy boundary."""

from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from urllib.parse import urlencode
from uuid import uuid4

from .access import Membership
from .library import Library
from .server import LocalServer
from ..ai.jobs import AIJobs
from ..contracts.session_package import PackageError, normalize_run
from ..contracts.worker import JOB_API
from ..persistence.database import MySQL
from ..persistence.migrate import TRANSFER_TABLES
from ..persistence.test_migrate import clear_test_rows


class AccessTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("htpasswd"), "htpasswd required")
    def test_form_login_preserves_membership_and_worker_auth(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        password_file = root / "test.htpasswd"
        subprocess.run(["htpasswd", "-iBc", "-C", "4", str(password_file), "operator"],
                       input=b"test-signin-password\n", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        library = Library(root / "library.sqlite3")
        membership = Membership(library)
        membership.grant("operator", "admin")
        origin = "https://staging.example.org"
        server = LocalServer(0, library, "worker-test-token", origin, invite_only=True, password_file=password_file)
        self.addCleanup(server.server_close)
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

        def request(method, path, body=None, **extra):
            headers = {"Host": "staging.example.org", "Origin": origin, **extra}
            with closing(HTTPConnection(*server.server_address, timeout=3)) as client:
                client.request(method, path, body, headers)
                with client.getresponse() as response:
                    return response.status, response.getheader("Set-Cookie"), response.read()

        status, _, page = request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b'autocomplete="current-password"', page)
        self.assertEqual(request("GET", "/api/library", **{"X-Stenographer-User": "operator"})[0], 401)
        self.assertEqual(request("GET", "/api/transcript-search?q=bridge")[0], 401)
        form = {"Content-Type": "application/x-www-form-urlencoded"}
        credentials = urlencode({"username": "operator", "password": "test-signin-password"})
        self.assertEqual(request("POST", "/login", credentials, **(form | {"Origin": "https://elsewhere.invalid"}))[0], 403)
        self.assertEqual(request("POST", "/login", credentials + "x", **form)[0], 401)
        status, cookie, _ = request("POST", "/login", credentials, **form)
        self.assertEqual(status, 303)
        for attribute in ("Secure", "HttpOnly", "SameSite=Lax", "Path=/"):
            self.assertIn(attribute, cookie)
        token = {"Cookie": cookie.split(";", 1)[0]}
        self.assertEqual(request("GET", "/api/jobs", **token)[0], 200)
        self.assertEqual(request("GET", "/api/transcript-search?q=bridge", **token)[0], 200)
        membership.revoke("operator")
        self.assertEqual(request("GET", "/api/jobs", **token)[0], 403)
        membership.grant("operator", "admin")
        self.assertEqual(request("POST", "/logout", **token)[0], 200)
        self.assertEqual(request("GET", "/api/jobs", **token)[0], 401)
        self.assertEqual(request("POST", JOB_API + "/claim", b"{}", **{
            "Content-Type": "application/json", "Authorization": "Bearer worker-test-token",
        })[0], 200)

    def test_invitation_protects_transcript_media_and_operator_routes(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        config = os.environ.get("STENOGRAPHER_MYSQL_TEST_CONFIG")
        mysql = MySQL.from_file(config) if config else None
        if mysql:
            if not mysql.settings["database"].endswith("rehearsal"):
                raise ValueError("Access tests need an isolated rehearsal schema.")
            with closing(mysql.connect()) as db:
                if any(db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() for table in TRANSFER_TABLES):
                    raise ValueError("Access tests need an empty rehearsal schema.")
                db.execute("INSERT INTO library_settings VALUES (1, ?)", (str(uuid4()),))
                db.db.commit()
            self.addCleanup(clear_test_rows, mysql)
        library = Library(root / "library.sqlite3", mysql=mysql)
        membership = Membership(library)
        for actor, role in (("member", "member"), ("game-master", "dm"), ("operator", "admin")):
            membership.grant(actor, role)
        with self.assertRaises(PackageError):
            membership.grant("public", "member")
        audio = b"synthetic audio"
        digest = sha256(audio).hexdigest()
        ident, folder = str(uuid4()), str(uuid4())
        manifest, transcript = normalize_run(
            campaign_id=library.campaign_id, session_id=ident,
            run={"run_id": "invite-synthetic", "completed_at": "2026-12-10T00:00:00+00:00", "model": "test",
                 "source": {"sha256": digest, "filename": "Synthetic.wav"}},
            transcript={"language": "en", "segments": [
                {"start": 1, "end": 2, "speaker": "SPEAKER_01", "text": "Synthetic private excerpt", "words": []}
            ]},
        )
        library.save(manifest, transcript, "Synthetic invite-only session")
        audio_dir = root / "audio-jobs" / folder
        audio_dir.mkdir(parents=True)
        (audio_dir / "Synthetic.wav").write_bytes(audio)
        library.register_recording(digest, folder, "Synthetic.wav")

        token = "synthetic-worker-token-for-transcription"
        with LocalServer(0, library, token, public_origin="https://invite.test", world=True, invite_only=True) as server:
            thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
            thread.start()
            audio_url = f"/api/sessions/{ident}/audio"

            def request(method, path, actor=None, body=None, **headers):
                headers.setdefault("Origin", server.origin)
                if actor is not None:
                    headers["X-Stenographer-User"] = actor
                if body is not None:
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body)
                with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                    conn.request(method, path, body, {"Host": server.host, **headers})
                    with conn.getresponse() as response:
                        return response.status, response.read()

            try:
                for actor, status in ((None, 401), ("public", 403), ("unknown", 403), ("MEMBER", 403)):
                    for path in ("/", "/api/library", f"/api/sessions/{ident}", audio_url, "/api/world"):
                        code, body = request("GET", path, actor)
                        self.assertEqual(code, status)
                        self.assertNotIn(b"Synthetic private excerpt", body)
                self.assertEqual(request("GET", audio_url, "member", Range="bytes=0-3"), (206, b"synt"))
                data = json.loads(request("GET", "/api/library", "member")[1])
                self.assertTrue(data["world_enabled"])
                self.assertFalse(data["operator_enabled"])
                self.assertFalse(data["review_enabled"])
                self.assertFalse(data["world_setup_enabled"])
                self.assertFalse(data["dm_notes_enabled"])
                self.assertEqual(request("GET", "/api/jobs", "member")[0], 403)
                self.assertEqual(request("GET", "/api/world/review", "member")[0], 403)
                for path in ("/api/jobs", "/api/jobs/start", "/api/jobs/remove", audio_url, "/api/world/review/decision"):
                    self.assertEqual(request("POST", path, "member", {})[0], 403)
                line = library.transcript(ident)["segments"][0]
                edit = {"session_id": ident, "run_id": manifest["run_id"], "segment_id": line["id"], "revision": 0,
                        "text": "Allowed transcript edit."}
                self.assertEqual(request("POST", "/api/dialogue", "member", edit, Origin="https://foreign.test")[0], 403)
                self.assertEqual(request("POST", "/api/dialogue", "member", edit)[0], 200)
                self.assertEqual(library.segment_history(ident, line["id"])["revisions"][0]["actor"], "member")
                self.assertEqual(request("GET", "/api/world/review", "game-master")[0], 200)
                self.assertEqual(request("GET", "/api/world/setup", "game-master")[0], 404)
                self.assertEqual(request("POST", "/api/world/setup", "operator",
                                         {"operation": "campaign", "title": "Synthetic private campaign"})[0], 200)
                self.assertEqual(request("GET", "/api/jobs", "operator")[0], 200)
                self.assertEqual(request("POST", "/api/world/setup", "operator",
                                         {"operation": "session", "session_id": ident, "sequence": 1})[0], 200)
                marker = "SYNTHETIC_PRIVATE_NOTE_CANARY"
                note = {"session_id": ident, "revision": 0, "body": marker}
                note_url = "/api/dm-notes/" + ident
                self.assertEqual(request("POST", "/api/dm-notes", "member", note)[0], 404)
                self.assertEqual(request("POST", "/api/dm-notes", "game-master", note, Origin="https://foreign.test")[0], 403)
                self.assertEqual(request("POST", "/api/dm-notes", "game-master", note)[0], 200)
                self.assertEqual(request("POST", "/api/dm-notes", "operator", note)[0], 409)
                note.update(revision=1, body=marker + " revised")
                self.assertEqual(request("POST", "/api/dm-notes", "operator", note)[0], 200)
                private = json.loads(request("GET", note_url, "game-master")[1])
                self.assertEqual(private["latest"]["actor"], "operator")
                self.assertEqual(private["history"][0]["body"], marker)
                self.assertEqual(request("GET", note_url, "member")[0], 404)
                for path in ("/api/library", f"/api/sessions/{ident}", "/api/world", "/api/world/timeline",
                             f"/api/world/search?q={marker}"):
                    self.assertNotIn(marker.encode(), request("GET", path, "member")[1])
                ai = AIJobs(library)
                ai.enqueue({"task": "proofread", "session_id": ident})
                editorial = ai.claim({"provider": "fixture", "tasks": ["proofread"]})
                self.assertNotIn(marker, json.dumps(editorial["context"]))
                semantic = ai.semantic.context(ident, [line["id"]])
                self.assertNotIn(marker, json.dumps(semantic))
                self.assertEqual(request("POST", JOB_API + "/claim", body={})[0], 401)
                self.assertEqual(request("POST", JOB_API + "/claim", body={}, Authorization=f"Bearer {token}")[0], 200)
                membership.revoke("member")
                self.assertEqual(request("GET", audio_url, "member")[0], 403)
                membership.grant("member", "member")
                self.assertEqual(request("GET", audio_url, "member")[0], 200)
            finally:
                server.shutdown()
                thread.join()
