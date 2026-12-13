"""Persistent, single-campaign library for the local transcript viewer."""

from contextlib import closing
from datetime import date, datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import unicodedata
from uuid import UUID, uuid4, uuid5

from ..persistence.database import DatabaseError, sqlite_connection
from ..persistence.migrate import ensure_sqlite_extensions, require_migrations
from ..contracts.session_package import LIMITS, PackageError, normalize_run


class Library:
    def __init__(self, database, *, mysql=None, session_titles=None):
        self.database = Path(database)
        self.mysql = mysql
        self.session_titles = dict(session_titles or {})
        if mysql is not None:
            with closing(self.connect()) as db:
                require_migrations(db)
                campaign = db.execute("SELECT campaign_id FROM library_settings WHERE singleton=1").fetchone()
                if campaign is None:
                    raise DatabaseError("Import or initialize the MySQL library before starting the app.")
                self.campaign_id = campaign[0]
            return
        self.database.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with os.fdopen(os.open(self.database, os.O_CREAT | os.O_WRONLY, 0o600), "wb"):
            pass
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS library_settings (
                    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                    campaign_id TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    package_id TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL UNIQUE,
                    source_sha256 TEXT NOT NULL UNIQUE,
                    transcript_sha256 TEXT NOT NULL,
                    title TEXT NOT NULL,
                    imported_at TEXT NOT NULL,
                    segment_count INTEGER NOT NULL,
                    manifest TEXT NOT NULL,
                    transcript TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS session_trash (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    trashed_at TEXT NOT NULL,
                    snapshot TEXT NOT NULL,
                    assignments TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS characters (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    revision INTEGER NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS character_assignments (
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    scope TEXT NOT NULL CHECK(scope IN ('segment', 'speaker')),
                    target TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    character_id TEXT REFERENCES characters(id),
                    changed_at TEXT NOT NULL,
                    PRIMARY KEY (session_id, scope, target, revision)
                );
                CREATE TABLE IF NOT EXISTS recordings (
                    sha256 TEXT PRIMARY KEY,
                    folder_id TEXT NOT NULL,
                    filename TEXT NOT NULL
                );
            """)
            ensure_sqlite_extensions(db)
            db.execute("INSERT OR IGNORE INTO library_settings VALUES (1, ?)", (str(uuid4()),))
            self.campaign_id = db.execute("SELECT campaign_id FROM library_settings").fetchone()[0]

    def connect(self):
        return self.mysql.connect() if self.mysql else sqlite_connection(self.database)

    def reopen(self):
        return Library(self.database, mysql=self.mysql, session_titles=self.session_titles)

    def session_metadata(self, recording_title, title_override=None):
        match = re.match(r"(?i)^(?:(?:DnD )?Session\s+|sesh\s*)(\d{1,4})\b", recording_title)
        match = match or re.match(r"(?i)^ep(\d{1,4})\s+Audio, Rec \(\d+\)$", recording_title)
        number = int(match[1]) if match else None
        title = self.session_titles.get(str(number))
        date_match = re.match(r"\s*-?\s*(\d{1,2})-(\d{1,2})-(\d{2})(?=$|[ ,])",
                              recording_title[match.end():]) if match else None
        recorded_on = None
        if date_match:
            month, day, year = map(int, date_match.groups())
            try:
                recorded_on = date(2000 + year, month, day).isoformat()
            except ValueError:
                pass
        return {"session_number": number, "session_title": title_override or title, "recorded_on": recorded_on,
                "title_override": title_override, "catalog_title": title}

    def sessions(self):
        with closing(self.connect()) as db:
            rows = [dict(row) for row in db.execute(
                """SELECT s.id,s.run_id,s.title,s.imported_at,s.segment_count,t.title AS title_override
                   FROM sessions s LEFT JOIN session_titles t ON t.session_id=s.id ORDER BY s.imported_at DESC,s.id"""
            )]
        for row in rows:
            row.update(self.session_metadata(row["title"], row["title_override"]))
        return sorted(rows, key=lambda row: row["session_number"] or 0, reverse=True)

    def search_transcripts(self, query):
        query = " ".join(query.split())
        if not 2 <= len(query) <= 160:
            raise PackageError("Enter between 2 and 160 characters to search.")
        pattern = re.compile(re.escape(query), re.IGNORECASE)
        results = []
        sessions = self.sessions()
        with closing(self.connect()) as db:
            for session in sessions:
                row = db.execute("SELECT transcript FROM sessions WHERE id=? AND run_id=?",
                                 (session["id"], session["run_id"])).fetchone()
                if row is None:
                    continue
                matches, count = [], 0
                for segment in json.loads(row["transcript"])["segments"]:
                    text = " ".join(segment["text"].split())
                    match = pattern.search(text)
                    if match is None:
                        continue
                    count += 1
                    if len(matches) == 3:
                        continue
                    start = max(0, match.start() - 80)
                    end = min(len(text), match.end() + 100)
                    matches.append({"id": segment["id"], "start_ms": segment["start_ms"],
                                    "before": ("…" if start else "") + text[start:match.start()],
                                    "match": match[0], "after": text[match.end():end] + ("…" if end < len(text) else "")})
                if count:
                    results.append({**session, "match_count": count, "matches": matches})
        return results

    def transcript(self, session_id, *, include_source=False):
        with closing(self.connect()) as db:
            db.execute("BEGIN")
            row = db.execute(
                """SELECT s.id,s.run_id,s.title,s.imported_at,s.manifest,s.transcript,t.title AS title_override
                   FROM sessions s LEFT JOIN session_titles t ON t.session_id=s.id WHERE s.id=?""", (session_id,)
            ).fetchone()
        if row is None:
            return None
        transcript = json.loads(row["transcript"])
        manifest = json.loads(row["manifest"])
        segments = [
            {field: segment.get(field) for field in ("id", "start_ms", "end_ms", "text")}
            for segment in transcript["segments"]
        ]
        result = {
            "id": row["id"], "run_id": row["run_id"], "title": row["title"], "imported_at": row["imported_at"],
            "language": transcript["language"], "model": manifest["model"], "segments": segments,
            "snapshot_version": sha256(json.dumps([row["run_id"], [], []]).encode()).hexdigest(),
        }
        result.update(self.session_metadata(row["title"], row["title_override"]))
        if include_source:
            result.update(canonical=transcript, manifest=manifest)
        return result

    def save_session_title(self, data):
        ident = require_id(data.get("session_id"))
        title, previous = validate_session_title(data.get("title")), data.get("previous")
        with closing(self.connect()) as db, db:
            session = db.execute("""SELECT s.title,t.title AS title_override FROM sessions s
                                    LEFT JOIN session_titles t ON t.session_id=s.id WHERE s.id=?""", (ident,)).fetchone()
            if session is None:
                raise Missing("This session is no longer in the library.")
            current = session["title_override"]
            if current != previous and current != title:
                raise Conflict("The title changed. Reopen the session and try again.")
            if title != current:
                if title is None:
                    db.execute("DELETE FROM session_titles WHERE session_id=?", (ident,))
                elif current is None:
                    db.execute("INSERT INTO session_titles (session_id,title) VALUES (?,?)", (ident,title))
                else:
                    db.execute("UPDATE session_titles SET title=? WHERE session_id=?", (title,ident))
        return self.session_metadata(session["title"], title)


    def session_source(self, session_id):
        require_id(session_id)
        with closing(self.connect()) as db:
            row = db.execute("SELECT source_sha256 FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if row is None:
            raise Missing("This session is no longer in the library.")
        return row["source_sha256"]

    def recording(self, session_id):
        with closing(self.connect()) as db:
            row = db.execute(
                """SELECT recordings.folder_id, recordings.filename FROM recordings
                   JOIN sessions ON source_sha256 = sha256 WHERE sessions.id = ?""", (session_id,),
            ).fetchone()
            return dict(row) if row else None

    def register_recording(self, digest, folder_id, filename):
        with closing(self.connect()) as db, db:
            self.record_audio(db, digest, folder_id, filename)

    @staticmethod
    def record_audio(db, digest, folder_id, filename):
        if db.execute("SELECT 1 FROM recordings WHERE sha256=?", (digest,)).fetchone():
            db.execute("UPDATE recordings SET folder_id=?, filename=? WHERE sha256=?", (folder_id, filename, digest))
        else:
            db.execute("INSERT INTO recordings VALUES (?, ?, ?)", (digest, folder_id, filename))

    @staticmethod
    def matching_session(db, manifest):
        rows = db.execute(
            """SELECT id, package_id, run_id, source_sha256, transcript_sha256, title FROM sessions
               WHERE id = ? OR package_id = ? OR run_id = ? OR source_sha256 = ?""",
            (manifest["session_id"], manifest["package_id"], manifest["run_id"], manifest["source_sha256"]),
        ).fetchall()
        if not rows:
            return {"status": "new"}
        row = rows[0]
        same_run = (
            len(rows) == 1
            and row["id"] == manifest["session_id"]
            and row["package_id"] == manifest["package_id"]
            and row["run_id"] == manifest["run_id"]
            and row["source_sha256"] == manifest["source_sha256"]
            and row["transcript_sha256"] == manifest["files"]["transcript.json"]
        )
        return {"status": "duplicate" if same_run else "conflict", "session_id": row["id"], "title": row["title"]}

    def save(self, manifest, transcript, title):
        with closing(self.connect()) as db, db:
            return self.save_in_transaction(db, manifest, transcript, title)

    def save_in_transaction(self, db, manifest, transcript, title, *, title_override=None):
        if manifest["campaign_id"] != self.campaign_id:
            raise PackageError("Package targets a different campaign.")
        result = self.matching_session(db, manifest)
        if result["status"] != "new":
            return result
        db.execute(
            "INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                manifest["session_id"], manifest["package_id"], manifest["run_id"],
                manifest["source_sha256"], manifest["files"]["transcript.json"], title,
                now(), len(transcript["segments"]), json.dumps(manifest, ensure_ascii=True),
                json.dumps(transcript, ensure_ascii=True),
            ),
        )
        if title_override:
            db.execute("INSERT INTO session_titles (session_id,title) VALUES (?,?)",
                       (manifest["session_id"], title_override))
        return {"status": "saved", "session_id": manifest["session_id"], "title": title}


class StenographerRuns:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()

    @staticmethod
    def read_run_file(directory, name, limit):
        path = directory / name
        if path.is_symlink() or not path.is_file():
            raise PackageError("This run is incomplete or unavailable.")
        with path.open("rb") as stream:
            content = stream.read(limit + 1)
        if len(content) > limit:
            raise PackageError("This run exceeds the import size limit.")
        return json.loads(content)

    def run_path(self, run_id):
        if not isinstance(run_id, str) or not run_id or run_id.startswith(".") or Path(run_id).name != run_id:
            raise PackageError("Invalid Stenographer run.")
        path = self.directory / run_id
        if path.is_symlink() or not path.is_dir():
            raise PackageError("This run is incomplete or unavailable.")
        return path

    def details(self, run_id):
        path = self.run_path(run_id)
        transcript = path / "transcript.json"
        if transcript.is_symlink() or not transcript.is_file():
            raise PackageError("This run is incomplete or unavailable.")
        run = self.read_run_file(path, "run.json", LIMITS["manifest.json"])
        if run["run_id"] != run_id:
            raise PackageError("The run ID does not match its folder.")
        return run

    def prepare(self, run_id, campaign_id, *, include_speakers=True):
        try:
            run = self.details(run_id)
            path = self.run_path(run_id)
            transcript = self.read_run_file(path, "transcript.json", LIMITS["transcript.json"])
            session_id = str(uuid5(UUID(campaign_id), run["source"]["sha256"]))
            manifest, normalized = normalize_run(
                campaign_id=campaign_id, session_id=session_id, run=run, transcript=transcript,
                include_speakers=include_speakers,
            )
            return manifest, normalized, run_title(run)
        except PackageError:
            raise
        except (OSError, ValueError, TypeError, KeyError, RecursionError) as error:
            raise PackageError("This run is incomplete or has invalid transcript data.") from error


def validate_session_title(title):
    if (not isinstance(title, str) or len(title) > 160 or
            any(unicodedata.category(char) in {"Cc", "Cs"} for char in title)):
        raise PackageError("Enter a single-line title up to 160 characters.")
    return title.strip() or None


def run_title(run):
    return (Path(run["source"]["filename"]).stem.strip() or "Untitled session")[:160]


class Conflict(ValueError):
    pass


class Missing(ValueError):
    pass


def now():
    return datetime.now(timezone.utc).isoformat()


def require_id(value):
    if not isinstance(value, str) or len(value) != 36:
        raise PackageError("Invalid record ID.")
    try:
        if str(UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise PackageError("Invalid record ID.")
