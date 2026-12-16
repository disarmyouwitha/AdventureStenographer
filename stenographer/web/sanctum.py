"""One-use invitations and local credentials for DM Sanctum."""

import argparse
from hashlib import sha256, scrypt
from hmac import compare_digest
from pathlib import Path
import re
import secrets
from threading import BoundedSemaphore, Lock
from time import time

from ..contracts.session_package import PackageError
from .access import valid_username
from .library import Conflict, Missing
from .signin import SignIn, read_private_json, write_private_json


ROLES = {"dm", "player"}
BUILTINS = {"admin": "dm", "player": "player"}
INVITE_SECONDS = 24 * 60 * 60


def digest(token):
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise Missing("This invite is invalid or has expired.")
    return sha256(token.encode()).hexdigest()


def password_hash(password, salt):
    return scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=2).hex()


class SanctumAccounts:
    def __init__(self, path):
        self.path = path
        self.state = read_private_json(path, {"accounts": {}, "invites": {}})
        self.lock = Lock()
        self.verifiers = BoundedSemaphore(2)

    def role(self, user):
        with self.lock:
            return BUILTINS.get(user) or self.state["accounts"].get(user, {}).get("role")

    def owner(self, user):
        role = self.role(user)
        return {"dm": "admin", "player": "player"}.get(role)

    def replace(self, accounts, invites):
        updated = {"accounts": accounts, "invites": invites}
        write_private_json(self.path, updated)
        self.state = updated

    def verify(self, user, password):
        with self.lock:
            entry = self.state["accounts"].get(user)
        if entry is None or not self.verifiers.acquire(blocking=False):
            return False
        try:
            return compare_digest(entry["hash"], password_hash(password, bytes.fromhex(entry["salt"])))
        finally:
            self.verifiers.release()

    def invite(self):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = time()
            invites = {key: value for key, value in self.state["invites"].items() if value["expiry"] > now}
            if len(invites) >= 100:
                raise Conflict("Too many pending invitations.")
            invites[digest(token)] = {"expiry": now + INVITE_SECONDS}
            self.replace(self.state["accounts"], invites)
        return token

    def join(self, token, user, password, confirmation):
        if not valid_username(user) or user in BUILTINS or user == "public":
            raise PackageError("Choose a different username.")
        if not password:
            raise PackageError("Enter a password.")
        if password != confirmation:
            raise PackageError("Passwords do not match.")
        key = digest(token)
        with self.lock:
            record = self.state["invites"].get(key)
            if not record or record["expiry"] <= time():
                raise Missing("This invite is invalid or has expired.")
            accounts = self.state["accounts"].copy()
            if user in accounts:
                raise Conflict("This username is already taken.")
            salt = secrets.token_bytes(16)
            accounts[user] = {"role": "player", "salt": salt.hex(), "hash": password_hash(password, salt)}
            invites = self.state["invites"].copy()
            del invites[key]
            self.replace(accounts, invites)

    def users(self):
        with self.lock:
            return [{"username": name, "role": entry["role"]}
                    for name, entry in sorted(self.state["accounts"].items())]

    def set_role(self, user, role):
        if not isinstance(user, str) or not isinstance(role, str) or role not in ROLES:
            raise PackageError("Choose an invited account and a supported role.")
        with self.lock:
            if user not in self.state["accounts"]:
                raise Missing("This invited account was not found.")
            accounts = self.state["accounts"].copy()
            accounts[user] = accounts[user] | {"role": role}
            self.replace(accounts, self.state["invites"])


def main():
    parser = argparse.ArgumentParser(description="Update an invited account while the web service is stopped.")
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("username")
    parser.add_argument("role", choices=sorted(ROLES))
    args = parser.parse_args()
    directory = args.data_dir.expanduser()
    try:
        accounts = SanctumAccounts(directory / "sanctum-accounts.json")
        username = args.username.casefold()
        sessions = SignIn(None, directory / "sanctum-browser-sessions.json")
        accounts.set_role(username, args.role)
        sessions.revoke_actor(username)
    except (Missing, PackageError, OSError, ValueError) as error:
        parser.error(str(error))
    print(f"Role for {username} set to {args.role}.")


if __name__ == "__main__":
    main()
