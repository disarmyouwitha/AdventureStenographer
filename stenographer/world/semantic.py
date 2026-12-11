"""Bounded context snapshots, validated proposal envelopes and human decisions."""

from contextlib import closing
import hashlib
import json
from uuid import uuid4

from .model import PREDICATES, choice, number, text
from ..contracts.session_package import MAX_TIMESTAMP, PackageError
from ..web.library import Conflict, Missing, now, require_id


def encode(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(encode(value).encode()).hexdigest()


IDENTITIES = {"item_id", "giver_id", "recipient_id", "subject_id", "object_id", "player_id"}
EDITABLE = {
    "entity": {"name", "description", "player_id"},
    "event": {"title", "item_id", "giver_id", "recipient_id"},
    "relationship": {"subject_id", "object_id", "state"},
}
REVIEW_FILTERS = {"open": ("pending", "deferred"), "accepted": ("accepted",), "rejected": ("rejected",)}
REVIEW_PAGE_SIZE = 24


class Semantic:
    def __init__(self, world):
        self.world = world

    @property
    def id(self):
        return self.world.id

    def _visible_entities(self, db, sequence):
        return [dict(row) for row in db.execute(
            """SELECT e.id, e.kind, e.name, e.character_role, e.player_id FROM world_entities e
               LEFT JOIN world_sessions s ON e.campaign_id=s.campaign_id AND e.introduced_session_id=s.id
               WHERE e.campaign_id=? AND (e.introduced_session_id IS NULL OR s.sequence <= ?)
               ORDER BY lower(e.name), e.id""", (self.id, sequence))]

    def _context(self, db, session_id, segment_ids, *, full=False):
        session = self.world._session(db, session_id)
        campaign = db.execute("SELECT revision FROM world_campaigns WHERE id=?", (self.id,)).fetchone()
        source = db.execute("SELECT run_id, transcript FROM sessions WHERE id=?", (session_id,)).fetchone()
        if source is None:
            raise Missing("This transcript is unavailable.")
        selected = []
        transcript = json.loads(source["transcript"])
        whole_session = full and segment_ids is None
        if whole_session:
            segment_ids = {segment["id"] for segment in transcript["segments"]}
        else:
            if not isinstance(segment_ids, (list, tuple)) or not 1 <= len(segment_ids) <= 48:
                raise PackageError("Select between one and 48 transcript lines per excerpt.")
            segment_ids = {require_id(ident) for ident in segment_ids}
        assignments, edits = self.world.library._latest_transcript_changes(db, session_id)
        characters = {(a["scope"], a["target"]): a["character_id"] for a in assignments}
        players = {row["speaker_label"]: row["player_id"] for row in db.execute(
            "SELECT speaker_label, player_id FROM world_speakers WHERE campaign_id=? AND session_id=? AND run_id=?",
            (self.id, session_id, source["run_id"]))}
        for segment in transcript["segments"]:
            segment_id = segment["id"]
            if segment_id not in segment_ids:
                continue
            speaker = segment.get("speaker")
            edit = edits.get(segment_id)
            selected.append({
                "segment_id": segment_id, "segment_revision": edit["revision"] if edit else 0,
                "start_ms": segment["start_ms"], "speaker_label": speaker,
                "player_id": players.get(speaker),
                "portrayed_character_id": characters.get(("segment", segment_id)) or characters.get(("speaker", speaker)),
                "text": edit["text"] if edit else segment["text"],
            })
        if not selected or len(selected) != len(segment_ids):
            raise PackageError("A selected line does not belong to this transcript or the transcript is empty.")
        if not whole_session and sum(len(row["text"]) for row in selected) > 48_000:
            raise PackageError("Select a smaller excerpt for extraction.")
        terms = [dict(row) for row in db.execute(
            """SELECT t.term, t.preferred, t.entity_id, t.session_id FROM world_terms t
               LEFT JOIN world_sessions s ON t.campaign_id=s.campaign_id AND t.session_id=s.id
               WHERE t.campaign_id=? AND (t.session_id IS NULL OR s.sequence <= ?) ORDER BY t.term_key, t.id""",
            (self.id, session["sequence"]))]
        candidates = self._visible_entities(db, session["sequence"])
        visible = {row["id"] for row in candidates}
        for segment in selected:
            segment["workshop_character_id"] = segment["portrayed_character_id"]
            if segment["portrayed_character_id"] not in visible:
                segment["portrayed_character_id"] = None
        heard = " ".join(segment["text"] for segment in selected).casefold()
        terms = [row for row in terms if (row["entity_id"] is None or row["entity_id"] in visible)
                 and row["term"].casefold() in heard][:240 if full else 80]
        mentioned = {row["entity_id"] for row in terms}
        mentioned.update(row["player_id"] for row in selected)
        mentioned.update(row["portrayed_character_id"] for row in selected)
        named = [row for row in candidates if row["id"] in mentioned or row["name"].casefold() in heard][:240 if full else 80]
        for row in named:
            if row["player_id"] not in visible:
                row["player_id"] = None
        referenced = {row["id"] for row in named}
        inventory = {row["id"]: self.world._project(self.world._item_events(db, row["id"], session["sequence"]))
                     for row in named if row["kind"] == "item"}
        for state in inventory.values():
            if state["holder_id"] not in visible:
                state["holder_id"] = None
        assertions = [row for row in self.world._assertions(db, before=session["sequence"])
                      if {row["subject_id"], row["object_id"]} <= visible
                      and ({row["subject_id"], row["object_id"]} & referenced)][-(240 if full else 80):]
        workshop = []
        if full:
            attributed = {segment["workshop_character_id"] for segment in selected}
            workshop = [dict(row) for row in db.execute("SELECT id, name FROM characters ORDER BY name, id")
                        if row["id"] in attributed]
        return {
            "campaign_id": self.id, "session_id": session_id, "sequence": session["sequence"],
            "run_id": source["run_id"], "context_revision": campaign[0], "segments": selected,
            "entities": named, "aliases": terms, "prior_inventory": inventory, "prior_assertions": assertions,
            "source_digest": digest([source["run_id"], selected]),
            **({"full_session": whole_session, "workshop_characters": workshop} if full else {}),
        }

    def context(self, session_id, segment_ids):
        with closing(self.world.library.connect()) as db:
            db.execute("BEGIN")
            result = self._context(db, session_id, segment_ids)
            return {**result, "context_digest": digest(result)}

    def stage(self, context, extractor, proposals):
        """Accept proposal data only. Extraction never receives a database object."""
        with closing(self.world.library.connect()) as db, db:
            return self.stage_in_transaction(db, context, extractor, proposals)

    def stage_in_transaction(self, db, context, extractor, proposals):
        if not isinstance(proposals, list) or len(proposals) > (2500 if isinstance(context, dict) and "full_session" in context else 48):
            raise PackageError("Invalid extraction proposal batch.")
        if not isinstance(context, dict) or not isinstance(context.get("segments"), list) or any(
                not isinstance(row, dict) or "segment_id" not in row for row in context["segments"]):
            raise PackageError("An extraction needs a valid context snapshot.")
        extractor = text(extractor, 120)
        session_id = require_id(context.get("session_id"))
        selection = None if context.get("full_session") else [row["segment_id"] for row in context["segments"]]
        current = self._context(db, session_id, selection, full="full_session" in context)
        context_hash = digest(current)
        if context.get("context_digest") != context_hash:
            raise Conflict("The transcript or campaign context changed. Retrieve a fresh snapshot.")
        matching = db.execute("""SELECT id FROM world_runs WHERE campaign_id=? AND session_id=? AND source_digest=?
                                AND context_digest=? AND extractor=?""",
                              (self.id, session_id, current["source_digest"], context_hash, extractor)).fetchone()
        run_id = matching[0] if matching else str(uuid4())
        if not matching:
            db.execute("INSERT INTO world_runs VALUES (?, ?, ?, ?, ?, ?, ?)",
                       (self.id, run_id, session_id, current["source_digest"], context_hash,
                        current["context_revision"], extractor))
        selected = {row["segment_id"]: row for row in current["segments"]}
        for proposal in proposals:
            self._stage_one(db, run_id, current, selected, proposal)
        return run_id

    def _stage_one(self, db, run_id, context, selected, proposal):
        if not isinstance(proposal, dict) or set(proposal) - {"kind", "payload", "evidence", "unresolved", "uncertainty"}:
            raise PackageError("Invalid extraction proposal.")
        kind = choice(proposal.get("kind"), {"entity", "event", "relationship"})
        payload, anchors = proposal.get("payload"), proposal.get("evidence")
        unresolved = proposal.get("unresolved", {})
        uncertainty = proposal.get("uncertainty", "")
        fields = {
            "entity": {"kind", "name", "description", "character_role", "player_id"},
            "event": {"kind", "title", "item_id", "giver_id", "recipient_id", "at_ms", "ordinal"},
            "relationship": {"subject_id", "predicate", "object_id", "state"},
        }[kind]
        if (not isinstance(payload, dict) or set(payload) - fields or not isinstance(anchors, list)
                or not 1 <= len(anchors) <= 12 or not isinstance(unresolved, dict)
                or set(unresolved) - fields.intersection(IDENTITIES)):
            raise PackageError("Invalid proposal fields or evidence.")
        for field, mention in unresolved.items():
            if payload.get(field) is not None:
                raise PackageError("An identity cannot be both canonical and unresolved.")
            text(mention)
        if uncertainty != "":
            text(uncertainty, 1000)
        references = set()
        for field in fields.intersection(IDENTITIES):
            if payload.get(field) is not None:
                references.add(require_id(payload[field]))
        if not references <= {row["id"] for row in self._visible_entities(db, context["sequence"])}:
            raise PackageError("Canonical references must belong to this campaign and narrative context.")
        evidence = []
        for entry in anchors:
            if not isinstance(entry, dict) or set(entry) != {"segment_id", "segment_revision", "run_id"}:
                raise PackageError("Proposals require transcript evidence with a run and segment revision.")
            anchor = selected.get(require_id(entry["segment_id"]))
            if anchor is None or entry["run_id"] != context["run_id"] or entry["segment_revision"] != anchor["segment_revision"]:
                raise PackageError("Proposal evidence is outside the selected source revision.")
            evidence.append(entry)
        evidence = sorted(evidence, key=lambda item: item["segment_id"])
        if len({entry["segment_id"] for entry in evidence}) != len(evidence):
            raise PackageError("List each cited transcript line once.")
        if kind == "entity":
            self.world._entity_fields(db, payload)
        elif kind == "relationship":
            choice(payload.get("predicate"), PREDICATES)
            choice(payload.get("state", "confirmed"), {"confirmed", "rumor", "disputed"})
            if not unresolved:
                self.world._assertion_fields(db, payload)
        else:
            choice(payload.get("kind"), {"acquisition", "transfer", "loss", "destruction", "occurrence"})
            text(payload.get("title"))
            number(payload.get("ordinal", 0))
            if number(payload.get("at_ms"), MAX_TIMESTAMP) not in {selected[entry["segment_id"]]["start_ms"] for entry in evidence}:
                raise PackageError("An extracted event must start at a cited line.")
            if not unresolved:
                self.world._event_fields(db, payload)
        # One event keeps its identity across chunks that cite the same scene
        # with different supporting lines or revised text.
        anchors_key = [entry["segment_id"] for entry in evidence]
        if kind == "event":
            anchors_key = [ident for ident in anchors_key if selected[ident]["start_ms"] == payload["at_ms"]][:1]
            identity = [payload.get("item_id"), payload.get("ordinal", 0)]
        elif kind == "entity":
            identity = [payload.get("kind"), payload["name"].casefold()]
        else:
            identity = [payload["predicate"], payload.get("subject_id"), payload.get("object_id")]
        source_key = digest([context["session_id"], context["run_id"], kind, anchors_key, identity])
        signature = digest([kind, payload, evidence, unresolved])
        if db.execute("SELECT 1 FROM world_proposals WHERE campaign_id=? AND run_id=? AND signature=?",
                      (self.id, run_id, signature)).fetchone():
            return
        ident = str(uuid4())
        db.execute("INSERT INTO world_proposals VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)",
                   (self.id, ident, run_id, kind, signature, source_key, encode(payload),
                    encode({"unresolved": unresolved, "note": uncertainty})))
        self.world._evidence(db, "proposal", ident, 0, context["session_id"], evidence)

    def proposals(self, run_id):
        with closing(self.world.library.connect()) as db:
            result = [dict(row) for row in db.execute(
                "SELECT * FROM world_proposals WHERE campaign_id=? AND run_id=? ORDER BY id",
                (self.id, require_id(run_id)))]
            current = db.execute("SELECT revision FROM world_campaigns WHERE id=?", (self.id,)).fetchone()
            run = db.execute("SELECT context_revision FROM world_runs WHERE campaign_id=? AND id=?",
                             (self.id, run_id)).fetchone()
            for row in result:
                row["payload"] = json.loads(row["payload"])
                row["uncertainty"] = json.loads(row["uncertainty"])
                row["evidence"] = self.world._citations(db, "proposal", row["id"], 0)
                row["context_changed"] = current[0] != run[0]
            return result

    def review_queue(self, status, page):
        statuses = REVIEW_FILTERS[choice(status, REVIEW_FILTERS)]
        page = number(page, 1_000_000)
        alternatives = ", ".join("?" for _ in statuses)
        with closing(self.world.library.connect()) as db:
            rows = db.execute(
                f"""SELECT p.id, p.kind, p.status, p.payload, p.needs_review, s.title AS session_title
                    FROM world_proposals p JOIN world_runs r ON r.campaign_id=p.campaign_id AND r.id=p.run_id
                    JOIN world_sessions s ON s.campaign_id=r.campaign_id AND s.id=r.session_id
                    WHERE p.campaign_id=? AND p.status IN ({alternatives})
                    ORDER BY s.sequence DESC, p.id LIMIT ? OFFSET ?""",
                (self.id, *statuses, REVIEW_PAGE_SIZE + 1, page * REVIEW_PAGE_SIZE),
            ).fetchall()
        entries = []
        for row in rows[:REVIEW_PAGE_SIZE]:
            entry = dict(row)
            payload = json.loads(entry.pop("payload"))
            entry["title"] = payload.get("title") or payload.get("name") or payload["predicate"].replace("_", " ").capitalize()
            entries.append(entry)
        return {"entries": entries, "has_more": len(rows) > REVIEW_PAGE_SIZE}

    def _review_choices(self, kind, payload):
        if kind == "event":
            return {"item_id": {"item"}, "giver_id": {"character"}, "recipient_id": {"character"}}
        if kind == "entity":
            return {"player_id": {"player"}}
        subjects, objects = PREDICATES[payload["predicate"]]
        return {"subject_id": subjects, "object_id": objects}

    def review_detail(self, ident):
        ident = require_id(ident)
        with closing(self.world.library.connect()) as db:
            db.execute("BEGIN")
            row = db.execute(
                """SELECT p.id, p.kind, p.payload, p.status, p.uncertainty, p.needs_review, r.extractor,
                          r.context_revision AS staged_context_revision, s.id AS session_id, s.sequence,
                          s.title AS session_title, c.revision AS context_revision
                   FROM world_proposals p JOIN world_runs r ON r.campaign_id=p.campaign_id AND r.id=p.run_id
                   JOIN world_sessions s ON s.campaign_id=r.campaign_id AND s.id=r.session_id
                   JOIN world_campaigns c ON c.id=p.campaign_id
                   WHERE p.campaign_id=? AND p.id=?""", (self.id, ident),
            ).fetchone()
            if row is None:
                raise Missing("This proposal is outside the campaign world.")
            detail = dict(row)
            payload = detail["payload"] = json.loads(row["payload"])
            uncertainty = detail["uncertainty"] = json.loads(row["uncertainty"])
            entities = {entity["id"]: {"id": entity["id"], "name": entity["name"], "kind": entity["kind"]}
                        for entity in self._visible_entities(db, row["sequence"])}
            detail["existing_entities"] = [
                entity for entity in entities.values() if entity["kind"] == payload["kind"]
            ] if row["kind"] == "entity" else []
            detail["evidence"] = self.world._citations(db, "proposal", ident, 0)
            fields = (payload.keys() | uncertainty["unresolved"].keys()) & EDITABLE[row["kind"]]
            detail["editable"] = sorted(fields)
            detail["references"] = {field: entities.get(payload[field]) for field in payload.keys() & IDENTITIES}
            detail["choices"] = {
                field: [entity for entity in entities.values() if entity["kind"] in kinds]
                for field, kinds in self._review_choices(row["kind"], payload).items() if field in fields
            }
            detail["ownership"] = None
            if row["kind"] == "event" and payload.get("item_id"):
                position = (row["sequence"], payload["at_ms"], payload.get("ordinal", 0))
                prior = [event for event in self.world._item_events(db, payload["item_id"])
                         if (event["sequence"], event["at_ms"], event["ordinal"]) < position]
                ownership = self.world._project(prior)
                detail["ownership"] = {"state": ownership["ownership_state"],
                                       "holder": entities.get(ownership["holder_id"]),
                                       "needs_review": any(event["needs_review"] for event in prior)}
            detail["decisions"] = [dict(item) for item in db.execute(
                """SELECT revision, decision, actor, reason, target_id, decided_at FROM world_decisions
                   WHERE campaign_id=? AND proposal_id=? ORDER BY revision DESC""", (self.id, ident))]
            detail["decision_revision"] = detail["decisions"][0]["revision"] if detail["decisions"] else 0
            detail["result_entity"] = None
            if row["kind"] == "entity" and detail["decisions"]:
                detail["result_entity"] = entities.get(detail["decisions"][0]["target_id"])
            return detail

    def decide(self, ident, decision, *, actor, reason, context_revision, replace=None, decision_revision=None, existing_entity=None):
        """Only the caller's human review path can publish canonical records."""
        actor = text(actor, 120)
        choice(decision, {"accepted", "rejected", "deferred"})
        reason = "" if reason == "" and decision != "accepted" else text(reason, 1000)
        if replace is not None and decision != "accepted":
            raise PackageError("Only an approval can include edits.")
        if existing_entity is not None and (decision != "accepted" or replace is not None):
            raise PackageError("Link an existing record through an approval without proposal edits.")
        with closing(self.world.library.connect()) as db, db:
            row = db.execute("""SELECT p.*, r.session_id FROM world_proposals p JOIN world_runs r
                              ON r.campaign_id=p.campaign_id AND r.id=p.run_id WHERE p.campaign_id=? AND p.id=?""",
                             (self.id, require_id(ident))).fetchone()
            if row is None:
                raise Missing("This proposal is outside the campaign world.")
            if row["status"] not in {"pending", "deferred"}:
                raise Conflict("This proposal already has a final decision.")
            context = db.execute("SELECT revision FROM world_campaigns WHERE id=?", (self.id,)).fetchone()[0]
            if number(context_revision) != context:
                raise Conflict("Review the current campaign context before deciding.")
            previous = db.execute("SELECT COALESCE(max(revision), 0) FROM world_decisions WHERE campaign_id=? AND proposal_id=?",
                                  (self.id, ident)).fetchone()[0]
            if decision_revision is not None and number(decision_revision) != previous:
                raise Conflict("Another reviewer acted on this proposal. Open its latest decision first.")
            target = self._approve(db, row, actor, reason, replace, existing_entity) if decision == "accepted" else None
            db.execute("INSERT INTO world_decisions VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       (self.id, ident, previous + 1, decision, actor, reason, target, now()))
            db.execute("UPDATE world_proposals SET status=? WHERE campaign_id=? AND id=?", (decision, self.id, ident))
            return target

    def _approve(self, db, row, actor, reason, replace, existing_entity):
        if row["needs_review"]:
            raise Conflict("Source evidence changed. Reprocess and review the new proposal.")
        if db.execute("""SELECT 1 FROM world_proposals WHERE campaign_id=? AND source_key=?
                       AND status='accepted'""", (self.id, row["source_key"])).fetchone():
            raise Conflict("An approved record already uses this source. Correct that record instead.")
        payload = json.loads(row["payload"])
        session = self.world._session(db, row["session_id"])
        visible = {item["id"]: item for item in self._visible_entities(db, session["sequence"])}
        evidence = self.world._citations(db, "proposal", row["id"], 0)
        evidence = [{key: entry[key] for key in ("segment_id", "segment_revision", "run_id")} for entry in evidence]
        for entry in evidence:
            self.world._source_evidence(db, entry, row["session_id"])
        if existing_entity is not None:
            if row["kind"] != "entity":
                raise PackageError("Only an entity proposal can link to a canonical record.")
            candidate = visible.get(require_id(existing_entity))
            if candidate is None or candidate["kind"] != payload["kind"]:
                raise PackageError("Choose an existing record of the same kind in this narrative context.")
            return existing_entity

        unresolved = json.loads(row["uncertainty"])["unresolved"]
        if unresolved and (not isinstance(replace, dict) or any(replace.get(field) is None for field in unresolved)):
            raise PackageError("Resolve uncertain identities explicitly before approving.")
        if replace is not None:
            editable = (payload.keys() | unresolved.keys()) & EDITABLE[row["kind"]]
            if not isinstance(replace, dict) or set(replace) - editable:
                raise PackageError("Review edits must use editable proposal fields.")
            payload.update(replace)
        if any(payload.get(field) is not None and require_id(payload[field]) not in visible for field in IDENTITIES):
            raise PackageError("Select identities available in this session's narrative context.")
        data = {**payload, "session_id": row["session_id"], "evidence": evidence}
        if row["kind"] == "entity":
            kind, name, *_ = self.world._entity_fields(db, data)
            candidates = db.execute("SELECT name FROM world_entities WHERE campaign_id=? AND kind=?", (self.id, kind))
            if any(entry["name"].casefold() == name.casefold() for entry in candidates):
                raise Conflict("A canonical entity already has this name. Link the existing record or distinguish this entity.")
            target = self.world._add_entity(db, data)
        elif row["kind"] == "event":
            target = self.world._write_event(db, data, actor, reason)
        else:
            target = self.world._write_assertion(db, data, actor, reason)
        self.world._touch(db)
        return target
