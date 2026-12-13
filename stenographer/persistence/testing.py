"""Shared fixture for tests that exercise a disposable MySQL library."""

from contextlib import closing
import os

from .database import MySQL
from .migrate import initialize, require_migrations


TABLES = (
    "job_auto_start", "job_titles", "job_transport", "jobs", "recordings",
    "session_titles", "campaign_reviews", "sessions", "campaign_members", "library_settings",
)


def rehearsal_database(test):
    config = os.environ.get("STENOGRAPHER_MYSQL_TEST_CONFIG")
    if not config:
        test.skipTest("set STENOGRAPHER_MYSQL_TEST_CONFIG for MySQL integration tests")
    mysql = MySQL.from_file(config)
    if not mysql.settings["database"].endswith("_rehearsal"):
        raise ValueError("Integration tests require a dedicated schema ending in _rehearsal.")
    with closing(mysql.connect()) as db:
        require_migrations(db)
        if any(db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() for table in TABLES):
            raise ValueError("The rehearsal library must be empty before testing.")

    def clear():
        with closing(mysql.connect()) as db, db:
            for table in TABLES:
                db.execute(f"DELETE FROM {table}")

    initialize(mysql)
    test.addCleanup(clear)
    return mysql
