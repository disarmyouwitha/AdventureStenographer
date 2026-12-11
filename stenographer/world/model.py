"""Campaign-scoped world records and temporal ownership, independent of extraction."""

from contextlib import closing
import json
from unicodedata import normalize
from uuid import uuid4

from .evidence import flag_source
from ..contracts.session_package import MAX_TIMESTAMP, PackageError
from ..web.library import Conflict, Missing, now, require_id, required_revision


KINDS = {"player", "character", "item", "location", "faction", "quest", "mystery", "plot"}
PREDICATES = {
    "ally": ({"character"}, {"character"}),
    "rival": ({"character"}, {"character"}),
    "member_of": ({"character"}, {"faction"}),
    "located_at": ({"character", "item", "faction"}, {"location"}),
    "involves": ({"quest", "mystery", "plot"}, {"character", "faction", "item", "location"}),
    "develops": ({"quest", "mystery", "plot"}, {"quest", "mystery", "plot"}),
}
EVENT_KINDS = {"acquisition", "transfer", "loss", "destruction", "occurrence"}
TIMELINE_PAGE_SIZE = 24
EVENT_SELECT = """SELECT e.id, e.session_id, s.title AS session_title, s.sequence, e.at_ms, e.ordinal, e.needs_review,
                         r.revision, r.kind, r.title, r.item_id, r.giver_id, r.recipient_id, r.state,
                         r.actor, r.reason, r.changed_at
                  FROM world_events e JOIN world_sessions s ON s.campaign_id=e.campaign_id AND s.id=e.session_id
                  JOIN world_event_revisions r ON r.campaign_id=e.campaign_id AND r.event_id=e.id AND r.revision=e.revision
                  WHERE e.campaign_id=?"""
EVENT_ORDER = " ORDER BY s.sequence, e.at_ms, e.ordinal, e.id"
EVENT_FIELDS = ("kind", "title", "item_id", "giver_id", "recipient_id", "state")
ASSERTION_FIELDS = ("subject_id", "predicate", "object_id", "state")


def text(value, limit=160):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit or "\0" in value:
        raise PackageError(f"Enter text between 1 and {limit} characters.")
    return value.strip()


def search_key(value):
    return normalize("NFC", value).casefold()


def number(value, maximum=2**31 - 1):
    if type(value) is not int or not 0 <= value <= maximum:
        raise PackageError("Invalid number.")
    return value


def choice(value, allowed):
    if not isinstance(value, str) or value not in allowed:
        raise PackageError("Unsupported world record type or state.")
    return value


