"""Write and validate a transcript-only .adventure package (version 1)."""

from contextlib import nullcontext
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import stat
from uuid import UUID, uuid5
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
import zlib


VERSION = 1
MAX_TIMESTAMP = 2**53 - 1
LIMITS = {"manifest.json": 64 * 1024, "transcript.json": 32 * 1024 * 1024}
ARCHIVE_LIMIT = sum(LIMITS.values()) + 1024 * 1024
HEX_DIGEST = re.compile(r"[0-9a-f]{64}")


class PackageError(ValueError):
    """The package cannot be accepted by the importer."""


def _require(condition, message):
    if not condition:
        raise PackageError(message)


def _object(pairs):
    result = {}
    for key, value in pairs:
        _require(key not in result, "JSON contains a duplicate key.")
        result[key] = value
    return result


def _invalid_number(_value):
    raise PackageError("JSON contains a non-finite number.")


def _decode(data):
    try:
        return json.loads(data.decode("utf-8"), object_pairs_hook=_object, parse_constant=_invalid_number)
    except PackageError:
        raise
    except (UnicodeError, RecursionError, ValueError) as error:
        raise PackageError("Package entries must contain valid UTF-8 JSON.") from error


def _uuid(value):
    _require(isinstance(value, str), "Invalid UUID.")
    try:
        identifier = UUID(value)
    except ValueError as error:
        raise PackageError("Invalid UUID.") from error
    _require(str(identifier) == value, "UUIDs must use canonical formatting.")
    return identifier


def _digest(value):
    return hashlib.sha256(value).hexdigest()


def _validate(manifest, transcript, campaign_id, session_id):
    _require(isinstance(manifest, dict) and isinstance(transcript, dict), "Package documents must be objects.")
    _require(type(manifest.get("version")) is int and manifest["version"] == VERSION, "Unsupported package version.")
    _uuid(manifest.get("package_id"))
    _uuid(manifest.get("campaign_id"))
    _uuid(manifest.get("session_id"))
    _require(manifest["campaign_id"] == campaign_id, "Package targets a different campaign.")
    _require(session_id is None or manifest["session_id"] == session_id, "Package targets a different session.")
    for field in ("run_id", "created_at", "source_sha256", "model"):
        _require(isinstance(manifest.get(field), str) and bool(manifest[field]), f"Missing or invalid {field}.")
    _require(HEX_DIGEST.fullmatch(manifest["source_sha256"]), "Invalid source checksum.")
    try:
        created = datetime.fromisoformat(manifest["created_at"].replace("Z", "+00:00"))
    except ValueError as error:
        raise PackageError("Invalid creation time.") from error
    _require(created.tzinfo is not None, "Creation time must include a time zone.")

    segments = transcript.get("segments")
    _require(isinstance(segments, list), "Transcript must contain a segment list.")
    _require(isinstance(transcript.get("language"), str) and bool(transcript["language"]), "Missing transcript language.")
    identifiers = set()
    for segment in segments:
        _require(isinstance(segment, dict), "Invalid segment.")
        identifier = _uuid(segment.get("id"))
        _require(identifier not in identifiers, "Duplicate segment ID.")
        identifiers.add(identifier)
        _validate_span(segment)
        words = segment.get("words")
        _require(isinstance(words, list), "A segment must contain a word list.")
        for word in words:
            _require(isinstance(word, dict), "Invalid word.")
            _validate_span(word, optional=True)


def _validate_span(span, *, optional=False):
    _require(isinstance(span.get("text"), str), "Missing segment or word text.")
    label = span.get("speaker")
    _require(label is None or (isinstance(label, str) and bool(label)), "Invalid speaker label.")
    start, end = span.get("start_ms"), span.get("end_ms")
    for timestamp in (start, end):
        _require((optional and timestamp is None) or (type(timestamp) is int and 0 <= timestamp <= MAX_TIMESTAMP), "Invalid timestamp.")
    _require(start is None or end is None or start <= end, "A timestamp range is reversed.")


