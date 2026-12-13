"""Preview or apply an authorized transcript-only Adventure package."""

import argparse
from contextlib import closing
import json
from pathlib import Path
from uuid import uuid4

from .library import Library
from ..contracts.session_package import PackageError, read_package
from ..persistence.database import DatabaseError, MySQL


def preview_package(library, package, *, session_id=None):
    with closing(library.connect()) as db:
        manifest, transcript = read_package(package, campaign_id=library.campaign_id, session_id=session_id)
        match = library.matching_session(db, manifest)
    return {
        **match,
        "target_session_id": manifest["session_id"], "campaign_id": manifest["campaign_id"],
        "run_id": manifest["run_id"], "segment_count": len(transcript["segments"]),
    }, manifest, transcript


def apply_package(library, package, title, *, session_id=None):
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 160 or "\0" in title:
        raise PackageError("Enter a session title between 1 and 160 characters.")
    _, manifest, transcript = preview_package(library, package, session_id=session_id)
    return library.save(manifest, transcript, title.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mysql-config", type=Path, required=True)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("target", help="Print the existing campaign ID and a new session ID.")
    for command in ("preview", "save"):
        item = actions.add_parser(command)
        item.add_argument("package", type=Path)
        item.add_argument("--session-id", help="Require the package's exact target session.")
        if command == "save":
            item.add_argument("--title", required=True)
    args = parser.parse_args()
    try:
        library = Library(MySQL.from_file(args.mysql_config))
        if args.action == "target":
            result = {"campaign_id": library.campaign_id, "session_id": str(uuid4())}
        elif args.action == "preview":
            result, _, _ = preview_package(library, args.package, session_id=args.session_id)
        else:
            result = apply_package(library, args.package, args.title, session_id=args.session_id)
    except (DatabaseError, ImportError, OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result))
    if args.action == "save" and result["status"] == "conflict":
        parser.exit(1)


if __name__ == "__main__":
    main()
