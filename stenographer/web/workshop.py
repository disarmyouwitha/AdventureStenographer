"""Private DM drafts stored separately from player sheets and campaign World."""

from base64 import b64decode, b64encode
from hashlib import sha256
import re
from secrets import randbelow
from threading import Lock

from ..archivist.workshop import ABILITIES
from .library import Missing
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
            saved = previous | draft | {"id": ident, "turn": turn}
            if image:
                content, mime = image
                saved.update(image=b64encode(content).decode("ascii"), mime=mime)
            write_private_json(path, saved)
        return self.view(saved)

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
            write_private_json(path, saved)
        return self.view(saved)
