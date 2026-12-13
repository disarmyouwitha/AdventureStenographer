"""Stage model proposals and publish reviewed campaign memory."""

from contextlib import closing
from hashlib import sha256
import json

from .library import Conflict, Missing, now
from ..investigation.changes import omit_repeated_casting, verify_changes
from ..contracts.session_package import PackageError


def encoded(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def campaign_memory(db, before=None):
    query = """SELECT session_id, run_id, decisions, session_number, reviewed_at
               FROM campaign_reviews WHERE reviewed_at IS NOT NULL"""
    args = ()
    if before is not None:
        query += " AND session_number < %s"
        args = (before,)
    rows = db.execute(query + " ORDER BY session_number, session_id", args).fetchall()
    history, provenance = [], {}
    for row in rows:
        for operation in json.loads(row["decisions"]):
            history.append(operation)
            provenance[operation["id"]] = {
                "introduced_in_session": row["session_number"],
                "approved_at": row["reviewed_at"],
            }
    entities, statements = project_world(history)
    # Hash immutable persisted decisions, including approved sessions with zero changes.
    decisions = [{key: row[key] for key in ("session_id", "run_id", "decisions")} for row in rows]
    version = sha256(encoded(decisions).encode()).hexdigest() if decisions else None
    return {"version": version, "entities": entities, "statements": statements,
            "history": history, "provenance": provenance}


def project_world(operations):
    entities, statements = {}, {}
    for operation in operations:
        ident = operation["id"]
        match operation["op"]:
            case "add_entity":
                entities[ident] = operation
            case "add_alias":
                entity = entities[operation["entity_id"]]
                entities[entity["id"]] = entity | {
                    "aliases": list(dict.fromkeys([*entity["aliases"], operation["alias"]]))
                }
            case "add" | "correct":
                if operation["op"] == "correct":
                    statements.pop(operation["supersedes"])
                statements[ident] = operation
            case "retract":
                statements.pop(operation["supersedes"])
    return list(entities.values()), list(statements.values())


class Campaign:
    def __init__(self, library):
        self.library = library

    def _sessions(self):
        return self.library.sessions()

    @staticmethod
    def _number(session, catalog):
        number = session["session_number"]
        if not number or sum(row["session_number"] == number for row in catalog) != 1:
            raise Conflict("Campaign review requires a unique session number.")
        return number

    @staticmethod
    def _need_prior(db, session, catalog):
        number = Campaign._number(session, catalog)
        accepted = {(row["session_id"], row["run_id"]) for row in db.execute(
            "SELECT session_id, run_id FROM campaign_reviews WHERE reviewed_at IS NOT NULL"
        )}
        needed = [row for row in catalog if row["session_number"] and row["session_number"] < number
                  and (row["id"], row["run_id"]) not in accepted]
        if needed:
            raise Conflict(f"Review Session {min(row['session_number'] for row in needed)} before analyzing this session.")
        # A backfill would make later accepted snapshots stale. Keep it out of the pilot.
        if db.execute("SELECT 1 FROM campaign_reviews WHERE reviewed_at IS NOT NULL AND session_number >= %s LIMIT 1",
                      (number,)).fetchone():
            raise Conflict("This session is at or before the approved campaign timeline.")
        return number

    def source_memory(self, session):
        catalog = self._sessions()
        with closing(self.library.connect()) as db:
            return campaign_memory(db, self._need_prior(db, session, catalog))

    def _source(self, ident, run_id):
        session = self.library.transcript(ident)
        if session is None or session["run_id"] != run_id:
            raise Missing("This transcription is no longer available.")
        return session

    @staticmethod
    def _check(document, session, memory):
        try:
            known = {entry["id"] for entry in (*memory["entities"], *memory["statements"], *memory["history"])}
            verify_changes(document, session, {line["id"] for line in session["segments"]}, memory,
                           reserved_ids=known)
        except (KeyError, TypeError, ValueError) as error:
            raise PackageError(str(error)) from error

    def stage(self, ident, run_id, proposal):
        session = self._source(ident, run_id)
        catalog = self._sessions()
        with closing(self.library.connect()) as db, db:
            row = self._row(db, ident, run_id)
            if row:
                if row["proposal"] != encoded(proposal):
                    raise Conflict("This run already has a different review proposal.")
                return {"status": "applied" if row["reviewed_at"] else "review"}
            number = self._need_prior(db, session, catalog)
            self._check(proposal, session, campaign_memory(db, number))
            db.execute("""INSERT INTO campaign_reviews (session_id, run_id, session_number, proposal)
                          VALUES (%s, %s, %s, %s)""", (ident, run_id, number, encoded(proposal)))
        return {"status": "review"}

    @staticmethod
    def _row(db, ident, run_id):
        return db.execute("SELECT * FROM campaign_reviews WHERE session_id=%s AND run_id=%s",
                          (ident, run_id)).fetchone()

    def pending(self):
        with closing(self.library.connect()) as db:
            return list(db.execute("""SELECT r.session_id AS id, r.run_id, r.session_number, s.title
                FROM campaign_reviews r JOIN sessions s ON s.id=r.session_id AND s.run_id=r.run_id
                WHERE r.reviewed_at IS NULL ORDER BY r.session_number, r.session_id"""))

    def review_states(self):
        with closing(self.library.connect()) as db:
            return {(row["session_id"], row["run_id"]): "approved" if row["reviewed_at"] else "review"
                    for row in db.execute("SELECT session_id, run_id, reviewed_at FROM campaign_reviews")}

    def review(self, ident, run_id):
        with closing(self.library.connect()) as db:
            row = self._row(db, ident, run_id)
            if row is not None:
                memory = campaign_memory(db, row["session_number"])
        if row is None:
            raise Missing("No campaign changes have been staged for this run.")
        proposal = json.loads(row["proposal"])
        if not row["reviewed_at"]:
            proposal["operations"] = omit_repeated_casting(proposal["operations"], memory["statements"])
        return {"proposal": proposal, "applied": bool(row["reviewed_at"]),
                "decisions": json.loads(row["decisions"]) if row["decisions"] is not None else None,
                "previous": {"entities": memory["entities"], "statements": memory["statements"]}}

    def apply(self, ident, run_id, operations, actor):
        session = self._source(ident, run_id)
        catalog = self._sessions()
        if not isinstance(operations, list) or any(not isinstance(op, dict) for op in operations):
            raise PackageError("Select the campaign operations to approve.")
        with closing(self.library.connect()) as db, db:
            row = self._row(db, ident, run_id)
            if row is None:
                raise Missing("No campaign changes have been staged for this run.")
            if row["reviewed_at"]:
                if row["decisions"] != encoded(operations):
                    memory = campaign_memory(db, row["session_number"])
                    proposal = json.loads(row["proposal"])
                    self._check(proposal | {"operations": operations}, session, memory)
                    if row["decisions"] != encoded(omit_repeated_casting(operations, memory["statements"])):
                        raise Conflict("This review has already been applied.")
                return {"status": "applied"}
            proposal = json.loads(row["proposal"])
            proposed_ids = {op["id"] for op in proposal["operations"]}
            if any(not isinstance(op.get("id"), str) or op["id"] not in proposed_ids for op in operations):
                raise PackageError("Keep the original ID when editing a review operation.")
            number = self._need_prior(db, session, catalog)
            if row["session_number"] != number:
                raise Conflict("The session order changed since this review began.")
            memory = campaign_memory(db, number)
            self._check(proposal | {"operations": operations}, session, memory)
            operations = omit_repeated_casting(operations, memory["statements"])
            db.execute("""UPDATE campaign_reviews SET decisions=%s, reviewed_by=%s, reviewed_at=%s
                          WHERE session_id=%s AND run_id=%s""",
                       (encoded(operations), actor, now(), ident, run_id))
        return {"status": "applied"}

    def world(self, through=None):
        with closing(self.library.connect()) as db:
            return campaign_memory(db, None if through is None else through + 1)

    def preview(self, ident):
        with closing(self.library.connect()) as db:
            row = db.execute("""SELECT r.proposal, r.session_number FROM campaign_reviews r
                JOIN sessions s ON s.id=r.session_id AND s.run_id=r.run_id
                WHERE r.session_id=%s AND r.reviewed_at IS NULL""", (ident,)).fetchone()
            if row is None:
                raise Missing("No pending proposal for this session.")
            memory = campaign_memory(db, row["session_number"])
        proposal = json.loads(row["proposal"])
        if proposal["base_memory_version"] != memory["version"]:
            raise Conflict("The campaign changed after this proposal was created.")
        operations = omit_repeated_casting(proposal["operations"], memory["statements"])
        entities, statements = project_world([*memory["history"], *operations])
        return memory | {"entities": entities, "statements": statements,
                         "preview": {"session_id": ident, "session_number": row["session_number"],
                                     "changed_ids": [op.get("entity_id", op["id"]) for op in operations]}}
