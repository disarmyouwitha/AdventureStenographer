"""Private DM drafts stored separately from player sheets and campaign World."""

from base64 import b64decode, b64encode
from hashlib import sha256
import re
from secrets import randbelow, token_hex
from threading import Lock

from ..archivist.workshop import ABILITIES
from ..contracts.session_package import PackageError
from .library import Conflict, Missing
from .signin import read_private_json, write_private_json


class Workshop:
    def __init__(self, directory):
        self.directory = directory
        self.lock = Lock()

    def list(self):
        return [self.view(read_private_json(path, {})) for path in sorted(self.directory.glob("*.json"))]

    @staticmethod
    def view(saved):
        return {key: value for key, value in saved.items() if key not in {"image", "mime"}} | {
            "has_image": bool(saved.get("image")),
        }

    def save(self, chat_id, turn, draft, image):
        ident = sha256(f'{chat_id}\0{draft["kind"]}\0{draft["name"].casefold()}'.encode()).hexdigest()
        path = self.directory / f"{ident}.json"
        with self.lock:
            self.directory.mkdir(mode=0o700, exist_ok=True)
            previous = read_private_json(path, {})
            if previous.get("turn", -1) >= turn:
                return self.view(previous)
            saved = previous | draft | {"id": ident, "turn": turn, "revision": token_hex(16)}
            if image:
                content, mime = image
                saved.update(image=b64encode(content).decode("ascii"), mime=mime)
            write_private_json(path, saved)
        return self.view(saved)

    def write(self, request, *, editing=False):
        kind = request.get("kind")
        if kind not in ("character", "location", "item", "event"):
            raise PackageError("Choose a draft category.")
        fields = {"kind": kind}
        for key, limit in (("name", 120), ("description", 6000)):
            value = request.get(key)
            if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit or "\0" in value:
                raise PackageError(f"Enter a {key} up to {limit} characters.")
            fields[key] = value.strip()
        stats = request.get("stats")
        if stats is not None:
            if (kind != "character" or not isinstance(stats, dict) or set(stats) != set(ABILITIES)
                    or any(type(value) is not int or not 3 <= value <= 18 for value in stats.values())):
                raise PackageError("Enter all six ability scores from 3 to 18, or leave them blank.")
            fields["stats"] = stats

        with self.lock:
            if editing:
                path, saved = self.read(request.get("id"))
                self.check_revision(saved, request)
                saved.pop("stats", None)
                saved.update(fields)
            else:
                ident = token_hex(32)
                path = self.directory / f"{ident}.json"
                self.directory.mkdir(mode=0o700, exist_ok=True)
                saved = fields | {"id": ident}
            saved["revision"] = token_hex(16)
            write_private_json(path, saved)
        return self.view(saved)

    @staticmethod
    def check_revision(saved, request):
        if request.get("revision") != saved.get("revision"):
            raise Conflict("This draft changed. Reopen the Workshop to see the latest version.")

    def delete(self, request):
        with self.lock:
            path, saved = self.read(request.get("id"))
            self.check_revision(saved, request)
            path.unlink()

    def read(self, ident):
        if not isinstance(ident, str) or not re.fullmatch(r"[0-9a-f]{64}", ident):
            raise Missing("Draft not found.")
        path = self.directory / f"{ident}.json"
        saved = read_private_json(path, {})
        if not saved:
            raise Missing("Draft not found.")
        return path, saved

    def image(self, ident):
        _, saved = self.read(ident)
        if not saved.get("image"):
            raise Missing("This draft has no image.")
        return b64decode(saved["image"]), saved["mime"]

    def roll(self, ident):
        with self.lock:
            path, saved = self.read(ident)
            if saved["kind"] != "character":
                raise Missing("Choose a character draft.")
            saved["stats"] = {
                ability: sum(sorted(randbelow(6) + 1 for _ in range(4))[1:]) for ability in ABILITIES
            }
            saved["revision"] = token_hex(16)
            write_private_json(path, saved)
        return self.view(saved)
