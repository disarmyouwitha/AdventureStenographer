"""Apply MySQL migrations and transfer a quiesced library without rewriting IDs."""

import argparse
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from uuid import uuid4

from .database import MySQL, sqlite_connection


MIGRATIONS = Path(__file__).with_name("migrations")
LIBRARY_TABLES = {
    "library_settings": "singleton", "sessions": "id", "session_trash": "id",
    "characters": "id", "character_assignments": "session_id, scope, target, revision",
    "recordings": "sha256",
    "jobs": "id", "job_transport": "job_id",
}


WORLD_TABLES = {
    "world_campaigns": "id", "world_sessions": "campaign_id, id", "world_entities": "campaign_id, id",
    "world_terms": "campaign_id, id", "world_speakers": "campaign_id, session_id, run_id, speaker_label",
    "world_events": "campaign_id, id", "world_event_revisions": "campaign_id, event_id, revision",
    "world_assertions": "campaign_id, id", "world_assertion_revisions": "campaign_id, assertion_id, revision",
    "world_runs": "campaign_id, id", "world_proposals": "campaign_id, id",
    "world_decisions": "campaign_id, proposal_id, revision", "world_evidence": "campaign_id, id",
}
AI_TABLES = {"ai_jobs": "id", "ai_editorial": "id", "ai_editorial_decisions": "suggestion_id, revision",
             "ai_attribution": "id"}
TRANSFER_TABLES = {
    **LIBRARY_TABLES, **WORLD_TABLES, **AI_TABLES, "campaign_members": "campaign_id, username",
    "dm_note_revisions": "campaign_id, session_id, revision", "session_titles": "session_id", "job_titles": "job_id",
    "job_auto_start": "job_id",
}


def ensure_sqlite_extensions(db):
    for filename in ("002_world.sql", "003_ai_jobs.sql", "004_membership.sql", "005_dm_notes.sql",
                     "006_ai_attribution.sql", "007_session_titles.sql", "008_job_auto_start.sql"):
        db.executescript((MIGRATIONS / filename).read_text(encoding="utf-8"))


def require_migrations(db):
    versions = {row["version"]: row["sha256"] for row in db.execute("SELECT version, sha256 FROM schema_migrations")}
    expected = {path.stem: sha256(path.read_bytes()).hexdigest() for path in MIGRATIONS.glob("[0-9]*.sql")}
    if versions != expected:
        raise ValueError("Apply the migrations for this release before opening the library.")


