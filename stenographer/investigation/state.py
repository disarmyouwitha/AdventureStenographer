"""Read the private, per-run analysis state shared by Ranna's web and worker processes."""

from datetime import datetime, timedelta
import json
from pathlib import Path
from uuid import UUID

from .changes import CHANGE_FILE


REQUIRED_FILES = ("session.md", CHANGE_FILE, "manifest.json", "transcript.txt", "transcript.json")
FILES = REQUIRED_FILES + ("world.json", "characters.json", "relationships.json", "lexicon.json",
                          "events.json", "threads.json", "unresolved.json")
MAX_FILE_BYTES = 48 * 1024**2
RETRY_DELAY = timedelta(minutes=5)


def status(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


class Analysis:
    def __init__(self, root):
        self.root = Path(root).resolve()

    @property
    def paused(self):
        return (self.root / "paused").is_file()

    def directory(self, session):
        return self.root / str(UUID(session["id"])) / str(UUID(session["run_id"]))

    def tracked(self, session):
        try:
            folder = self.directory(session)
        except ValueError:
            return False
        return any((folder / name).exists() for name in ("requested", "status.json", "result"))

    def automatic_candidate(self, session):
        cutoff = status(self.root / "enabled.json").get("at")
        return bool(cutoff and datetime.fromisoformat(session["imported_at"]) >= datetime.fromisoformat(cutoff))

    def progress(self, session):
        current = status(self.directory(session) / "status.json")
        return {"started_at": current.get("started_at") or current.get("at"),
                "activity": current.get("activity"), "activity_at": current.get("activity_at")}

    def failure(self, session):
        return status(self.directory(session) / "status.json").get("failure")

    def summary(self, session, *, automatic=False):
        try:
            folder = self.directory(session)
        except ValueError:
            return "unavailable"
        if (folder / "review-result").is_dir():
            return "completed"
        if (folder / "result").is_dir() and not (folder / "review-requested").is_file():
            return "completed"
        if self.paused:
            return "paused"
        if (folder / "requested").is_file():
            return "queued"
        current = status(folder / "status.json")
        if current:
            if current["status"] == "failed":
                return "retrying"
            return "analyzing" if current["status"] == "running" else current["status"]
        if automatic and self.automatic_candidate(session):
            return "queued"
        return "available"

    def request(self, session):
        folder = self.directory(session)
        state = status(folder / "status.json").get("status")
        if (folder / "review-result").is_dir() or (not self.paused and state in {"running", "analyzing", "validating"}):
            return
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "review-requested").touch(mode=0o600, exist_ok=True)
        (folder / "requested").touch(mode=0o600, exist_ok=True)

    def output(self, session, filename):
        if filename not in FILES:
            return None
        path = self._output_path(session, filename)
        if path is None:
            return None
        with path.open("rb") as handle:
            data = handle.read(MAX_FILE_BYTES + 1)
        return data if len(data) <= MAX_FILE_BYTES else None

    def output_version(self, session, filename):
        if filename not in FILES:
            return None
        try:
            path = self._output_path(session, filename)
            if path is None:
                return None
            metadata = path.stat()
        except FileNotFoundError:
            return None
        if metadata.st_size <= MAX_FILE_BYTES:
            return str(path.relative_to(self.root)), metadata.st_ino, metadata.st_mtime_ns, metadata.st_ctime_ns, metadata.st_size
        return None

    def files(self, session):
        return [name for name in FILES if self._output_path(session, name) is not None]

    def _output_path(self, session, filename):
        root = self.directory(session)
        result = root / "review-result"
        if not result.is_dir():
            result = root / "result"
        path = result / "output" / filename
        if path.resolve() == path and path.is_file():
            return path
        return None
