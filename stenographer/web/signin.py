"""Persistent, revocable browser sessions for the HTTPS-hosted library."""

from hashlib import sha256
from http.cookies import CookieError, SimpleCookie
import json
import os
from pathlib import Path
import secrets
import subprocess
from tempfile import NamedTemporaryFile
from threading import BoundedSemaphore, Lock
from time import time


COOKIE_NAME = "__Host-stenographer"
SESSION_SECONDS = 12 * 60 * 60


def read_private_json(path, default):
    try:
        with path.open(encoding="utf-8") as source:
            if os.fstat(source.fileno()).st_mode & 0o077:
                raise ValueError("Keep authentication state files private.")
            return json.load(source)
    except FileNotFoundError:
        return default


def write_private_json(path, data):
    target = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    name = Path(target.name)
    try:
        with target:
            json.dump(data, target, separators=(",", ":"))
            target.flush()
            os.fsync(target.fileno())
        name.replace(path)
    finally:
        name.unlink(missing_ok=True)


class SignIn:
    def __init__(self, password_file, session_file=None):
        self.password_file = password_file
        self.session_file = Path(session_file) if session_file else None
        self.sessions = read_private_json(self.session_file, {}) if self.session_file else {}
        self.lock = Lock()
        self.verifiers = BoundedSemaphore(2)

    def verify(self, username, password):
        if not self.verifiers.acquire(blocking=False):
            return False
        try:
            result = subprocess.run(
                ["htpasswd", "-vi", str(self.password_file), username],
                input=password.encode("utf-8") + b"\n", stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=5,
            )
            return result.returncode == 0
        except subprocess.TimeoutExpired:
            return False
        finally:
            self.verifiers.release()

    def replace(self, sessions):
        if self.session_file is not None:
            write_private_json(self.session_file, sessions)
        self.sessions = sessions

    def revoke_actor(self, username):
        with self.lock:
            self.replace({key: entry for key, entry in self.sessions.items() if entry[0] != username})

    @staticmethod
    def digest(token):
        return sha256(token.encode()).hexdigest() if token else None

    def start(self, username, previous):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = time()
            previous = self.digest(previous)
            sessions = {key: session for key, session in self.sessions.items()
                        if session[1] > now and key != previous}
            if len(sessions) >= 512:
                sessions.pop(next(iter(sessions)))
            sessions[self.digest(token)] = (username, now + SESSION_SECONDS)
            self.replace(sessions)
        return self.cookie(token, SESSION_SECONDS)

    def identity(self, token):
        with self.lock:
            session = self.sessions.get(self.digest(token))
            return session[0] if session and session[1] > time() else None

    def end(self, token):
        with self.lock:
            digest = self.digest(token)
            if digest in self.sessions:
                self.replace({key: entry for key, entry in self.sessions.items() if key != digest})
        return self.cookie("", 0)

    @staticmethod
    def token(headers):
        cookies = headers.get_all("Cookie") or ()
        if len(cookies) != 1 or len(cookies[0]) > 8192:
            return None
        try:
            cookie = SimpleCookie(cookies[0]).get(COOKIE_NAME)
        except CookieError:
            return None
        return cookie.value if cookie and len(cookie.value) == 43 else None

    @staticmethod
    def cookie(value, max_age):
        return f"{COOKIE_NAME}={value}; Path=/; Max-Age={max_age}; Secure; HttpOnly; SameSite=Lax"