def migrate(mysql):
    with closing(mysql.connect()) as db:
        lock = "adventure:" + sha256(mysql.settings["database"].encode()).hexdigest()[:50]
        if db.execute("SELECT GET_LOCK(?, 15)", (lock,)).fetchone()[0] != 1:
            raise ValueError("Could not obtain the MySQL schema migration lock.")
        # MySQL DDL commits independently. Every statement is restartable and
        # the checksum is recorded only after the entire file has succeeded.
        db.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                      version VARCHAR(80) PRIMARY KEY, sha256 CHAR(64) NOT NULL)
                      ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin""")
        for path in sorted(MIGRATIONS.glob("[0-9]*.sql")):
            content = path.read_bytes()
            checksum = sha256(content).hexdigest()
            prior = db.execute("SELECT sha256 FROM schema_migrations WHERE version=?", (path.stem,)).fetchone()
            if prior:
                if prior[0] != checksum:
                    raise ValueError(f"Applied migration {path.stem} has changed.")
                continue
            for statement in content.decode().split(";"):
                if statement.strip():
                    sql = statement.strip()
                    if sql.startswith("CREATE TABLE"):
                        sql += " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin"
                    db.execute(sql)
            db.execute("INSERT INTO schema_migrations VALUES (?, ?)", (path.stem, checksum))
            db.db.commit()


def backup_sqlite(source, target):
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with closing(open_snapshot(source)) as db, closing(sqlite3.connect(target)) as destination:
            db.backup(destination)
            check_sqlite(destination)
    except BaseException:
        target.unlink()
        raise


def open_snapshot(path):
    db = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    return db


def check_sqlite(db):
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("SQLite integrity or foreign key checks failed.")


def table_names(db, mysql):
    if mysql:
        query = "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE'"
    else:
        query = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    return {row[0] for row in db.execute(query)}


def rows(db, table, key):
    # The legacy transcript fields can exceed 32 MB per row. Keep copy and
    # verification memory independent of the number of sessions.
    offset = 0
    page_size = 1 if table in {"sessions", "session_trash", "ai_jobs"} else 128
    while True:
        batch = db.execute(f"SELECT * FROM {table} ORDER BY {key} LIMIT ? OFFSET ?", (page_size, offset)).fetchall()
        if not batch:
            return
        yield from (dict(row) for row in batch)
        offset += len(batch)


def digest(data):
    checksum = sha256()
    count = 0
    for row in data:
        checksum.update(json.dumps(row, sort_keys=True, ensure_ascii=True, allow_nan=False).encode() + b"\n")
        count += 1
    return count, checksum.digest()


def copy_library(source, target, *, source_mysql=False, target_mysql=False):
    """Copy to an empty schema and compare every value before committing."""
    names = table_names(source, source_mysql) - {"schema_migrations"}
    if "dialogue_revisions" in names:
        if source.execute("SELECT 1 FROM dialogue_revisions LIMIT 1").fetchone():
            raise ValueError("The source contains retired dialogue revisions. Archive them before importing.")
        names.remove("dialogue_revisions")
    required = set(LIBRARY_TABLES) - {"jobs", "job_transport"}
    if names - TRANSFER_TABLES.keys() or required - names:
        raise ValueError("Source tables do not match a supported library schema.")
    target.execute("START TRANSACTION" if target_mysql else "BEGIN IMMEDIATE")
    for table in TRANSFER_TABLES:
        if target.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
            raise ValueError("The destination library must be empty.")
    if "library_settings" not in names or source.execute("SELECT singleton FROM library_settings WHERE singleton=1").fetchone() is None:
        raise ValueError("No campaign identity was found in the source.")
    counts = {}
    for table, key in TRANSFER_TABLES.items():
        counts[table] = 0
        if table not in names:
            continue
        if table == "world_entities":
            key = "CASE WHEN player_id IS NULL THEN 0 ELSE 1 END, " + key
        layout = [column[0] for column in target.execute(f"SELECT * FROM {table} LIMIT 0").description]
        for row in rows(source, table, key):
            if list(row) != layout:
                raise ValueError(f"Column layout differs for {table}.")
            columns = ", ".join(layout)
            placeholders = ", ".join("?" for _ in row)
            target.execute(f"INSERT INTO {table} ({columns}) VALUES ({placeholders})", tuple(row.values()))
        before = digest(rows(source, table, key))
        after = digest(rows(target, table, key))
        if before != after:
            raise ValueError(f"Row verification failed for {table}.")
        counts[table] = before[0]
    return counts


def import_sqlite(path, mysql):
    with closing(open_snapshot(path)) as source, closing(mysql.connect()) as target:
        source.execute("BEGIN")
        check_sqlite(source)
        counts = copy_library(source, target, target_mysql=True)
        target.db.commit()
        return counts


def export_sqlite(mysql, path):
    # Build the empty legacy schema before copying, without retaining its
    # automatically generated campaign identity.
    from ..web.library import Library
    from ..web.jobs import Jobs
    from tempfile import TemporaryDirectory

    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        library = Library(path)
        with TemporaryDirectory() as directory:
            Jobs(library, directory)
        with closing(sqlite_connection(path)) as target, target:
            target.execute("DELETE FROM library_settings")
        with closing(mysql.connect()) as source, closing(sqlite_connection(path)) as target:
            source.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT")
            counts = copy_library(source, target, source_mysql=True)
            check_sqlite(target)
            target.commit()
            return counts
    except BaseException:
        path.unlink()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    for operation in ("migrate", "initialize", "import-sqlite", "export-sqlite"):
        command = actions.add_parser(operation)
        command.add_argument("mysql_config", type=Path)
        if operation.endswith("-sqlite"):
            command.add_argument("sqlite", type=Path)
    command = actions.add_parser("backup-sqlite")
    command.add_argument("source", type=Path)
    command.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.action == "backup-sqlite":
        backup_sqlite(args.source, args.destination)
        return
    mysql = MySQL.from_file(args.mysql_config)
    if args.action == "migrate":
        migrate(mysql)
    elif args.action == "initialize":
        with closing(mysql.connect()) as db:
            db.execute("INSERT INTO library_settings VALUES (1, ?)", (str(uuid4()),))
            db.db.commit()
    elif args.action == "import-sqlite":
        print(json.dumps(import_sqlite(args.sqlite, mysql)))
    else:
        print(json.dumps(export_sqlite(mysql, args.sqlite)))


if __name__ == "__main__":
    main()
