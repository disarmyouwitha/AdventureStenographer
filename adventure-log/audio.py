"""Private original recordings and byte ranges for the transcript player."""

import hashlib
from pathlib import Path
import re
from uuid import uuid4

from library import require_id
from shared.session_package import PackageError


MAX_AUDIO_BYTES = 2 * 1024**3
AUDIO_TYPES = {
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
    ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".aac": "audio/aac",
}


def audio_filename(filename):
    filename = Path(filename.replace(chr(92), "/")).name.strip()
    extension = Path(filename).suffix.lower()
    if extension not in AUDIO_TYPES or not Path(filename).stem.strip():
        raise PackageError("Choose MP3, WAV, M4A, FLAC, OGG, Opus, or AAC audio.")
    if any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in filename):
        raise PackageError("The audio filename contains an invalid character.")
    # Keep Linux filenames under 255 bytes even when the title is Unicode.
    stem = Path(filename).stem.encode("utf-8")[:200].decode("utf-8", errors="ignore").strip()
    return stem + extension


def receive_audio(stream, length, destination):
    remaining = length
    digest = hashlib.sha256()
    # Publish the original only after receiving the full upload.
    partial = destination.with_name("upload.partial")
    try:
        with partial.open("xb") as output:
            while remaining:
                chunk = stream.read(min(remaining, 1024 * 1024))
                if not chunk:
                    raise PackageError("The upload did not finish. Choose the file again.")
                output.write(chunk)
                digest.update(chunk)
                remaining -= len(chunk)
        partial.rename(destination)
    except (OSError, PackageError):
        partial.unlink(missing_ok=True)
        raise
    return digest.hexdigest()


def attach_audio(library, directory, session_id, stream, length, filename):
    expected = library.session_source(session_id)
    filename = audio_filename(filename)
    folder = directory / str(uuid4())
    folder.mkdir(mode=0o700)
    destination = folder / filename
    try:
        digest = receive_audio(stream, length, destination)
        if digest != expected:
            raise PackageError("That file doesn’t match the original recording for this session.")
        library.register_recording(digest, folder.name, filename)
    except Exception:
        destination.unlink(missing_ok=True)
        folder.rmdir()
        raise


def recording_path(library, directory, session_id):
    require_id(session_id)
    source = library.recording(session_id)
    if source is None:
        return None
    folder = directory / require_id(source["folder_id"])
    path = folder / source["filename"]
    if path.parent != folder or folder.is_symlink() or path.is_symlink() or not path.is_file():
        return None
    return path


def byte_range(value, size):
    """Return an inclusive range or raise ValueError for an unsupported range."""
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", value.strip())
    if not match or size < 1:
        raise ValueError("Invalid byte range.")
    start, end = match.groups()
    if not start:
        suffix = int(end or 0)
        if suffix < 1:
            raise ValueError("Invalid byte range.")
        return max(0, size - suffix), size - 1
    start = int(start)
    end = min(int(end), size - 1) if end else size - 1
    if start > end:
        raise ValueError("Invalid byte range.")
    return start, end
