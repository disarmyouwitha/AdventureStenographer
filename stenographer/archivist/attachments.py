"""Validate and name conversation uploads without extracting document archives."""

from io import BytesIO
from pathlib import PurePosixPath
import re
from zipfile import BadZipFile, ZipFile

from ..contracts.session_package import PackageError

MIB = 1024**2
MAX_UPLOAD_BYTES = 10 * MIB
MAX_CONVERSATION_BYTES = 40 * MIB
MAX_OWNER_BYTES = 200 * MIB
MAX_ATTACHMENTS = 10
TEXT_TYPES = {".txt", ".md", ".csv", ".json"}
IMAGE_SIGNATURES = {".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff",
                    ".png": b"\x89PNG\r\n\x1a\n"}
ALLOWED = TEXT_TYPES | IMAGE_SIGNATURES.keys() | {".webp", ".pdf", ".docx"}


def check_upload(name, body):
    if (not isinstance(name, str) or not 1 <= len(name) <= 160 or name != name.strip()
            or any(part in name for part in ("/", "\\"))
            or any(ord(character) < 32 or ord(character) == 127 for character in name)):
        raise PackageError("Choose a file with a valid filename.")
    if not 0 < len(body) <= MAX_UPLOAD_BYTES:
        raise PackageError("Attachments must be between 1 byte and 10 MB.")
    path = PurePosixPath(name)
    suffix = path.suffix.lower()
    if suffix not in ALLOWED:
        raise PackageError("Use a JPG, PNG, WebP, PDF, DOCX, TXT, Markdown, CSV or JSON file.")
    if suffix in IMAGE_SIGNATURES:
        valid = body.startswith(IMAGE_SIGNATURES[suffix])
    elif suffix == ".webp":
        valid = len(body) >= 12 and body[:4] == b"RIFF" and body[8:12] == b"WEBP"
    elif suffix == ".pdf":
        valid = body.startswith(b"%PDF-")
    elif suffix == ".docx":
        try:
            with ZipFile(BytesIO(body)) as archive:
                entries = archive.infolist()
                names = {entry.filename for entry in entries}
                valid = (len(entries) <= 1000 and sum(entry.file_size for entry in entries) <= 64 * MIB
                         and {"[Content_Types].xml", "word/document.xml"} <= names
                         and "word/vbaProject.bin" not in names
                         and not any(entry.flag_bits & 1 for entry in entries))
        except BadZipFile:
            valid = False
    else:
        try:
            valid = "\0" not in body.decode("utf-8-sig")
        except UnicodeDecodeError:
            valid = False
    if not valid:
        raise PackageError("The file contents do not match its extension or exceed its document limits.")
    stem = re.sub(r"[^a-zA-Z0-9._-]+", "-", path.stem).strip(".-_")[:80] or "attachment"
    return stem + suffix
