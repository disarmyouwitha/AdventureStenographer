"""Short-lived browser sessions for the HTTPS-hosted library."""

from http.cookies import CookieError, SimpleCookie
import secrets
import subprocess
from threading import BoundedSemaphore, Lock
from time import monotonic


COOKIE_NAME = "__Host-stenographer"
SESSION_SECONDS = 12 * 60 * 60


class SignIn:
    def __init__(self, password_file):
        self.password_file = password_file
        self.sessions = {}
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

    def start(self, username, previous):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = monotonic()
            self.sessions = {key: session for key, session in self.sessions.items()
                             if session[1] > now and key != previous}
            if len(self.sessions) >= 512:
                self.sessions.pop(next(iter(self.sessions)))
            self.sessions[token] = (username, now + SESSION_SECONDS)
        return self.cookie(token, SESSION_SECONDS)

    def identity(self, token):
        with self.lock:
            session = self.sessions.get(token)
            return session[0] if session and session[1] > monotonic() else None

    def end(self, token):
        with self.lock:
            self.sessions.pop(token, None)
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
