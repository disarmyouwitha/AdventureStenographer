"""Apply routine cleanup and keep uncertain attribution reviewable in the transcript."""

from collections import Counter
import json
import logging
from uuid import uuid4

from ..contracts.session_package import PackageError
from ..web.library import Conflict, Missing, now, require_id
from ..world.model import choice, number, text
from ..world.semantic import digest, encode
from .editorial import campaign_roster, editorial_source


SPEAKER_SCOPED = {"player", "speaker_character"}
CHARACTER_KINDS = {"character", "speaker_character"}


def cleanup_actor(job_id):
    return f"AI cleanup {job_id}"


def validate_record(record, lines, roster):
    if not isinstance(record, dict):
        raise PackageError("Expected a transcript edit or review item.")
    kind = choice(record.get("kind"), {"cleanup", "listen", "player"} | CHARACTER_KINDS)
    target = require_id(record.get("segment_id"))
    line = lines.get(target)
    if line is None or number(record.get("segment_revision")) != line["segment_revision"]:
        raise PackageError("Review must cite a current transcript line.")
    speaker = line["speaker_label"]
    key = (kind, speaker if kind in SPEAKER_SCOPED else target)
    if kind == "cleanup":
        if set(record) != {"kind", "segment_id", "segment_revision", "text"} or not line["editable"]:
            raise PackageError("Automatic cleanup must target an untouched line.")
        updated = text(record["text"], 10000)
        if any(char in updated for char in ("\n", "\r", "\0")):
            raise PackageError("Cleanup must preserve the transcript line boundary.")
        return key, updated
    expected = {"kind", "segment_id", "segment_revision", "reason", "evidence"}
    identity = None
    if kind != "listen":
        expected.add("identity_id")
        identity = roster["character" if kind in CHARACTER_KINDS else kind].get(require_id(record.get("identity_id")))
        if (identity is None or kind in SPEAKER_SCOPED and not speaker
                or kind == "player" and line["physical_player"]
                or kind in CHARACTER_KINDS and line["portrayed_character"]):
            raise PackageError("An identity suggestion needs an available roster entry and unresolved target.")
    if set(record) != expected:
        raise PackageError("Invalid transcript review fields.")
    evidence = record["evidence"]
    if not isinstance(evidence, list) or not 1 <= len(evidence) <= 8:
        raise PackageError("Cite the target and up to seven supporting lines.")
    cited = {require_id(ident) for ident in evidence}
    if len(cited) != len(evidence) or target not in cited or not cited <= lines.keys():
        raise PackageError("Review evidence must cite distinct lines from this transcript.")
    return key, ({"kind": kind, "segment_id": target, "speaker_label": speaker,
                  "identity": identity, "reason": text(record["reason"], 500)}, evidence)


def complete_review(db, library, job_id, context, output):
    session, run = context["session_id"], context["run_id"]
    if library.transcript_version(db, session) != context["source_version"]:
        raise Conflict("The transcript changed during AI review. Run review on the current transcript.")
    lines = {line["segment_id"]: line for line in context["segments"]}
    roster = {kind: {entry["id"]: entry for entry in context[kind + "s"]} for kind in ("character", "player")}
    revisions = {ident: line["segment_revision"] for ident, line in lines.items()}
    valid, conflicts, rejected = {}, set(), Counter()
    for record in output:
        try:
            key, value = validate_record(record, lines, roster)
        except PackageError as error:
            rejected[str(error)] += 1
            continue
        if key in valid:
            if key[0] == "cleanup" and valid[key] != value:
                conflicts.add(key)
            elif key[0] not in {"cleanup", "listen"} and valid[key][0]["identity"] != value[0]["identity"]:
                conflicts.add(key)
        valid.setdefault(key, value)
    for key in conflicts:
        del valid[key]
    if conflicts:
        rejected["Conflicting results for a line or speaker"] += len(conflicts)
    if rejected:
        logging.getLogger(__name__).warning("Transcript review %s skipped proposals: %s", job_id, dict(rejected))
        if not valid:
            raise PackageError("The full-session review returned no valid records.")
    edits = {target: item for (kind, target), item in valid.items() if kind == "cleanup"}
    pending = [item for (kind, _), item in valid.items() if kind != "cleanup"]

    for target, content in edits.items():
        result = library.revise_dialogue_in_transaction(db, {
            "session_id": session, "run_id": run, "segment_id": target,
            "text": content, "revision": revisions[target],
        }, actor=cleanup_actor(job_id), original_text=lines[target]["text"])
        revisions[target] = result["revision"]

    for item, evidence in pending:
        item["revisions"] = {ident: revisions[ident] for ident in evidence}
        identity = item["identity"]["id"] if item["identity"] else None
        signature = digest([session, run, item["kind"], item["segment_id"], identity, item["revisions"]])
        if not db.execute("SELECT 1 FROM ai_attribution WHERE signature=?", (signature,)).fetchone():
            db.execute("INSERT INTO ai_attribution VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL)",
                       (str(uuid4()), job_id, signature, session, run, encode(item)))

    return bool(rejected)

