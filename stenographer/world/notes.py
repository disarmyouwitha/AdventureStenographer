"""Session notes that remain outside the Workshop and AI context."""

from contextlib import closing

from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing, now, require_id, required_revision
from .model import text


class DMNotes:
    def __init__(self, library):
        self.library = library

    def _scope(self, db, ident):
        session = db.execute("SELECT title FROM sessions WHERE id=?", (require_id(ident),)).fetchone()
        if session is None:
            raise Missing("This session is unavailable.")
        return (self.library.campaign_id, ident), session["title"]

    def read(self, ident):
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            key, title = self._scope(db, ident)
            history = [dict(row) for row in db.execute(
                """SELECT revision, body, actor, changed_at FROM dm_note_revisions
                   WHERE campaign_id=? AND session_id=? ORDER BY revision DESC LIMIT 20""", key,
            )]
        return {"session_id": ident, "session_title": title,
                "latest": history[0] if history else {"revision": 0, "body": ""}, "history": history[1:]}

    def revise(self, data, *, actor):
        ident, revision = data.get("session_id"), required_revision(data)
        body = data.get("body")
        if not isinstance(body, str) or len(body) > 10_000 or "\0" in body:
            raise PackageError("Enter a note of at most 10,000 characters.")
        actor = text(actor, 120)
        with closing(self.library.connect()) as db, db:
            key, _ = self._scope(db, ident)
            previous = db.execute(
                """SELECT revision, body, actor, changed_at FROM dm_note_revisions
                   WHERE campaign_id=? AND session_id=? ORDER BY revision DESC LIMIT 1""", key,
            ).fetchone()
            actual = previous["revision"] if previous else 0
            if actual != revision:
                raise Conflict("The private note changed. Open its latest revision before saving.")
            if previous and previous["body"] == body:
                return dict(previous)
            if previous is None and body == "":
                return {"revision": 0, "body": ""}
            changed = now()
            db.execute("INSERT INTO dm_note_revisions VALUES (?, ?, ?, ?, ?, ?)",
                       (*key, revision + 1, body, actor, changed))
        return {"revision": revision + 1, "body": body, "actor": actor, "changed_at": changed}
