"""Exercise identity switching and Archivist ownership at the HTTP boundary."""

from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Thread
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

from ..web.server import LocalServer
from ..web.sanctum import main as set_sanctum_role
from .chat import Archivist


@unittest.skipUnless(shutil.which("htpasswd"), "htpasswd required")
class SanctumTests(unittest.TestCase):
    def test_owner_bound_endpoints_and_restart(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            passwords = root / "login.htpasswd"
            for user, flags in (("admin", "-iBc"), ("player", "-iB")):
                subprocess.run(["htpasswd", flags, "-C", "4", passwords, user],
                               input=b"fixture-password\n", capture_output=True, check=True)
            account = SimpleNamespace(role=lambda user: "admin" if user in {"admin", "player"} else None)
            library = SimpleNamespace(campaign_id="fixture", sessions=lambda **_: [])
            world = {"version": "original", "entities": [], "statements": [], "history": [], "provenance": {}}
            homes = {"admin": root / "codex-admin", "player": root / "codex-player"}
            for home in homes.values():
                home.mkdir()
            atlas = root / "atlas", root / "publisher.sock"
            atlas[0].mkdir()

            @contextmanager
            def serve(admin_alias=None, atlas_enabled=False):
                with LocalServer(0, library, public_origin="https://invite.test", data_dir=root, invite_only=True,
                                 password_file=passwords, archivist_dir=root / "chats",
                                 archivist_codex_home=homes["admin"], archivist_player_home=homes["player"],
                                 archivist_admin_alias=admin_alias, archivist_atlas=atlas if atlas_enabled else None) as server:
                    server.membership = account
                    server.jobs.list = lambda: []
                    server.campaign.world = lambda through=None: world
                    thread = Thread(target=server.serve_forever, daemon=True, kwargs={"poll_interval": .01})
                    thread.start()
                    try:
                        yield server
                    finally:
                        server.shutdown()
                        thread.join()

            def request(server, method, path, cookie=None, body=None, extra=None):
                headers = {"Host": server.host, "Origin": server.origin, **(extra or {})}
                if cookie:
                    headers["Cookie"] = cookie
                if isinstance(body, dict):
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body)
                elif isinstance(body, bytes):
                    headers["Content-Type"] = "application/octet-stream"
                elif body is not None:
                    headers["Content-Type"] = "application/x-www-form-urlencoded"
                with closing(HTTPConnection(*server.server_address, timeout=3)) as connection:
                    connection.request(method, path, body, headers)
                    with connection.getresponse() as response:
                        return response.status, response.getheader("Set-Cookie"), response.read()

            def login(server, user, prior=None):
                form = urlencode({"username": user, "password": "fixture-password"})
                status, cookie, _ = request(server, "POST", "/login", prior, form)
                self.assertEqual(status, 303)
                return cookie.split(";", 1)[0]

            research_calls = []
            atlas_calls = []

            async def fake_research(workbench, corpus, home, thread_id, prompt, _stop, save, emit, *, model, denied,
                                    uploads=None, world_lite=False, dm_workshop=False, atlas=None):
                self.assertTrue((corpus / "campaign.json").is_file())
                self.assertTrue(world_lite)
                self.assertTrue((corpus / "world-lite/index.md").is_file())
                if uploads is not None:
                    self.assertNotEqual(uploads.parent, workbench)
                    self.assertEqual(list(uploads.glob("*.txt"))[0].read_bytes(), b"private upload")
                research_calls.append((home, thread_id, denied))
                atlas_calls.append(atlas)
                (workbench / "note.txt").write_text(prompt)
                if thread_id is None:
                    save("thread-" + home.name)
                text = "Answer"
                if prompt == "Workshop a fictional scout":
                    self.assertTrue(dm_workshop)
                    text += '\n```sanctum-draft\n{"kind":"character","name":"Scout","description":"Future character"}\n```'
                emit("item/agentMessage/delta", {"delta": text})
                emit("item/completed", {"item": {"type": "commandExecution", "command": "private detail"}})
                return "completed"

            original_save = Archivist._save
            finished = Event()

            def save(path, data):
                original_save(path, data)
                if data["messages"] and data["messages"][-1]["status"] == "completed":
                    finished.set()

            def ask(server, cookie, prompt, existing=None):
                finished.clear()
                status, _, response = request(server, "POST", "/api/archivist", cookie,
                                              {"message": prompt, "id": existing})
                self.assertEqual(status, 202)
                self.assertTrue(finished.wait(3))
                return json.loads(response)["id"]

            with (patch.object(Archivist, "_save", staticmethod(save)),
                  patch("stenographer.archivist.chat.research", fake_research)):
                with serve() as server:
                    admin, player = login(server, "Admin"), login(server, "Player")
                    self.assertNotIn(admin.split("=", 1)[1], (root / "sanctum-browser-sessions.json").read_text())
                    ids = {}
                    for cookie, user in ((admin, "Admin"), (player, "Player")):
                        for route in ("/", "/campaign-explorer", "/api/campaign/world", "/api/jobs"):
                            self.assertEqual(request(server, "GET", route, cookie)[0], 200)
                        library_info = json.loads(request(server, "GET", "/api/library", cookie)[2])
                        self.assertEqual(library_info["identity"], user)
                        self.assertEqual(library_info["dm_sanctum"], user == "Admin")
                        self.assertTrue(library_info["operator_enabled"] and library_info["archivist_enabled"])
                        ids[user] = ask(server, cookie, f"Private {user} conversation")
                    for cookie, owner, other in ((admin, "Admin", "Player"), (player, "Player", "Admin")):
                        path = "/api/archivist/" + ids[other]
                        for route in (path, path + "/events"):
                            self.assertEqual(request(server, "GET", route, cookie)[0], 404)
                        for route in ("/api/archivist", "/api/archivist/stop", "/api/archivist/delete"):
                            self.assertEqual(request(server, "POST", route, cookie,
                                                     {"id": ids[other], "message": "Resume"})[0], 404)
                        listing = json.loads(request(server, "GET", "/api/archivist", cookie)[2])
                        self.assertEqual([row["id"] for row in listing["conversations"]], [ids[owner]])
                        exported = request(server, "GET", "/api/archivist/export", cookie)[2]
                        self.assertIn(f"Private {owner}".encode(), exported)
                        for private in (f"Private {other}".encode(), b"thread_id", b"private detail"):
                            self.assertNotIn(private, exported)
                    self.assertEqual(research_calls[0], (homes["admin"], None,
                                                         (server.archivist._owner("player"), homes["player"])))
                    self.assertEqual(research_calls[1], (homes["player"], None,
                                                         (server.archivist._owner("admin"), homes["admin"])))
                    self.assertNotIn(b"Private Admin", (root / "chats/corpus/current/campaign.json").read_bytes())
                    upload_route = "/api/archivist/attachments"
                    file_header = {"X-Archivist-Filename": "private-notes.txt"}
                    status, _, data = request(server, "POST", upload_route, admin, b"private upload", file_header)
                    self.assertEqual(status, 201)
                    draft = json.loads(data)["id"]
                    row = json.loads(request(server, "GET", "/api/archivist/" + draft, admin)[2])
                    file_id = row["attachments"][0]["id"]
                    download = f"/api/archivist/{draft}/attachments/{file_id}"
                    self.assertEqual(request(server, "GET", download, admin)[2], b"private upload")
                    self.assertEqual(request(server, "GET", download, player)[0], 404)
                    self.assertEqual(request(server, "POST", upload_route, player, b"elsewhere",
                                             file_header | {"X-Archivist-Chat": draft})[0], 404)
                    self.assertEqual(request(server, "POST", upload_route, admin, b"not an image",
                                             {"X-Archivist-Filename": "false.jpg"})[0], 400)
                    self.assertNotIn(b"private-notes.txt", request(server, "GET", "/api/archivist/export", admin)[2])


                    self.assertEqual(request(server, "POST", "/api/sanctum/invite", player,
                                             {"role": "dm"})[0], 403)
                    self.assertEqual(request(server, "GET", "/join")[0], 200)
                    signed_in = {}
                    invited_chats = {}
                    for handle in ("bard", "keeper"):
                        status, _, reply = request(server, "POST", "/api/sanctum/invite", admin, {"role": "dm"})
                        self.assertEqual(status, 201)
                        invite = json.loads(reply)["path"].split("=", 1)[1]
                        form = {"invite": invite, "username": handle, "password": "cat"}
                        self.assertEqual(request(server, "POST", "/login", body=urlencode(form))[0], 400)
                        self.assertEqual(request(server, "POST", "/login",
                                                 body=urlencode(form | {"confirmation": "dog"}))[0], 400)
                        form = urlencode(form | {"confirmation": "cat"})
                        status, cookie, _ = request(server, "POST", "/login", body=form)
                        self.assertEqual(status, 303)
                        signed_in[handle] = cookie.split(";", 1)[0]
                        self.assertEqual(request(server, "POST", "/login", body=form)[0], 404)
                        self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Player"],
                                                 signed_in[handle])[0], 404)
                        self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Admin"],
                                                 signed_in[handle])[0], 404)
                        listing = request(server, "GET", "/api/archivist", signed_in[handle])[2]
                        self.assertEqual(json.loads(listing)["conversations"], [])
                        invited_chats[handle] = ask(server, signed_in[handle], f"Private {handle}")
                        self.assertEqual(research_calls[-1][0], homes["player"])
                    for handle, other in (("bard", "keeper"), ("keeper", "bard")):
                        cookie = signed_in[handle]
                        listing = json.loads(request(server, "GET", "/api/archivist", cookie)[2])
                        self.assertEqual([row["id"] for row in listing["conversations"]], [invited_chats[handle]])
                        exported = request(server, "GET", "/api/archivist/export", cookie)[2]
                        self.assertIn(f"Private {handle}".encode(), exported)
                        self.assertNotIn(f"Private {other}".encode(), exported)
                        other_id = invited_chats[other]
                        path = "/api/archivist/" + other_id
                        for suffix in ("", "/events", "/attachments/fixture", "/images/fixture"):
                            self.assertEqual(request(server, "GET", path + suffix, cookie)[0], 404)
                        for route in ("/api/archivist", "/api/archivist/stop", "/api/archivist/delete"):
                            self.assertEqual(request(server, "POST", route, cookie,
                                                     {"id": other_id, "message": "Resume"})[0], 404)
                    self.assertEqual(request(server, "GET", "/api/sanctum/accounts", signed_in["keeper"])[0], 403)
                    credentials = urlencode({"username": "bard", "password": "cat"})
                    self.assertEqual(request(server, "POST", "/login", body=credentials)[0], 303)
                    account_state = json.loads((root / "sanctum-accounts.json").read_text())
                    self.assertEqual({entry["role"] for entry in account_state["accounts"].values()}, {"player"})
                    self.assertNotIn("cat", account_state["accounts"]["bard"].values())
                    self.assertEqual(request(server, "POST", "/api/sanctum/role", admin,
                                             {"username": "keeper", "role": "dm"})[0], 404)

                with (patch("sys.argv", ["sanctum", "--data-dir", str(root), "Keeper", "dm"]),
                      patch("builtins.print")):
                    set_sanctum_role()

                with serve() as server:
                    self.assertEqual(request(server, "GET", download, admin)[2], b"private upload")
                    ask(server, admin, "Read the attached notes", draft)
                    upload_dir = server.archivist._uploads(server.archivist._path("admin", draft))
                    self.assertTrue(upload_dir.is_dir())
                    self.assertEqual(request(server, "POST", "/api/archivist/delete", admin, {"id": draft})[0], 200)
                    self.assertFalse(upload_dir.exists())
                    self.assertEqual(request(server, "GET", download, admin)[0], 404)
                    ask(server, signed_in["bard"], "Resume bard's question", invited_chats["bard"])
                    self.assertEqual(research_calls[-1][1], "thread-codex-player")
                    self.assertEqual(request(server, "GET", "/api/identity", signed_in["keeper"])[0], 401)
                    keeper = urlencode({"username": "keeper", "password": "cat"})
                    status, cookie, _ = request(server, "POST", "/login", body=keeper)
                    self.assertEqual(status, 303)
                    dm = cookie.split(";", 1)[0]
                    self.assertTrue(json.loads(request(server, "GET", "/api/library", dm)[2])["dm_sanctum"])
                    self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Admin"], dm)[0], 404)
                    self.assertEqual(request(server, "GET", "/api/archivist/" + invited_chats["keeper"], dm)[0], 404)
                    dm_chat = ask(server, dm, "Private invited DM")
                    self.assertEqual(research_calls[-1][0], homes["admin"])
                    self.assertEqual(request(server, "GET", "/api/archivist/" + dm_chat, admin)[0], 404)
                    self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Admin"], admin)[0], 200)
                    self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Admin"], player)[0], 404)
                    ask(server, player, "Resumed Player question", ids["Player"])
                    self.assertEqual(research_calls[-1][1], "thread-codex-player")
                    switched = login(server, "Player", admin)
                    self.assertEqual(request(server, "GET", "/api/identity", admin)[0], 401)
                    self.assertEqual(request(server, "GET", "/api/archivist/" + ids["Admin"], switched)[0], 404)
                    bench = server.archivist._path("player", ids["Player"]).with_suffix(".workbench")
                    self.assertTrue(bench.exists())
                    self.assertEqual(request(server, "POST", "/api/archivist/delete", switched,
                                             {"id": ids["Player"]})[0], 200)
                    self.assertFalse(bench.exists())
                    self.assertEqual(request(server, "POST", "/logout", switched)[0], 200)
                    self.assertEqual(request(server, "GET", "/api/identity", switched)[0], 401)
                    self.assertEqual(json.loads(request(server, "GET", "/api/campaign/world", player)[2]), world)

                with serve(admin_alias="Keeper", atlas_enabled=True) as server:
                    admin = login(server, "Admin")
                    status, cookie, _ = request(server, "POST", "/login", body=keeper)
                    self.assertEqual(status, 303)
                    dm = cookie.split(";", 1)[0]
                    admin_path = "/api/archivist/" + ids["Admin"]
                    before = request(server, "GET", admin_path, admin)[2]
                    self.assertEqual(request(server, "GET", admin_path, dm)[2], before)
                    self.assertEqual(request(server, "GET", admin_path + "/events", dm)[0], 200)
                    self.assertEqual(request(server, "GET", admin_path, signed_in["bard"])[0], 404)
                    ask(server, dm, "Resume the shared history", ids["Admin"])
                    self.assertEqual(research_calls[-1][1], "thread-codex-admin")
                    self.assertEqual(atlas_calls[-1], atlas)
                    ask(server, signed_in["bard"], "Try to edit the Atlas", invited_chats["bard"])
                    self.assertIsNone(atlas_calls[-1])
                    self.assertTrue(set(atlas).issubset(research_calls[-1][2]))
                    self.assertEqual(request(server, "GET", "/api/archivist/export", admin)[2],
                                     request(server, "GET", "/api/archivist/export", dm)[2])
                    draft_chat = ask(server, dm, "Workshop a fictional scout")
                    saved = {"chat": draft_chat, "turn": 1}
                    drafts_route = "/api/sanctum/drafts"
                    self.assertEqual(request(server, "GET", drafts_route, player)[0], 403)
                    self.assertEqual(request(server, "POST", drafts_route, player, saved)[0], 403)
                    status, _, data = request(server, "POST", drafts_route, dm, saved)
                    self.assertEqual(status, 200)
                    draft = json.loads(data)
                    self.assertEqual(draft["name"], "Scout")
                    status, _, data = request(server, "POST", drafts_route + "/roll", dm, {"id": draft["id"]})
                    self.assertEqual(status, 200)
                    stats = json.loads(data)["stats"]
                    self.assertEqual(len(stats), 6)
                    self.assertTrue(all(3 <= value <= 18 for value in stats.values()))
                    self.assertEqual(json.loads(request(server, "POST", drafts_route, dm, saved)[2])["stats"], stats)
                    self.assertNotIn(b"Future character", (root / "chats/corpus/current/campaign.json").read_bytes())
                    server.accounts.set_role("keeper", "player")
                    self.assertEqual(request(server, "GET", drafts_route, dm)[0], 403)
                    self.assertEqual(request(server, "GET", admin_path, dm)[0], 404)