class World:
    def __init__(self, library):
        self.library = library
        self.id = library.campaign_id

    def create(self, title):
        with closing(self.library.connect()) as db, db:
            if db.execute("SELECT 1 FROM world_campaigns WHERE id=?", (self.id,)).fetchone():
                raise Conflict("This library already has a world campaign.")
            db.execute("INSERT INTO world_campaigns VALUES (?, ?, 0)", (self.id, text(title)))
        return self.id

    def _touch(self, db):
        changed = db.execute("UPDATE world_campaigns SET revision=revision+1 WHERE id=?", (self.id,))
        if changed.rowcount != 1:
            raise Missing("This library has no world campaign.")

    def add_session(self, session_id, sequence):
        with closing(self.library.connect()) as db, db:
            source = db.execute("SELECT title FROM sessions WHERE id=?", (require_id(session_id),)).fetchone()
            if source is None:
                raise Missing("Open a saved transcript before registering its narrative position.")
            self._touch(db)
            if db.execute("SELECT 1 FROM world_sessions WHERE campaign_id=? AND (id=? OR sequence=?)",
                          (self.id, session_id, number(sequence))).fetchone():
                raise Conflict("This session or narrative position is already registered.")
            db.execute("INSERT INTO world_sessions VALUES (?, ?, ?, ?)",
                       (self.id, session_id, sequence, source["title"][:160]))

    def _session(self, db, session_id):
        row = db.execute("SELECT * FROM world_sessions WHERE campaign_id=? AND id=?",
                         (self.id, require_id(session_id))).fetchone()
        if row is None:
            raise Missing("This session is outside the campaign world.")
        return row

    def _entity(self, db, ident, kinds=KINDS):
        row = db.execute("SELECT * FROM world_entities WHERE campaign_id=? AND id=?",
                         (self.id, require_id(ident))).fetchone()
        if row is None or row["kind"] not in kinds:
            raise PackageError("Choose a compatible entity in this campaign.")
        return row

    def _entity_fields(self, db, data):
        kind = choice(data.get("kind"), KINDS)
        role, player = data.get("character_role"), data.get("player_id")
        if kind == "character":
            choice(role, {"pc", "npc"})
        if kind != "character" and role is not None:
            raise PackageError("Only characters have a character role.")
        if player is not None:
            if kind != "character" or role != "pc":
                raise PackageError("Only a player character can have an associated player.")
            self._entity(db, player, {"player"})
        description = data.get("description", "")
        introduced = data.get("session_id")
        if introduced is not None:
            self._session(db, introduced)
        return kind, text(data.get("name")), text(description, 4000) if description != "" else "", role, player, introduced

    def _add_entity(self, db, data, ident=None):
        fields = self._entity_fields(db, data)
        ident = ident or str(uuid4())
        db.execute("INSERT INTO world_entities VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (self.id, ident, *fields))
        return ident

    def add_entity(self, data):
        with closing(self.library.connect()) as db, db:
            self._touch(db)
            return self._add_entity(db, data)

    def adopt_workshop_character(self, ident, *, role, player_id=None):
        with closing(self.library.connect()) as db, db:
            directory = db.execute("SELECT name FROM characters WHERE id=?", (require_id(ident),)).fetchone()
            if not directory:
                raise Missing("This Workshop character is unavailable.")
            if db.execute("SELECT 1 FROM world_entities WHERE campaign_id=? AND id=?", (self.id, ident)).fetchone():
                raise Conflict("This Workshop character already has a canonical identity.")
            self._touch(db)
            return self._add_entity(db, {"kind": "character", "name": directory["name"], "character_role": role,
                                         "player_id": player_id}, ident)

    def add_term(self, term, preferred, *, actor, entity_id=None, session_id=None):
        term, preferred, actor = text(term), text(preferred), text(actor, 120)
        key = term.casefold()
        with closing(self.library.connect()) as db, db:
            if entity_id is not None:
                self._entity(db, entity_id)
            if session_id is not None:
                self._session(db, session_id)
            prior = db.execute("""SELECT id FROM world_terms WHERE campaign_id=? AND term_key=? AND preferred=?
                                  AND COALESCE(entity_id, '')=? AND COALESCE(session_id, '')=? LIMIT 1""",
                               (self.id, key, preferred, entity_id or "", session_id or "")).fetchone()
            if prior:
                return prior["id"]
            self._touch(db)
            ident = str(uuid4())
            db.execute("INSERT INTO world_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       (self.id, ident, term, key, preferred, entity_id, session_id, actor))
        return ident

    def map_speaker(self, session_id, speaker, player_id):
        with closing(self.library.connect()) as db, db:
            self.map_speaker_in_transaction(db, session_id, speaker, player_id)

    def map_speaker_in_transaction(self, db, session_id, speaker, player_id):
        self._session(db, session_id)
        self._entity(db, player_id, {"player"})
        source = db.execute("SELECT run_id, transcript FROM sessions WHERE id=?", (session_id,)).fetchone()
        segments = [segment["id"] for segment in json.loads(source["transcript"])["segments"]
                    if segment.get("speaker") == speaker] if source else []
        if not segments:
            raise PackageError("Choose a physical speaker label from this transcription run.")
        key = (self.id, session_id, source["run_id"], text(speaker))
        old = db.execute("""SELECT player_id FROM world_speakers
                          WHERE campaign_id=? AND session_id=? AND run_id=? AND speaker_label=?""", key).fetchone()
        if old and old[0] == player_id:
            return
        if old:
            db.execute("""UPDATE world_speakers SET player_id=?
                          WHERE campaign_id=? AND session_id=? AND run_id=? AND speaker_label=?""", (player_id, *key))
        else:
            db.execute("INSERT INTO world_speakers VALUES (?, ?, ?, ?, ?)", (*key, player_id))
        flag_source(db, self.id, session_id, segments)

    def _source_evidence(self, db, entry, session_id):
        if not isinstance(entry, dict):
            raise PackageError("Evidence must be a record.")
        segment_id = entry.get("segment_id")
        if segment_id is None and "note" in entry:
            return (None, None, None, None, text(entry["note"], 1000))
        require_id(segment_id)
        source = db.execute("SELECT run_id, transcript FROM sessions WHERE id=?", (session_id,)).fetchone()
        if source is None or source["run_id"] != entry.get("run_id"):
            raise Conflict("The evidence refers to a different transcription run.")
        segment = next((row for row in json.loads(source["transcript"])["segments"] if row["id"] == segment_id), None)
        if segment is None:
            raise PackageError("Evidence line does not belong to this session.")
        edit = db.execute("""SELECT revision, text FROM dialogue_revisions WHERE session_id=? AND segment_id=?
                            ORDER BY revision DESC LIMIT 1""", (session_id, segment_id)).fetchone()
        revision = edit["revision"] if edit else 0
        if number(entry.get("segment_revision")) != revision:
            raise Conflict("The evidence line has changed. Review its latest revision.")
        excerpt = edit["text"] if edit else segment["text"]
        return (source["run_id"], segment_id, revision, segment["start_ms"], excerpt[:1000])

    def _evidence(self, db, kind, ident, revision, session_id, entries):
        if not isinstance(entries, list) or not 1 <= len(entries) <= 12:
            raise PackageError("Provide between one and twelve evidence references.")
        for entry in entries:
            val = self._source_evidence(db, entry, session_id)
            db.execute("INSERT INTO world_evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
                       (self.id, str(uuid4()), kind, ident, revision, session_id, *val))

    def _event_fields(self, db, data):
        kind = choice(data.get("kind"), EVENT_KINDS)
        item, giver, recipient = (data.get(field) for field in ("item_id", "giver_id", "recipient_id"))
        if kind == "occurrence":
            if any(value is not None for value in (item, giver, recipient)):
                raise PackageError("Use a typed ownership event for an item change.")
        else:
            self._entity(db, item, {"item"})
            if kind in {"transfer", "loss"} or giver is not None:
                self._entity(db, giver, {"character"})
            if kind in {"transfer", "acquisition"}:
                self._entity(db, recipient, {"character"})
            elif recipient is not None:
                raise PackageError("This event cannot have a recipient.")
            if (kind == "acquisition" and giver is not None) or (giver is not None and giver == recipient):
                raise PackageError("Invalid ownership change.")
        return (kind, text(data.get("title")), item, giver, recipient,
                choice(data.get("state", "confirmed"), {"confirmed", "retracted"}))

    def _item_events(self, db, item_id, before=None):
        cutoff = "" if before is None else " AND s.sequence < ?"
        params = (self.id, item_id) if before is None else (self.id, item_id, before)
        return [dict(row) for row in db.execute(
            EVENT_SELECT + " AND r.item_id=?" + cutoff + EVENT_ORDER, params,
        )]

    def _require_available_entities(self, db, sequence, identities):
        known = sorted({ident for ident in identities if ident is not None})
        if not known:
            return
        placeholders = ", ".join("?" for _ in known)
        later = db.execute(
            f"""SELECT 1 FROM world_entities e JOIN world_sessions s
                ON s.campaign_id=e.campaign_id AND s.id=e.introduced_session_id
                WHERE e.campaign_id=? AND e.id IN ({placeholders}) AND s.sequence>? LIMIT 1""",
            (self.id, *known, sequence),
        ).fetchone()
        if later:
            raise PackageError("An entity enters the story after the event or relationship.")

    @staticmethod
    def _project(events):
        holder, state = None, "unknown"
        for event in events:
            if event["state"] == "retracted":
                continue
            kind, giver = event["kind"], event["giver_id"]
            valid = (
                state not in {"destroyed", "disputed"}
                and ((kind == "acquisition" and holder is None)
                     or (kind in {"transfer", "loss"} and holder == giver)
                     or (kind == "destruction" and (giver is None or holder == giver)))
            )
            if not valid:
                holder, state = None, "disputed"
                continue
            holder = event["recipient_id"]
            state = "held" if holder else ("destroyed" if kind == "destruction" else "lost")
        return {"holder_id": holder, "ownership_state": state}

    def _write_event(self, db, data, actor, reason, event_id=None):
        fields = self._event_fields(db, data)
        item = fields[2]
        if event_id is None:
            session = self._session(db, data.get("session_id"))
            if fields[-1] == "retracted":
                raise PackageError("Only an existing event can be retracted.")
            event_id = str(uuid4())
            revision = 1
            position = (session["sequence"], number(data.get("at_ms"), MAX_TIMESTAMP), number(data.get("ordinal", 0)))
            db.execute("INSERT INTO world_events VALUES (?, ?, ?, ?, ?, 1, 0)",
                       (self.id, event_id, session["id"], *position[1:]))
        else:
            current = db.execute("""SELECT e.session_id, e.revision, e.at_ms, e.ordinal, r.item_id FROM world_events e
                                  JOIN world_event_revisions r ON r.campaign_id=e.campaign_id
                                  AND r.event_id=e.id AND r.revision=e.revision WHERE e.campaign_id=? AND e.id=?""",
                                 (self.id, require_id(event_id))).fetchone()
            if current is None:
                raise Missing("This event is outside the campaign world.")
            if required_revision(data) != current["revision"]:
                raise Conflict("This event changed. Open its latest revision.")
            if current["item_id"] != item:
                raise PackageError("Correct or retract an event on its original item.")
            session = self._session(db, current["session_id"])
            position = (session["sequence"], current["at_ms"], current["ordinal"])
            revision = current["revision"] + 1
            db.execute("UPDATE world_events SET revision=?, needs_review=0 WHERE campaign_id=? AND id=?",
                       (revision, self.id, event_id))
        self._require_available_entities(db, session["sequence"], fields[2:5])
        db.execute("INSERT INTO world_event_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   (self.id, event_id, revision, *fields, text(actor, 120), text(reason, 1000), now()))
        self._evidence(db, "event", event_id, revision, session["id"], data.get("evidence"))
        if item is not None:
            events = self._item_events(db, item)
            if revision == 1:
                if sum((e["sequence"], e["at_ms"], e["ordinal"]) == position for e in events) > 1:
                    raise Conflict("Choose a distinct order for events at the same timestamp on this item.")
                if self._project(events)["ownership_state"] == "disputed":
                    raise Conflict("This event conflicts with the item's recorded ownership history.")
            else:
                for later in events:
                    if (later["sequence"], later["at_ms"], later["ordinal"]) > position:
                        db.execute("UPDATE world_events SET needs_review=1 WHERE campaign_id=? AND id=?",
                                   (self.id, later["id"]))
        return event_id

    def record_event(self, data, *, actor):
        with closing(self.library.connect()) as db, db:
            self._touch(db)
            return self._write_event(db, data, actor, data.get("reason", "Recorded manually"))

    def correct_event(self, event_id, data, *, actor):
        with closing(self.library.connect()) as db, db:
            self._touch(db)
            return self._write_event(db, data, actor, data.get("reason"), event_id)

    def _assertion_fields(self, db, data):
        predicate = choice(data.get("predicate"), PREDICATES)
        subject, object_id = data.get("subject_id"), data.get("object_id")
        if subject == object_id:
            raise PackageError("A relationship needs two different entities.")
        for ident, kinds in zip((subject, object_id), PREDICATES[predicate]):
            self._entity(db, ident, kinds)
        return subject, predicate, object_id, choice(data.get("state", "confirmed"),
                                                      {"confirmed", "rumor", "disputed", "retracted"})

    def _write_assertion(self, db, data, actor, reason, ident=None):
        fields = self._assertion_fields(db, data)
        if ident is None:
            session = self._session(db, data.get("session_id"))
            if fields[-1] == "retracted":
                raise PackageError("Only an existing assertion can be retracted.")
            ident = str(uuid4())
            revision = 1
            db.execute("INSERT INTO world_assertions VALUES (?, ?, ?, 1, 0)", (self.id, ident, session["id"]))
        else:
            row = db.execute("SELECT * FROM world_assertions WHERE campaign_id=? AND id=?",
                             (self.id, require_id(ident))).fetchone()
            if row is None:
                raise Missing("This assertion is outside the campaign world.")
            if required_revision(data) != row["revision"]:
                raise Conflict("This assertion changed. Open its latest revision.")
            revision = row["revision"] + 1
            session = self._session(db, row["session_id"])
            db.execute("UPDATE world_assertions SET revision=?, needs_review=0 WHERE campaign_id=? AND id=?",
                       (revision, self.id, ident))
        self._require_available_entities(db, session["sequence"], (fields[0], fields[2]))
        db.execute("INSERT INTO world_assertion_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   (self.id, ident, revision, *fields, text(actor, 120), text(reason, 1000), now()))
        self._evidence(db, "assertion", ident, revision, session["id"], data.get("evidence"))
        return ident

    def record_assertion(self, data, *, actor):
        with closing(self.library.connect()) as db, db:
            self._touch(db)
            return self._write_assertion(db, data, actor, data.get("reason", "Recorded manually"))

    def correct_assertion(self, ident, data, *, actor):
        with closing(self.library.connect()) as db, db:
            self._touch(db)
            return self._write_assertion(db, data, actor, data.get("reason"), ident)

    def _narrative_sessions(self, db):
        return [dict(row) for row in db.execute(
            """SELECT w.id, w.title, w.sequence, CASE WHEN s.id IS NULL THEN 0 ELSE 1 END AS source_available
               FROM world_sessions w LEFT JOIN sessions s ON w.id=s.id
               WHERE w.campaign_id=? ORDER BY w.sequence""", (self.id,),
        )]

    def timeline(self, *, through=None, related=None, kind=None, page=0):
        page = number(page, 100_000)
        params = [self.id]
        query = EVENT_SELECT + " AND r.state='confirmed'"
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            if through is not None:
                query += " AND s.sequence<=?"
                params.append(self._session(db, through)["sequence"])
            if kind is not None:
                query += " AND r.kind=?"
                params.append(choice(kind, EVENT_KINDS))
            if related is not None:
                self._entity(db, related, {"character", "item"})
                query += " AND (r.item_id=? OR r.giver_id=? OR r.recipient_id=?)"
                params.extend((related, related, related))
            rows = db.execute(query + EVENT_ORDER + " LIMIT ? OFFSET ?",
                              (*params, TIMELINE_PAGE_SIZE + 1, page * TIMELINE_PAGE_SIZE)).fetchall()
            entries = []
            for row in rows[:TIMELINE_PAGE_SIZE]:
                entry = dict(row)
                entry["evidence"] = self._citations(db, "event", row["id"], row["revision"])
                entries.append(entry)
            return {"entries": entries, "has_more": len(rows) > TIMELINE_PAGE_SIZE}

    def setup(self):
        """Read the library records eligible for explicit World registration."""
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            campaign = db.execute("SELECT id, title FROM world_campaigns WHERE id=?", (self.id,)).fetchone()
            if campaign is None:
                return {"campaign": None, "registered": [], "unregistered": [], "characters": [], "players": []}
            registered = self._narrative_sessions(db)
            unregistered = db.execute(
                """SELECT s.id, s.title FROM sessions s WHERE NOT EXISTS (
                       SELECT 1 FROM world_sessions w WHERE w.campaign_id=? AND w.id=s.id)
                   ORDER BY s.imported_at, s.id""", (self.id,),
            )
            characters = db.execute(
                """SELECT c.id, c.name FROM characters c WHERE NOT EXISTS (
                       SELECT 1 FROM world_entities e WHERE e.campaign_id=? AND e.id=c.id)
                   ORDER BY lower(c.name), c.id""", (self.id,),
            )
            players = db.execute(
                """SELECT id, name FROM world_entities WHERE campaign_id=? AND kind='player'
                   ORDER BY lower(name), id""", (self.id,),
            )
            return {"campaign": dict(campaign), "registered": registered,
                    "unregistered": [dict(row) for row in unregistered], "characters": [dict(row) for row in characters],
                    "players": [dict(row) for row in players]}

    def roster(self):
        with closing(self.library.connect()) as db:
            campaign = db.execute("SELECT id, title, revision FROM world_campaigns WHERE id=?", (self.id,)).fetchone()
            if campaign is None:
                return {"campaign": None, "characters": [], "items": [], "sessions": [], "records": []}
            entities = [dict(row) for row in db.execute("""SELECT id, kind, name FROM world_entities
                       WHERE campaign_id=? AND kind<>'player' ORDER BY lower(name), id""", (self.id,))]
            return {"campaign": dict(campaign), "sessions": self._narrative_sessions(db), "records": entities,
                    "characters": [row for row in entities if row["kind"] == "character"],
                    "items": [row for row in entities if row["kind"] == "item"],
                    "relationship_types": {name: {"subjects": sorted(subjects), "objects": sorted(objects)}
                                           for name, (subjects, objects) in PREDICATES.items()}}

    def search(self, query, *, through=None):
        term = search_key(text(query, 160))
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            sequence = self._session(db, through)["sequence"] if through is not None else None
            params = (self.id,) if sequence is None else (self.id, sequence)
            alias_scope = "" if sequence is None else " AND (t.session_id IS NULL OR s.sequence<=?)"
            aliases = {}
            for row in db.execute(
                """SELECT t.entity_id, t.term FROM world_terms t LEFT JOIN world_sessions s
                   ON s.campaign_id=t.campaign_id AND s.id=t.session_id WHERE t.campaign_id=? AND t.entity_id IS NOT NULL"""
                + alias_scope + " ORDER BY t.term_key, t.id", params,
            ):
                alias = search_key(row["term"])
                if alias == term:
                    aliases[row["entity_id"]] = row["term"]
                elif term in alias:
                    aliases.setdefault(row["entity_id"], row["term"])
            entity_scope = "" if sequence is None else " AND (e.introduced_session_id IS NULL OR s.sequence<=?)"
            hits = []
            for row in db.execute(
                """SELECT e.id, e.name, e.kind, e.description FROM world_entities e LEFT JOIN world_sessions s
                   ON s.campaign_id=e.campaign_id AND s.id=e.introduced_session_id WHERE e.campaign_id=? AND e.kind<>'player'"""
                + entity_scope, params,
            ):
                name, alias = search_key(row["name"]), aliases.get(row["id"])
                if name == term:
                    rank = 0
                elif alias and search_key(alias) == term:
                    rank = 1
                elif name.startswith(term):
                    rank = 2
                elif term in name or alias or term in search_key(row["description"]):
                    rank = 3
                else:
                    continue
                hits.append((rank, name, row["id"], {"id": row["id"], "name": row["name"],
                                                    "kind": row["kind"], "alias": alias}))
            sessions = [session for session in self._narrative_sessions(db) if session["source_available"]
                        and (sequence is None or session["sequence"] <= sequence)
                        and term in search_key(session["title"])]
        return {"records": [entry[-1] for entry in sorted(hits)[:30]], "sessions": sessions[:30],
                "has_more": len(hits) > 30 or len(sessions) > 30}

    def _assertions(self, db, ident=None, before=None, *, include_retracted=False):
        sql = """SELECT a.id, a.session_id, a.revision, a.needs_review, r.subject_id, r.predicate, r.object_id, r.state
                 FROM world_assertions a JOIN world_assertion_revisions r ON r.campaign_id=a.campaign_id
                 AND r.assertion_id=a.id AND r.revision=a.revision
                 JOIN world_sessions s ON s.campaign_id=a.campaign_id AND s.id=a.session_id
                 WHERE a.campaign_id=?"""
        params = (self.id,)
        if not include_retracted:
            sql += " AND r.state != 'retracted'"
        if ident is not None:
            sql += " AND (r.subject_id=? OR r.object_id=?)"
            params += (ident, ident)
        if before is not None:
            sql += " AND s.sequence < ?"
            params += (before,)
        return [dict(row) for row in db.execute(sql + " ORDER BY s.sequence, a.id", params)]

    def _citations(self, db, kind, ident, revision):
        return [dict(row) for row in db.execute("""SELECT session_id, run_id, segment_id, segment_revision, start_ms,
                       excerpt, needs_review FROM world_evidence WHERE campaign_id=? AND owner_kind=?
                       AND owner_id=? AND owner_revision=? ORDER BY start_ms, id""", (self.id, kind, ident, revision))]

    def _related_records(self, db, ident, before):
        entries = []
        for relation in self._assertions(db, ident, before, include_retracted=before is None):
            other = relation["object_id"] if relation["subject_id"] == ident else relation["subject_id"]
            entity = self._entity(db, other)
            introduced = entity["introduced_session_id"]
            if before is not None and introduced is not None and self._session(db, introduced)["sequence"] >= before:
                continue
            relation["other"] = dict(entity)
            relation["evidence"] = self._citations(db, "assertion", relation["id"], relation["revision"])
            relation["revisions"] = [dict(row) for row in db.execute(
                """SELECT revision, predicate, state, subject_id, object_id, actor, reason, changed_at
                   FROM world_assertion_revisions WHERE campaign_id=? AND assertion_id=? ORDER BY revision DESC""",
                (self.id, relation["id"]),
            )]
            entries.append(relation)
        return entries

    def detail(self, ident, before=None, *, through=None):
        with closing(self.library.connect()) as db:
            db.execute("BEGIN")
            entity = dict(self._entity(db, ident, KINDS - {"player"}))
            checkpoint = self._session(db, through) if through is not None else None
            if checkpoint is not None:
                before = checkpoint["sequence"] + 1
            if before is not None and entity["introduced_session_id"] is not None:
                if self._session(db, entity["introduced_session_id"])["sequence"] >= before:
                    raise Missing("This entity enters the story after the selected session.")
            alias_filter = "" if before is None else " AND (t.session_id IS NULL OR s.sequence<?)"
            alias_params = (self.id, ident) if before is None else (self.id, ident, before)
            aliases = [row["term"] for row in db.execute(
                """SELECT t.term FROM world_terms t LEFT JOIN world_sessions s
                   ON t.campaign_id=s.campaign_id AND t.session_id=s.id
                   WHERE t.campaign_id=? AND t.entity_id=?""" + alias_filter + " ORDER BY t.term_key", alias_params)]
            view = {"entity": entity, "aliases": aliases,
                    "through": dict(checkpoint) if checkpoint is not None else None,
                    "relationships": self._related_records(db, ident, before)}
            if entity["kind"] == "item":
                events = self._item_events(db, ident, before)
                for event in events:
                    event["evidence"] = self._citations(db, "event", event["id"], event["revision"])
                    event["revisions"] = [dict(row) for row in db.execute(
                        """SELECT revision, kind, title, giver_id, recipient_id, state, actor, reason, changed_at
                           FROM world_event_revisions WHERE campaign_id=? AND event_id=? ORDER BY revision DESC""",
                        (self.id, event["id"]))]
                return {**view, "events": events, **self._project(events)}
            if entity["kind"] != "character":
                return view
            possessions = []
            for item in db.execute("SELECT id, name FROM world_entities WHERE campaign_id=? AND kind='item' ORDER BY lower(name), id",
                                   (self.id,)):
                if self._project(self._item_events(db, item["id"], before))["holder_id"] == ident:
                    possessions.append(dict(item))
            return {**view, "possessions": possessions}