def _entries(package_path):
    try:
        file = nullcontext(package_path) if hasattr(package_path, "read") else Path(package_path).open("rb")
        with file as stream:
            stream.seek(0, 2)
            _require(stream.tell() <= ARCHIVE_LIMIT, "Package exceeds the archive size limit.")
            stream.seek(0)
            with ZipFile(stream) as package:
                entries = package.infolist()
                names = {entry.filename for entry in entries}
                _require(len(entries) == len(LIMITS) and names == LIMITS.keys(), "Package contains missing, duplicate, or unsupported entries.")
                payloads = {}
                for entry in entries:
                    mode = stat.S_IFMT(entry.external_attr >> 16)
                    _require(mode in (0, stat.S_IFREG) and not entry.is_dir() and entry.orig_filename == entry.filename, "Package entry must be a regular file.")
                    _require(entry.compress_type in (ZIP_STORED, ZIP_DEFLATED) and not entry.flag_bits & 1, "Unsupported package compression or encryption.")
                    limit = LIMITS[entry.filename]
                    _require(entry.file_size <= limit, "Package entry exceeds the size limit.")
                    with package.open(entry) as member:
                        content = member.read(limit + 1)
                    _require(len(content) == entry.file_size, "Package entry size mismatch.")
                    payloads[entry.filename] = content
                return payloads
    except (BadZipFile, EOFError, OSError, RuntimeError, zlib.error) as error:
        raise PackageError("Could not read the package archive.") from error


def read_package(package_path, *, campaign_id, session_id=None):
    """Read a path or stream, optionally checking a preselected session ID."""
    _uuid(campaign_id)
    if session_id is not None:
        _uuid(session_id)
    payloads = _entries(package_path)
    manifest = _decode(payloads["manifest.json"])
    checksum = _digest(payloads["transcript.json"])
    _require(isinstance(manifest, dict) and manifest.get("files") == {"transcript.json": checksum}, "Transcript checksum mismatch.")
    transcript = _decode(payloads["transcript.json"])
    _validate(manifest, transcript, campaign_id, session_id)
    return manifest, transcript


def _span(source, text):
    return {
        "start_ms": _milliseconds(source.get("start")),
        "end_ms": _milliseconds(source.get("end")),
        "speaker": source.get("speaker"),
        "text": text,
    }


def _milliseconds(seconds):
    if seconds is None:
        return None
    _require(type(seconds) in (int, float) and 0 <= seconds <= MAX_TIMESTAMP / 1000, "Invalid source timestamp.")
    return round(seconds * 1000)


def _encode(value):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode("utf-8")


def without_speakers(transcript):
    if isinstance(transcript, dict):
        return {key: without_speakers(value) for key, value in transcript.items() if key != "speaker"}
    if isinstance(transcript, list):
        return [without_speakers(value) for value in transcript]
    return transcript


def normalize_run(*, campaign_id, session_id, run, transcript, include_speakers=True):
    """Prepare portable transcript documents from a completed Stenographer run."""
    namespace = _uuid(session_id)
    _uuid(campaign_id)
    source_hash = run["source"]["sha256"]
    segments = []
    for index, source in enumerate(transcript["segments"]):
        segment = _span(source, source["text"])
        anchor = f"{source_hash}:{index}:{segment['start_ms']}:{segment['end_ms']}"
        segment["id"] = str(uuid5(namespace, anchor))
        segment["words"] = [_span(word, word["word"]) for word in (source.get("words") or [])]
        segments.append(segment)
    normalized = {"language": transcript["language"], "segments": segments}
    if not include_speakers:
        normalized = without_speakers(normalized)
    payload = _encode(normalized)
    manifest = {
        "version": VERSION,
        "package_id": str(uuid5(namespace, f"{campaign_id}:{source_hash}:{run['run_id']}")),
        "campaign_id": campaign_id,
        "session_id": session_id,
        "run_id": run["run_id"],
        "created_at": run["completed_at"],
        "source_sha256": source_hash,
        "model": run["model"],
        "files": {"transcript.json": _digest(payload)},
    }
    _validate(manifest, normalized, campaign_id, session_id)
    _require(len(payload) <= LIMITS["transcript.json"], "Transcript exceeds the package entry size limit.")
    return manifest, normalized


def write_package(output, *, campaign_id, session_id, run, transcript):
    """Write a completed run to a new package for a preassigned session."""
    manifest, normalized = normalize_run(campaign_id=campaign_id, session_id=session_id, run=run, transcript=transcript)
    entries = {"manifest.json": _encode(manifest), "transcript.json": _encode(normalized)}
    _require(all(len(value) <= LIMITS[name] for name, value in entries.items()), "Package exceeds the entry size limit.")
    with ZipFile(output, "x", compression=ZIP_DEFLATED) as package:
        for name, value in entries.items():
            package.writestr(name, value)
    return manifest
