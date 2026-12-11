"""Preview or apply an authorized transcript-only Adventure package."""

import argparse
from contextlib import closing
import json
from pathlib import Path
from uuid import uuid4

from .library import Library
from ..contracts.session_package import PackageError, read_package
from ..persistence.database import DatabaseError, MySQL
from ..persistence.migrate import open_snapshot, require_migrations


def _campaign_id(db, mysql):
    if mysql:
        require_migrations(db)
    row = db.execute("SELECT campaign_id FROM library_settings WHERE singleton=1").fetchone()
    if row is None:
        raise PackageError("Select an initialized transcript library.")
    return row["campaign_id"]


def preview_package(path, package, *, mysql=None, session_id=None):
    connection = mysql.connect() if mysql else open_snapshot(path)
    with closing(connection) as db:
        campaign_id = _campaign_id(db, mysql)
        manifest, transcript = read_package(package, campaign_id=campaign_id, session_id=session_id)
        match = Library.matching_session(db, manifest)
    return {
        **match,
        "target_session_id": manifest["session_id"], "campaign_id": manifest["campaign_id"],
        "run_id": manifest["run_id"], "segment_count": len(transcript["segments"]),
    }, manifest, transcript


def apply_package(path, package, title, *, mysql=None, session_id=None):
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 160 or "\0" in title:
        raise PackageError("Enter a session title between 1 and 160 characters.")
    _, manifest, transcript = preview_package(path, package, mysql=mysql, session_id=session_id)
    library = Library(path, mysql=mysql)
    return library.save(manifest, transcript, title.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--mysql-config", type=Path)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("target", help="Print the existing campaign ID and a new session ID.")
    for command in ("preview", "save"):
        item = actions.add_parser(command)
        item.add_argument("package", type=Path)
        item.add_argument("--session-id", help="Require the package's exact target session.")
        if command == "save":
            item.add_argument("--title", required=True)
    args = parser.parse_args()
    path = args.data_dir.expanduser() / "library.sqlite3"
    if args.mysql_config is None and not path.is_file():
        parser.error("Select an existing transcript library.")
    try:
        mysql = MySQL.from_file(args.mysql_config) if args.mysql_config else None
        if args.action == "target":
            with closing(mysql.connect() if mysql else open_snapshot(path)) as db:
                campaign_id = _campaign_id(db, mysql)
            result = {"campaign_id": campaign_id, "session_id": str(uuid4())}
        elif args.action == "preview":
            result, _, _ = preview_package(path, args.package, mysql=mysql, session_id=args.session_id)
        else:
            result = apply_package(path, args.package, args.title, mysql=mysql, session_id=args.session_id)
    except (DatabaseError, ImportError, OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result))
    if args.action == "save" and result["status"] == "conflict":
        parser.exit(1)


if __name__ == "__main__":
    main()
