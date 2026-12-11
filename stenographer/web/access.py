"""Campaign membership for a trusted, authenticated reverse-proxy identity."""

import argparse
from contextlib import closing
import json
import re
from pathlib import Path

from .library import Library, Missing, now
from ..contracts.session_package import PackageError
from ..persistence.database import MySQL


ROLES = {"admin", "dm", "member"}
USERNAME = re.compile(r"[A-Za-z0-9_.@-]{1,64}")


def valid_username(value):
    return isinstance(value, str) and USERNAME.fullmatch(value) is not None


class Membership:
    def __init__(self, library):
        self.library = library

    def role(self, actor):
        if not valid_username(actor) or actor.casefold() == "public":
            return None
        with closing(self.library.connect()) as db:
            row = db.execute("""SELECT role FROM campaign_members WHERE campaign_id=? AND username=? AND active=1""",
                             (self.library.campaign_id, actor)).fetchone()
            return row["role"] if row else None

    def grant(self, username, role):
        if not valid_username(username) or username.casefold() == "public" or role not in ROLES:
            raise PackageError("Choose a supported role and a named proxy account.")
        key = (self.library.campaign_id, username)
        with closing(self.library.connect()) as db, db:
            if db.execute("SELECT 1 FROM campaign_members WHERE campaign_id=? AND username=?", key).fetchone():
                db.execute("UPDATE campaign_members SET role=?, active=1, changed_at=? WHERE campaign_id=? AND username=?",
                           (role, now(), *key))
            else:
                db.execute("INSERT INTO campaign_members VALUES (?, ?, ?, 1, ?)", (*key, role, now()))

    def revoke(self, username):
        if not valid_username(username):
            raise PackageError("Select a valid proxy account.")
        with closing(self.library.connect()) as db, db:
            update = db.execute("""UPDATE campaign_members SET active=0, changed_at=?
                                   WHERE campaign_id=? AND username=?""",
                                (now(), self.library.campaign_id, username))
            if update.rowcount != 1:
                raise Missing("This campaign member was not found.")

    def members(self):
        with closing(self.library.connect()) as db:
            return [dict(row) for row in db.execute(
                """SELECT username, role, active, changed_at FROM campaign_members WHERE campaign_id=?
                   ORDER BY lower(username), username""", (self.library.campaign_id,))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--mysql-config", type=Path)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("list")
    grant = actions.add_parser("grant")
    grant.add_argument("username")
    grant.add_argument("role", choices=sorted(ROLES))
    revoke = actions.add_parser("revoke")
    revoke.add_argument("username")
    args = parser.parse_args()
    path = args.data_dir.expanduser() / "library.sqlite3"
    if args.mysql_config is None and not path.is_file():
        parser.error("Select an existing library directory.")
    mysql = MySQL.from_file(args.mysql_config) if args.mysql_config else None
    membership = Membership(Library(path, mysql=mysql))
    try:
        if args.action == "grant":
            membership.grant(args.username, args.role)
        elif args.action == "revoke":
            membership.revoke(args.username)
        else:
            print(json.dumps(membership.members(), indent=2))
    except (PackageError, Missing) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
