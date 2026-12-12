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

from ..world.evidence import flag_source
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
                CREATE TABLE IF NOT EXISTS dialogue_revisions (
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    segment_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    changed_at TEXT NOT NULL,
                    actor TEXT NOT NULL,
                    PRIMARY KEY (session_id, segment_id, revision)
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
                edits = self._latest_dialogue_edits(db, session["id"])
                matches, count = [], 0
                for segment in json.loads(row["transcript"])["segments"]:
                    edit = edits.get(segment["id"])
                    text = " ".join((edit["text"] if edit else segment["text"]).split())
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
            assignments, edits = self._latest_transcript_changes(db, session_id)
            players = {} if row is None else {entry["speaker_label"]: entry["name"] for entry in db.execute(
                """SELECT s.speaker_label, e.name FROM world_speakers s JOIN world_entities e
                   ON s.campaign_id=e.campaign_id AND s.player_id=e.id
                   WHERE s.campaign_id=? AND s.session_id=? AND s.run_id=?""",
                (self.campaign_id, session_id, row["run_id"]))}
        if row is None:
            return None
        transcript = json.loads(row["transcript"])
        manifest = json.loads(row["manifest"])
        segments = [
            {field: segment.get(field) for field in ("id", "start_ms", "end_ms", "text", "speaker")}
            for segment in transcript["segments"]
        ]
        for segment in segments:
            edit = edits.get(segment["id"])
            if edit is not None:
                segment.update(original_text=segment["text"], text=edit["text"], revision=edit["revision"])
        result = {
            "id": row["id"], "run_id": row["run_id"], "title": row["title"], "imported_at": row["imported_at"],
            "language": transcript["language"], "model": manifest["model"], "segments": segments,
            "assignments": assignments, "speaker_players": players,
            "snapshot_version": self._snapshot_version(row["run_id"], assignments, edits),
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


    @staticmethod
    def _latest_transcript_changes(db, session_id):
        assignments = [dict(a) for a in db.execute(
            """SELECT a.scope, a.target, a.character_id, a.revision
               FROM character_assignments a WHERE a.session_id = ? AND a.revision = (
                   SELECT max(b.revision) FROM character_assignments b
                   WHERE b.session_id = a.session_id AND b.scope = a.scope AND b.target = a.target
               )""", (session_id,),
        )]
        return assignments, Library._latest_dialogue_edits(db, session_id)

    @staticmethod
    def _latest_dialogue_edits(db, session_id):
        return {edit["segment_id"]: edit for edit in db.execute(
            """SELECT r.segment_id, r.revision, r.text FROM dialogue_revisions r
               JOIN (SELECT segment_id, max(revision) AS revision FROM dialogue_revisions
                     WHERE session_id = ? GROUP BY segment_id) latest
               ON r.segment_id = latest.segment_id AND r.revision = latest.revision WHERE r.session_id = ?""",
            (session_id, session_id),
        )}

    @staticmethod
    def _snapshot_version(run_id, assignments, edits):
        assignments = sorted((row["scope"], row["target"], row["revision"]) for row in assignments)
        lines = sorted((ident, row["revision"]) for ident, row in edits.items())
        return sha256(json.dumps([run_id, assignments, lines], ensure_ascii=True).encode()).hexdigest()

    def transcript_version(self, db, session_id):
        source = db.execute("SELECT run_id FROM sessions WHERE id=?", (session_id,)).fetchone()
        if source is None:
            raise Missing("This transcript is unavailable.")
        changes = self._latest_transcript_changes(db, session_id)
        return self._snapshot_version(source["run_id"], *changes)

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
    def original_segment(db, session_id, segment_id, run_id=None):
        session = db.execute("SELECT run_id, transcript FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if session is not None:
            if run_id is not None and session["run_id"] != run_id:
                raise Conflict("The session has a different transcription run. Reopen it before editing.")
            for segment in json.loads(session["transcript"])["segments"]:
                if segment["id"] == segment_id:
                    return segment
        raise Missing("This transcript line is no longer available.")

    def segment_history(self, session_id, segment_id):
        require_id(session_id)
        require_id(segment_id)
        with closing(self.connect()) as db:
            db.execute("BEGIN")
            original = self.original_segment(db, session_id, segment_id)
            revisions = [dict(row) for row in db.execute(
                """SELECT revision, text, changed_at, actor FROM dialogue_revisions
                   WHERE session_id = ? AND segment_id = ? ORDER BY revision DESC""", (session_id, segment_id),
            )]
        return {"original": original["text"], "revisions": revisions}

    def revise_dialogue(self, data, *, actor="Local editor"):
        with closing(self.connect()) as db, db:
            return self.revise_dialogue_in_transaction(db, data, actor=actor)

    def revise_dialogue_in_transaction(self, db, data, *, actor, original_text=None):
        session_id = require_id(data.get("session_id"))
        segment_id = require_id(data.get("segment_id"))
        revision = required_revision(data)
        text = data.get("text")
        run_id = data.get("run_id")
        if not isinstance(run_id, str) or not run_id:
            raise PackageError("Reopen the transcription run before editing.")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 10000 or "\0" in text:
            raise PackageError("Enter dialogue between 1 and 10,000 characters.")
        text = text.strip()
        original = (self.original_segment(db, session_id, segment_id, run_id)["text"]
                    if original_text is None else original_text)
        current = db.execute("""SELECT revision, text FROM dialogue_revisions WHERE session_id = ? AND segment_id = ?
                                ORDER BY revision DESC LIMIT 1""", (session_id, segment_id)).fetchone()
        latest_revision = current["revision"] if current else 0
        if revision != latest_revision:
            raise Conflict("This line changed while you were editing. Reload the line to review the latest version.")
        prior_text = current["text"] if current else original
        if text != prior_text.strip():
            latest_revision += 1
            db.execute("INSERT INTO dialogue_revisions VALUES (?, ?, ?, ?, ?, ?)",
                       (session_id, segment_id, latest_revision, text, now(), actor))
            flag_source(db, self.campaign_id, session_id, [segment_id])
        else:
            text = prior_text
        return {"id": segment_id, "text": text, "revision": latest_revision, "original_text": original}

    def trash(self):
        with closing(self.connect()) as db:
            return [dict(row) for row in db.execute(
                "SELECT id, title, trashed_at FROM session_trash ORDER BY trashed_at DESC"
            )]

    def move_to_trash(self, session_id):
        with closing(self.connect()) as db, db:
            session = db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if session is None:
                raise Missing("This session is no longer in the library.")
            assignments = db.execute("SELECT * FROM character_assignments WHERE session_id = ?", (session_id,))
            trash_id = str(uuid4())
            snapshot = dict(session)
            title = db.execute("SELECT title FROM session_titles WHERE session_id=?", (session_id,)).fetchone()
            if title:
                snapshot["title_override"] = title["title"]
            snapshot["dialogue_revisions"] = [dict(row) for row in db.execute(
                "SELECT * FROM dialogue_revisions WHERE session_id = ?", (session_id,),
            )]
            db.execute("INSERT INTO session_trash VALUES (?, ?, ?, ?, ?)", (
                trash_id, session["title"], now(), json.dumps(snapshot),
                json.dumps([dict(assignment) for assignment in assignments]),
            ))
            flag_source(db, self.campaign_id, session_id)
            db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        return {"trash_id": trash_id}

    def restore(self, trash_id):
        with closing(self.connect()) as db, db:
            row = db.execute("SELECT * FROM session_trash WHERE id = ?", (trash_id,)).fetchone()
            if row is None:
                raise Missing("This session is no longer in Trash.")
            session = json.loads(row["snapshot"])
            if self.matching_session(db, json.loads(session["manifest"]))["status"] != "new":
                raise Conflict("Move the active copy to Trash before restoring this version.")
            fields = ("id", "package_id", "run_id", "source_sha256", "transcript_sha256", "title",
                      "imported_at", "segment_count", "manifest", "transcript")
            db.execute("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       tuple(session[field] for field in fields))
            if session.get("title_override"):
                db.execute("INSERT INTO session_titles (session_id,title) VALUES (?,?)",
                           (session["id"], session["title_override"]))
            fields = ("session_id", "scope", "target", "revision", "character_id", "changed_at")
            db.executemany("INSERT INTO character_assignments VALUES (?, ?, ?, ?, ?, ?)",
                           [tuple(row[field] for field in fields) for row in json.loads(row["assignments"])])
            fields = ("session_id", "segment_id", "revision", "text", "changed_at", "actor")
            db.executemany("INSERT INTO dialogue_revisions VALUES (?, ?, ?, ?, ?, ?)",
                           [tuple(row[field] for field in fields) for row in session.get("dialogue_revisions", [])])
            db.execute("DELETE FROM session_trash WHERE id = ?", (trash_id,))
        return {"session_id": session["id"]}

    def characters(self):
        with closing(self.connect()) as db:
            return [dict(row) for row in db.execute("SELECT * FROM characters ORDER BY lower(name), id")]

    def save_character(self, data):
        name = data.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
            raise PackageError("Enter a character name between 1 and 120 characters.")
        name = name.strip()
        character_id = data.get("id")
        with closing(self.connect()) as db, db:
            if character_id is None:
                character_id = str(uuid4())
                db.execute("INSERT INTO characters (id, name) VALUES (?, ?)", (character_id, name))
            else:
                require_id(character_id)
                revision = required_revision(data)
                updated = db.execute(
                    "UPDATE characters SET name = ?, revision = revision + 1 WHERE id = ? AND revision = ?",
                    (name, character_id, revision),
                )
                if updated.rowcount != 1:
                    raise Conflict("This character changed. Refresh and try again.")
            return dict(db.execute("SELECT * FROM characters WHERE id = ?", (character_id,)).fetchone())

    def assign_character(self, data):
        with closing(self.connect()) as db, db:
            return self.assign_character_in_transaction(db, data)

    def assign_character_in_transaction(self, db, data):
        session_id = require_id(data.get("session_id"))
        scope, target, character_id = data.get("scope"), data.get("target"), data.get("character_id")
        if scope not in ("segment", "speaker") or not isinstance(target, str) or not target or len(target) > 512:
            raise PackageError("Choose a transcript line or detected speaker.")
        if character_id is not None:
            require_id(character_id)
        revision = required_revision(data)
        row = db.execute("SELECT transcript FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if row is None:
            raise Missing("This session is no longer in the library.")
        field = "id" if scope == "segment" else "speaker"
        affected = [s["id"] for s in json.loads(row["transcript"])["segments"] if s.get(field) == target]
        if not affected:
            raise PackageError("This line or speaker does not belong to the session.")
        if character_id and not db.execute("SELECT 1 FROM characters WHERE id = ?", (character_id,)).fetchone():
            raise PackageError("This character is unavailable.")
        current = db.execute(
            "SELECT COALESCE(max(revision), 0) FROM character_assignments WHERE session_id = ? AND scope = ? AND target = ?",
            (session_id, scope, target),
        ).fetchone()[0]
        if current != revision:
            raise Conflict("This assignment changed. Reopen the session and try again.")
        db.execute("INSERT INTO character_assignments VALUES (?, ?, ?, ?, ?, ?)",
                   (session_id, scope, target, current + 1, character_id, now()))
        flag_source(db, self.campaign_id, session_id, affected)

        return {"scope": scope, "target": target, "character_id": character_id, "revision": current + 1}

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


def required_revision(data):
    value = data.get("revision")
    if type(value) is not int or not 0 <= value < 2**31:
        raise PackageError("Invalid revision.")
    return value
