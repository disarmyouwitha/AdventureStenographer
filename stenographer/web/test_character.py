"""Exercise owner-only character and portrait routes on a synthetic library."""

from base64 import b64encode
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import importlib.util
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
import unittest

from .server import LocalServer


@unittest.skipUnless(importlib.util.find_spec("PIL"), "Pillow required for character portraits")
class CharacterTests(unittest.TestCase):
    def test_profile_and_portrait_are_private_and_persist(self):
        from PIL import Image

        with TemporaryDirectory() as directory:
            root = Path(directory)
            library = SimpleNamespace()
            origin = "https://character.test"

            @contextmanager
            def serve():
                with LocalServer(0, library, public_origin=origin, data_dir=root, invite_only=True,
                                 password_file=root / "htpasswd", archivist_dir=root / "chats",
                                 archivist_codex_home=root / "dm-home",
                                 archivist_player_home=root / "player-home") as server:
                    server.membership = SimpleNamespace(role=lambda actor: "admin" if actor in {"admin", "player"} else None)
                    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
                    thread.start()
                    try:
                        yield server
                    finally:
                        server.shutdown()
                        thread.join()

            def request(server, method, route, cookie=None, body=None, source=origin):
                headers = {"Host": server.host, "Origin": source}
                if cookie:
                    headers["Cookie"] = cookie
                if body is not None:
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body)
                with closing(HTTPConnection(*server.server_address, timeout=3)) as connection:
                    connection.request(method, route, body, headers)
                    with connection.getresponse() as response:
                        return response.status, response.getheader("Content-Type"), response.read()

            source = BytesIO()
            Image.new("RGBA", (1024, 512), "#335555").save(source, format="PNG")
            picture = b64encode(source.getvalue()).decode()
            fields = {"player_name": "Faye", "character_name": "Bracken", "level": 4, "armor_class": 16,
                      "description": "Raised by crows."}
            with serve() as server:
                cookies = {}
                for user in ("faye", "ash", "keeper"):
                    server.accounts.join(server.accounts.invite(), user, "fixture", "fixture")
                    cookies[user] = server.signin.start(user, None).split(";", 1)[0]
                server.accounts.set_role("keeper", "dm")
                admin = server.signin.start("admin", None).split(";", 1)[0]
                faye, ash = cookies["faye"], cookies["ash"]
                self.assertEqual(request(server, "GET", "/api/character")[0], 401)
                self.assertEqual(request(server, "POST", "/api/character", faye, {"fields": fields},
                                         source="https://other.test")[0], 403)
                self.assertEqual(request(server, "POST", "/api/character", faye,
                                         {"fields": fields, "portrait": b64encode(b"<svg/>").decode()})[0], 400)
                status, _, body = request(server, "POST", "/api/character", faye,
                                          {"fields": fields, "portrait": picture})
                self.assertEqual(status, 200)
                profile = json.loads(body)
                self.assertTrue(profile["has_portrait"])
                self.assertEqual(profile["fields"]["level"], 4)
                self.assertNotIn("portrait", profile)
                status, kind, jpeg = request(server, "GET", "/api/character/portrait", faye)
                self.assertEqual((status, kind), (200, "image/jpeg"))
                with Image.open(BytesIO(jpeg)) as image:
                    self.assertEqual(image.size, (768, 384))
                self.assertEqual(json.loads(request(server, "GET", "/api/character", ash)[2])["fields"], {})
                self.assertEqual(request(server, "GET", "/api/character/portrait?user=faye", ash)[0], 404)
                self.assertEqual(request(server, "POST", "/api/character", faye, {"fields": fields})[0], 409)
                sanctum = "/api/sanctum/characters"
                for route in (sanctum, sanctum + "/@faye", sanctum + "/@faye/portrait"):
                    self.assertEqual(request(server, "GET", route)[0], 401)
                    self.assertEqual(request(server, "GET", route, ash)[0], 403)
                for dm in (admin, cookies["keeper"]):
                    status, _, body = request(server, "GET", sanctum, dm)
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(body)["players"], [
                        {"username": "ash", "player_name": "", "character_name": ""},
                        {"username": "faye", "player_name": "Faye", "character_name": "Bracken"},
                        {"username": "player", "player_name": "", "character_name": ""},
                    ])
                    self.assertEqual(json.loads(request(server, "GET", sanctum + "/@faye", dm)[2]), profile)
                    self.assertEqual(request(server, "GET", sanctum + "/@faye/portrait", dm)[2], jpeg)
                    self.assertEqual(request(server, "GET", sanctum + "/@keeper", dm)[0], 200)
                    self.assertEqual(request(server, "GET", sanctum + "/@unknown", dm)[0], 404)
                    self.assertEqual(request(server, "POST", sanctum + "/@faye", dm, {"fields": fields})[0], 404)

            with serve() as server:
                restored = json.loads(request(server, "GET", "/api/character", faye)[2])
                self.assertEqual(restored, profile)
                status, _, body = request(server, "POST", "/api/character", faye,
                                          {"fields": fields | {"level": 5}, "version": profile["version"]})
                self.assertEqual(status, 200)
                updated = json.loads(body)
                self.assertTrue(updated["has_portrait"])
                self.assertEqual(request(server, "GET", "/api/character/portrait", faye)[2], jpeg)
                self.assertEqual(request(server, "POST", "/api/character", faye,
                                         {"fields": updated["fields"], "version": updated["version"],
                                          "portrait": None})[0], 200)
                self.assertEqual(request(server, "GET", "/api/character/portrait", faye)[0], 404)