def review_items(db, library, session_id, run_id):
    rows = db.execute("""SELECT a.id, a.payload, a.status FROM ai_attribution a JOIN ai_jobs j ON j.id=a.job_id
                         WHERE a.session_id=? AND a.run_id=?
                         ORDER BY j.updated_at DESC, a.id""", (session_id, run_id))
    result = {}
    for row in rows:
        item = json.loads(row["payload"])
        key = (item["kind"], item["speaker_label"] if item["kind"] in SPEAKER_SCOPED else item["segment_id"])
        result.setdefault(key, {"id": row["id"], **item} if row["status"] == "pending" else None)
    items = [item for item in result.values() if item is not None]
    source = editorial_source(db, library, session_id, run_id,
                              {ident for item in items for ident in item["revisions"]})
    return [{key: value for key, value in item.items() if key != "revisions"} for item in items if is_current(item, source)]


def is_current(item, source):
    target = source.get(item["segment_id"])
    return (target is not None and all(source.get(ident, {}).get("revision") == rev
            for ident, rev in item["revisions"].items())
            and not (item["kind"] in CHARACTER_KINDS and target["portrayed_character"])
            and not (item["kind"] == "player" and target["physical_player"]))


def decide_review(db, library, world, data, actor):
    ident = require_id(data.get("id"))
    decision = choice(data.get("decision"), {"accepted", "rejected"})
    row = db.execute("SELECT * FROM ai_attribution WHERE id=?", (ident,)).fetchone()
    if row is None:
        raise Missing("This transcript review item was not found.")
    if row["status"] != "pending":
        raise Conflict("This review item has already been decided.")
    item = json.loads(row["payload"])
    if decision == "accepted":
        source = editorial_source(db, library, row["session_id"], row["run_id"], set(item["revisions"]))
        if item["kind"] == "listen" or not is_current(item, source):
            raise Conflict("The transcript or attribution changed. Review the current line.")
        identity = item["identity"]["id"]
        directory = campaign_roster(db, library.campaign_id, row["session_id"])
        is_character = item["kind"] in CHARACTER_KINDS
        name = next((entry["name"] for entry in directory["characters" if is_character else "players"]
                     if entry["id"] == identity), None)
        if name != item["identity"]["name"]:
            raise Conflict("The suggested roster entry changed. Review the current roster.")
        if is_character:
            if db.execute("SELECT 1 FROM characters WHERE id=?", (identity,)).fetchone() is None:
                # This human acceptance links the canonical character to the Workshop.
                db.execute("INSERT INTO characters (id, name) VALUES (?, ?)", (identity, name))
            scope = "speaker" if item["kind"] == "speaker_character" else "segment"
            target = item["speaker_label"] if scope == "speaker" else item["segment_id"]
            assignment = db.execute("""SELECT COALESCE(MAX(revision), 0) FROM character_assignments
                                       WHERE session_id=? AND scope=? AND target=?""",
                                    (row["session_id"], scope, target)).fetchone()[0]
            library.assign_character_in_transaction(db, {"session_id": row["session_id"], "scope": scope,
                "target": target, "character_id": identity, "revision": assignment})
        else:
            world.map_speaker_in_transaction(db, row["session_id"], item["speaker_label"], identity)
    db.execute("UPDATE ai_attribution SET status=?, decided_by=?, decided_at=? WHERE id=?",
               (decision, text(actor, 120), now(), ident))
    return {"status": decision}
