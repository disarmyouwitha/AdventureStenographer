"""Apply MySQL schema migrations and initialize a campaign library."""

import argparse
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

from .database import DatabaseError, MySQL


MIGRATIONS = Path(__file__).with_name("migrations")


def require_migrations(db):
    versions = {row["version"]: row["sha256"] for row in db.execute("SELECT version, sha256 FROM schema_migrations")}
    expected = {path.stem: sha256(path.read_bytes()).hexdigest() for path in MIGRATIONS.glob("[0-9]*.sql")}
    if versions != expected:
        raise ValueError("Apply the migrations for this release before opening the library.")


def migrate(mysql):
    with closing(mysql.connect()) as db:
        lock = "adventure:" + sha256(mysql.settings["database"].encode()).hexdigest()[:50]
        if db.execute("SELECT GET_LOCK(%s, 15) AS acquired", (lock,)).fetchone()["acquired"] != 1:
            raise ValueError("Could not obtain the MySQL schema migration lock.")
        # MySQL DDL commits independently. Every statement is restartable and
        # the checksum is recorded only after the entire file has succeeded.
        db.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                      version VARCHAR(80) PRIMARY KEY, sha256 CHAR(64) NOT NULL)
                      ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin""")
        for path in sorted(MIGRATIONS.glob("[0-9]*.sql")):
            content = path.read_bytes()
            checksum = sha256(content).hexdigest()
            prior = db.execute("SELECT sha256 FROM schema_migrations WHERE version=%s", (path.stem,)).fetchone()
            if prior:
                if prior["sha256"] != checksum:
                    raise ValueError(f"Applied migration {path.stem} has changed.")
                continue
            for statement in content.decode().split(";"):
                if statement.strip():
                    sql = statement.strip()
                    if sql.startswith("CREATE TABLE"):
                        sql += " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin"
                    db.execute(sql)
            db.execute("INSERT INTO schema_migrations VALUES (%s, %s)", (path.stem, checksum))
            db.db.commit()


def initialize(mysql):
    with closing(mysql.connect()) as db:
        require_migrations(db)
        db.execute("INSERT INTO library_settings VALUES (1, %s)", (str(uuid4()),))
        db.db.commit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("migrate", "initialize"))
    parser.add_argument("mysql_config", type=Path)
    args = parser.parse_args()
    try:
        mysql = MySQL.from_file(args.mysql_config)
        operation = migrate if args.action == "migrate" else initialize
        operation(mysql)
    except (DatabaseError, ImportError, OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
