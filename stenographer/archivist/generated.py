"""Publish private image-generation files from a single Codex thread."""

from hashlib import sha256
from pathlib import Path
import re
from shutil import disk_usage
from tempfile import NamedTemporaryFile
from uuid import UUID

from .attachments import MIB


IMAGE_LIMIT = 16 * MIB
TURN_LIMIT = 8
OUTPUT_NAME = re.compile(r"exec-[a-f0-9-]{36}\.(png|jpe?g|webp)")


def generated_files(home, thread):
    try:
        if str(UUID(thread)) != thread:
            return set()
    except (ValueError, TypeError, AttributeError):
        return set()
    root = home / "generated_images" / thread
    if not root.is_dir() or root.resolve() != root:
        return set()
    return {file for file in root.iterdir()
            if OUTPUT_NAME.fullmatch(file.name) and file.is_file() and not file.is_symlink()}


def image_type(body):
    if body.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", "image/png"
    if body.startswith(b"\xff\xd8\xff"):
        return "jpg", "image/jpeg"
    if body[:4] == b"RIFF" and body[8:12] == b"WEBP":
        return "webp", "image/webp"
    return None


def image_directory(chat_path):
    directory = chat_path.with_suffix(".images")
    if directory.resolve() != directory:
        raise RuntimeError("The Archivist generated image directory changed.")
    return directory


def publish_images(chat_path, reply, sources):
    directory = image_directory(chat_path)
    known = {image["id"] for image in reply.get("images", [])}
    published = []
    for source in sources:
        if len(published) >= TURN_LIMIT:
            break
        if source.is_symlink() or not source.is_file():
            continue
        with source.open("rb") as file:
            body = file.read(IMAGE_LIMIT + 1)
        kind = image_type(body)
        if kind is None or len(body) > IMAGE_LIMIT or disk_usage(chat_path.parent).free < (2 << 30) + len(body):
            continue
        ident = sha256(body).hexdigest()[:32]
        if ident in known:
            continue
        extension, mime = kind
        filename = f"{ident}.{extension}"
        directory.mkdir(mode=0o700, exist_ok=True)
        with NamedTemporaryFile(dir=directory, prefix=".generated-", delete=False) as handle:
            temporary = Path(handle.name)
            try:
                handle.write(body)
                handle.flush()
                temporary.replace(directory / filename)
            finally:
                temporary.unlink(missing_ok=True)
        published.append({"id": ident, "filename": filename, "mime": mime})
        known.add(ident)
    if published:
        reply.setdefault("images", []).extend(published)
    return published
