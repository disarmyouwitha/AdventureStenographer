"""Exercise private draft management on a synthetic library."""

from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
import unittest

from .server import LocalServer
from .signin import write_private_json
from .workshop import Workshop


class WorkshopTests(unittest.TestCase):
    def test_dm_can_manage_drafts_and_players_cannot(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            origin = "https://workshop.test"
            with LocalServer(0, SimpleNamespace(), public_origin=origin, data_dir=root, invite_only=True,
                             password_file=root / "htpasswd", archivist_dir=root / "chats",
                             archivist_codex_home=root / "dm-home",
                             archivist_player_home=root / "player-home") as server:
                server.membership = SimpleNamespace(role=lambda _: "admin")
                server.accounts.join(server.accounts.invite(), "keeper", "fixture", "fixture")
                server.accounts.set_role("keeper", "dm")
                thread = Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
                thread.start()
                try:
                    self.exercise_drafts(server)
                finally:
                    server.shutdown()
                    thread.join()

    def exercise_drafts(self, server):
        route = "/api/sanctum/drafts"
        cookies = {actor: server.signin.start(actor, None).split(";", 1)[0]
                   for actor in ("keeper", "player")}

        def request(suffix="", data=None, *, actor="keeper", origin=None):
            headers = {"Host": server.host, "Origin": origin or server.origin,
                       "Cookie": cookies[actor], "Content-Type": "application/json"}
            with closing(HTTPConnection(*server.server_address, timeout=3)) as connection:
                connection.request("GET" if data is None else "POST", route + suffix,
                                   None if data is None else json.dumps(data), headers)
                with connection.getresponse() as response:
                    body = response.read()
                    if response.getheader("Content-Type").startswith("application/json"):
                        body = json.loads(body)
                    return response.status, body

        draft = {"kind": "character", "name": "Bracken", "description": "Raised by crows."}
        self.assertEqual(request(actor="player")[0], 403)
        for suffix in ("/create", "/update", "/delete"):
            self.assertEqual(request(suffix, draft, actor="player")[0], 403)
            self.assertEqual(request(suffix, draft, origin="https://other.test")[0], 403)

        self.assertEqual(request("/create", draft | {"stats": {"STR": 6}})[0], 400)
        status, manual = request("/create", draft | {"description": "🪶" * 6000})
        self.assertEqual(status, 201)
        self.assertEqual(request()[1]["drafts"], [manual])
        status, rolled = request("/roll", {"id": manual["id"]})
        self.assertEqual(status, 200)
        self.assertEqual(len(rolled["stats"]), 6)
        self.assertEqual(request("/update", manual)[0], 409)
        status, edited = request("/update", rolled | {"name": "Ash"})
        self.assertEqual(status, 200)
        self.assertEqual(edited["stats"], rolled["stats"])
        self.assertEqual(request("/delete", {"id": rolled["id"], "revision": rolled["revision"]})[0], 409)
        self.assertEqual(request("/delete", {"id": edited["id"], "revision": edited["revision"]})[0], 200)
        self.assertEqual(request()[1]["drafts"], [])

        # Existing Archivist entries lack revisions. Editing keeps their image and save identity.
        captured = server.workshop.save("synthetic-chat", 1, draft, (b"fixture image", "image/png"))
        path, saved = server.workshop.read(captured["id"])
        del saved["revision"]
        write_private_json(path, saved)
        original, = request()[1]["drafts"]
        status, moved = request("/update", original | {"kind": "location", "name": "Crow Woods"})
        self.assertEqual(status, 200)
        self.assertEqual(moved["id"], captured["id"])
        self.assertTrue(moved["has_image"])
        self.assertEqual(request(f'/{moved["id"]}/image'), (200, b"fixture image"))
        self.assertEqual(request(f'/{moved["id"]}/image', actor="player")[0], 403)
        self.assertEqual(Workshop(server.workshop.directory).list(), [moved])
        self.assertEqual(server.workshop.save("synthetic-chat", 1, draft, None), moved)
