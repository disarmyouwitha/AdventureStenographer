"""Private original recordings and byte ranges for the transcript player."""

import hashlib
import json
from pathlib import Path
import re
from subprocess import DEVNULL, PIPE, SubprocessError, run
from uuid import uuid4

from .library import require_id
from ..contracts.session_package import PackageError


AUDIO_TYPES = {
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
    ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".aac": "audio/aac",
}

# ffprobe detects the container from the bytes and opens only these demuxers.
AUDIO_FORMATS = {
    ".mp3": ("mp3", "mp3"), ".wav": ("wav", None), ".w64": ("w64", None),
    ".m4a": ("mov", None), ".flac": ("flac", "flac"), ".ogg": ("ogg", None),
    ".opus": ("ogg", "opus"), ".aac": ("aac", "aac"),
}


class InvalidAudio(PackageError):
    pass


def validate_audio(path, extension):
    container, codec = AUDIO_FORMATS[extension]
    message = f"The upload is not a readable {extension[1:].upper()} audio file. Export it again and retry."
    try:
        probe = run([
            "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", container,
            "-probesize", "1048576", "-analyzeduration", "3000000", "-max_streams", "32",
            "-read_intervals", "%+#64", "-count_packets",
            "-show_entries", "stream=codec_name,codec_type,nb_read_packets:stream_disposition=attached_pic",
            "-of", "json", str(path.resolve()),
        ], check=True, stdin=DEVNULL, stdout=PIPE, stderr=DEVNULL, timeout=15)
        streams = json.loads(probe.stdout)["streams"]
        audio = next(stream for stream in streams if stream.get("codec_type") == "audio")
        packets = int(audio.get("nb_read_packets", 0))
    except (SubprocessError, ValueError, KeyError, StopIteration) as error:
        raise InvalidAudio(message) from error
    if (audio.get("codec_name") in (None, "unknown") or (codec and audio["codec_name"] != codec)
            or packets < 1 or any(stream.get("codec_type") != "audio"
                                  and not stream.get("disposition", {}).get("attached_pic") for stream in streams)):
        raise InvalidAudio(message)


def audio_filename(filename, *, allow_wave64=False):
    filename = Path(filename.replace(chr(92), "/")).name.strip()
    filename = re.sub(r"(?:\.compressed)+\.", ".", filename, flags=re.IGNORECASE)
    extension = Path(filename).suffix.lower()
    supported = extension in AUDIO_TYPES or (allow_wave64 and extension == ".w64")
    if not supported or not Path(filename).stem.strip():
        wave64 = ", W64" if allow_wave64 else ""
        raise PackageError(f"Choose MP3, WAV{wave64}, M4A, FLAC, OGG, Opus, or AAC audio.")
    if any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in filename):
        raise PackageError("The audio filename contains an invalid character.")
    # Keep Linux filenames under 255 bytes even when the title is Unicode.
    stem = Path(filename).stem.encode("utf-8")[:200].decode("utf-8", errors="ignore").strip()
    return stem + extension


def receive_audio(stream, length, destination, *, expected_digest=None):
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
        checksum = digest.hexdigest()
        if expected_digest is not None and checksum != expected_digest:
            raise PackageError("That file doesn’t match the original recording for this session.")
        validate_audio(partial, destination.suffix)
        partial.rename(destination)
    except (OSError, PackageError):
        partial.unlink(missing_ok=True)
        raise
    return checksum


def attach_audio(library, directory, session_id, stream, length, filename):
    expected = library.session_source(session_id)
    filename = audio_filename(filename)
    folder = directory / str(uuid4())
    folder.mkdir(mode=0o700)
    destination = folder / filename
    try:
        digest = receive_audio(stream, length, destination, expected_digest=expected)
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
