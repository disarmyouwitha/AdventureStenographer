"""MySQL connections shared by the library and worker queue."""

import json
from pathlib import Path


class DatabaseError(Exception):
    """A database operation failed without exposing connection details."""


class MySQL:
    def __init__(self, settings):
        self.settings = settings

    @classmethod
    def from_file(cls, path):
        path = Path(path).expanduser()
        if path.stat().st_mode & 0o077:
            raise ValueError("The MySQL settings file must be private (mode 0600).")
        settings = json.loads(path.read_text(encoding="utf-8"))
        required = {"unix_socket", "database", "user", "password"}
        if not isinstance(settings, dict) or set(settings) != required or any(
                not isinstance(value, str) or not value for value in settings.values()):
            raise ValueError("MySQL settings require unix_socket, database, user and password.")
        return cls(settings)

    def connect(self):
        import pymysql

        try:
            connection = pymysql.connect(
                **self.settings, charset="utf8mb4", autocommit=False, cursorclass=pymysql.cursors.DictCursor,
                connect_timeout=5, read_timeout=30, write_timeout=30,
                init_command="SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
            )
        except pymysql.MySQLError as error:
            raise DatabaseError("Could not connect to MySQL.") from error
        return MySQLConnection(connection, pymysql.MySQLError)


class MySQLConnection:
    def __init__(self, db, driver_error):
        self.db = db
        self.driver_error = driver_error

    def execute(self, sql, params=()):
        cursor = self.db.cursor()
        try:
            cursor.execute(sql, params or None)
        except self.driver_error as error:
            cursor.close()
            raise DatabaseError("MySQL operation failed.") from error
        return cursor

    def __enter__(self):
        # Serialize writers on the campaign row before reading job state.
        self.execute("START TRANSACTION")
        try:
            if self.execute("SELECT singleton FROM library_settings WHERE singleton=1 FOR UPDATE").fetchone() is None:
                raise DatabaseError("Initialize the MySQL library before writing.")
        except BaseException:
            self.db.rollback()
            raise
        return self

    def __exit__(self, exc_type, exc, traceback):
        try:
            if exc_type is None:
                self.db.commit()
            else:
                self.db.rollback()
        except self.driver_error as error:
            raise DatabaseError("MySQL transaction could not finish.") from error

    def close(self):
        self.db.close()
