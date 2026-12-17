"""Keep each signed-in player's editable character sheet and portrait together."""

from base64 import b64decode, b64encode
from binascii import Error as Base64Error
from hashlib import sha256
from io import BytesIO
from threading import Lock
from uuid import uuid4

from ..contracts.session_package import PackageError
from .library import Conflict, Missing
from .signin import read_private_json, write_private_json

MAX_PORTRAIT_BYTES = 5 * 1024**2
PROFILE_REQUEST_BYTES = ((MAX_PORTRAIT_BYTES + 2) // 3) * 4 + 128 * 1024
TEXT_FIELDS = {
    "player_name": (80, "Player name"),
    "character_name": (120, "Character name"),
    "pronouns": (60, "Pronouns"),
    "ancestry": (80, "Species or ancestry"),
    "character_class": (100, "Class or subclass"),
    "background": (100, "Background"),
    "alignment": (60, "Alignment"),
    "description": (4000, "Description and backstory"),
    "equipment": (4000, "Equipment and magic items"),
    "spells": (4000, "Spells and abilities"),
    "notes": (4000, "Notes"),
}
NUMBER_FIELDS = {
    "level": (1, 99, "Level"),
    "armor_class": (0, 99, "Armor class"),
    "max_hp": (1, 9999, "Maximum hit points"),
    **{ability.lower(): (1, 30, ability) for ability in ("STR", "DEX", "CON", "INT", "WIS", "CHA")},
}


def portrait_jpeg(encoded):
    from PIL import Image, ImageOps

    if not isinstance(encoded, str):
        raise PackageError("Choose a JPG, PNG, or WebP portrait.")
    try:
        source = b64decode(encoded, validate=True)
    except (Base64Error, ValueError) as error:
        raise PackageError("The portrait upload could not be read.") from error
    if not 0 < len(source) <= MAX_PORTRAIT_BYTES:
        raise PackageError("Choose a portrait up to 5 MB.")
    try:
        with Image.open(BytesIO(source), formats=("JPEG", "PNG", "WEBP")) as image:
            if image.width * image.height > 16_000_000:
                raise PackageError("Choose a portrait up to 16 megapixels.")
            image = ImageOps.exif_transpose(image)
            image.thumbnail((768, 768))
            # Copy only pixels into the saved portrait.
            background = Image.new("RGB", image.size, "#f2efe5")
            rgba = image.convert("RGBA")
            background.paste(rgba, mask=rgba.getchannel("A"))
            output = BytesIO()
            background.save(output, format="JPEG", quality=85)
    except PackageError:
        raise
    except (OSError, Image.DecompressionBombError, ValueError, SyntaxError) as error:
        raise PackageError("Choose a readable JPG, PNG, or WebP portrait.") from error
    return b64encode(output.getvalue()).decode("ascii")


class CharacterProfiles:
    def __init__(self, directory):
        self.directory = directory
        self.lock = Lock()

    def path(self, actor):
        return self.directory / (sha256(actor.encode()).hexdigest() + ".json")

    @staticmethod
    def view(saved):
        return {"fields": saved.get("fields", {}), "version": saved.get("version"),
                "has_portrait": bool(saved.get("portrait"))}

    def get(self, actor):
        return self.view(read_private_json(self.path(actor), {}))

    def portrait(self, actor):
        saved = read_private_json(self.path(actor), {})
        if not saved.get("portrait"):
            raise Missing("This character has no portrait.")
        return b64decode(saved["portrait"])

    def save(self, actor, request):
        fields = request.get("fields")
        if not isinstance(fields, dict) or fields.keys() - (TEXT_FIELDS.keys() | NUMBER_FIELDS.keys()):
            raise PackageError("Use the Character form to save the sheet.")
        profile = {}
        for name, (limit, label) in TEXT_FIELDS.items():
            value = fields.get(name, "")
            if not isinstance(value, str) or len(value) > limit or "\0" in value:
                raise PackageError(f"{label} must be {limit} characters or fewer.")
            profile[name] = value.strip()
        for name, (minimum, maximum, label) in NUMBER_FIELDS.items():
            value = fields.get(name)
            if value is not None and (type(value) is not int or not minimum <= value <= maximum):
                raise PackageError(f"{label} must be between {minimum} and {maximum}.")
            profile[name] = value

        path = self.path(actor)
        with self.lock:
            saved = read_private_json(path, {})
            if request.get("version") != saved.get("version"):
                raise Conflict("This sheet changed in another tab. Reload before saving.")
            portrait = portrait_jpeg(request["portrait"]) if request.get("portrait") is not None else (
                None if "portrait" in request else saved.get("portrait"))
            updated = {"version": uuid4().hex, "fields": profile, "portrait": portrait}
            self.directory.mkdir(mode=0o700, exist_ok=True)
            write_private_json(path, updated)
        return self.view(updated)
