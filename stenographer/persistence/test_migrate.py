"""Exercise MySQL setup and idempotent schema checks on a rehearsal database."""

from contextlib import closing
import unittest

from .database import DatabaseError
from .migrate import initialize, migrate, require_migrations
from .testing import rehearsal_database


class MigrationTests(unittest.TestCase):
    def test_migrations_and_campaign_setup(self):
        mysql = rehearsal_database(self)
        migrate(mysql)
        with closing(mysql.connect()) as db:
            require_migrations(db)
            campaign_id = db.execute("SELECT campaign_id FROM library_settings WHERE singleton=1").fetchone()["campaign_id"]
        with self.assertRaises(DatabaseError):
            initialize(mysql)
        with closing(mysql.connect()) as db:
            self.assertEqual(db.execute("SELECT campaign_id FROM library_settings").fetchone()["campaign_id"], campaign_id)
