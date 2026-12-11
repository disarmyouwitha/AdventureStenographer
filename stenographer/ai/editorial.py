"""Bounded editorial snapshots and evidence-checked suggestions."""

import json
from uuid import uuid4

from .contracts import AI_RESULT_LIMIT
from ..contracts.session_package import PackageError
from ..web.library import Missing, require_id
from ..world.model import number, text
from ..world.semantic import digest, encode


CORE_LINES = 24
CORE_CHARACTERS = 12000
OVERLAP_LINES = 2
OVERLAP_CHARACTERS = 2000
MAX_CHUNKS = 1000


def _attribution(db, campaign, session_id, run_id):
    assignments = {}
    for row in db.execute(
        """SELECT a.scope, a.target, a.character_id, c.name FROM character_assignments a
           LEFT JOIN characters c ON c.id=a.character_id WHERE a.session_id=? ORDER BY a.revision DESC""",
        (session_id,),
    ):
        assignments.setdefault((row["scope"], row["target"]),
                               {"id": row["character_id"], "name": row["name"]} if row["character_id"] else None)
    people = {row["speaker_label"]: {"id": row["player_id"], "name": row["name"]} for row in db.execute(
        """SELECT m.speaker_label, m.player_id, e.name FROM world_speakers m JOIN world_entities e
           ON m.campaign_id=e.campaign_id AND m.player_id=e.id
           WHERE m.campaign_id=? AND m.session_id=? AND m.run_id=?""", (campaign, session_id, run_id),
    )}
    return assignments, people


def _people_for(line, assignments, people):
    speaker = line.get("speaker")
    character = assignments.get(("segment", line["id"])) or assignments.get(("speaker", speaker))
    return {"physical_player": people.get(speaker), "portrayed_character": character}


def campaign_roster(db, campaign, session_id):
    session = db.execute("SELECT sequence FROM world_sessions WHERE campaign_id=? AND id=?",
                         (campaign, session_id)).fetchone()
    entities = [dict(row) for row in db.execute(
        """SELECT e.id, e.name, e.kind, e.player_id FROM world_entities e
           LEFT JOIN world_sessions s ON s.campaign_id=e.campaign_id AND s.id=e.introduced_session_id
           WHERE e.campaign_id=? AND e.kind IN ('character','player')
           AND (e.introduced_session_id IS NULL OR s.sequence<=?) ORDER BY e.name, e.id""",
        (campaign, session["sequence"] if session else -1))]
    directory = {row["id"]: {"id": row["id"], "name": row["name"], "player_id": None} for row in db.execute(
        """SELECT c.id, c.name FROM characters c LEFT JOIN world_entities e ON e.campaign_id=? AND e.id=c.id
           LEFT JOIN world_sessions s ON s.campaign_id=e.campaign_id AND s.id=e.introduced_session_id
           WHERE e.introduced_session_id IS NULL OR s.sequence<=? ORDER BY c.name, c.id""",
        (campaign, session["sequence"] if session else -1))}
    # A name already in the Workshop takes precedence when it shares a canonical ID.
    for entry in entities:
        if entry["kind"] != "character" or len(entry["name"]) > 120:
            continue
        identity = directory.setdefault(entry["id"], {"id": entry["id"], "name": entry["name"]})
        identity["player_id"] = entry["player_id"]
    return {"characters": list(directory.values()),
            "players": [{"id": entry["id"], "name": entry["name"]} for entry in entities
                        if entry["kind"] == "player" and session is not None]}


def editorial_contexts(db, campaign, session_id, first=None, last=None, *, full=False):
    """Chunk the requested range, retaining adjacent lines only as reading context."""
    source = db.execute("SELECT run_id, transcript FROM sessions WHERE id=?", (session_id,)).fetchone()
    if source is None:
        raise Missing("Choose a saved transcript before proofreading.")
    segments = json.loads(source["transcript"])["segments"]
    if not segments:
        raise PackageError("There are no transcript lines to proofread.")
    by_id = {segment["id"]: index for index, segment in enumerate(segments)}
    if any(ident is not None and require_id(ident) not in by_id for ident in (first, last)):
        raise PackageError("The selected range does not belong to this transcript.")
    start, end = by_id.get(first, 0), by_id.get(last, len(segments) - 1) + 1
    if start >= end:
        raise PackageError("Choose a range in transcript order.")
    query = """SELECT r.segment_id, r.revision, r.text FROM dialogue_revisions r JOIN (
                   SELECT segment_id, max(revision) AS revision FROM dialogue_revisions
                   WHERE session_id=? GROUP BY segment_id) latest
               ON latest.segment_id=r.segment_id AND latest.revision=r.revision WHERE r.session_id=?"""
    revisions = {row["segment_id"]: row for row in db.execute(query, (session_id, session_id))}
    assignments, people = _attribution(db, campaign, session_id, source["run_id"])

    def read_line(index, editable):
        original = segments[index]
        edit = revisions.get(original["id"])
        return {"segment_id": original["id"], "segment_revision": edit["revision"] if edit else 0,
                "text": edit["text"] if edit else original["text"], "speaker_label": original.get("speaker"),
                "start_ms": original["start_ms"], "editable": editable, **_people_for(original, assignments, people)}

    context_revision = db.execute("SELECT revision FROM world_campaigns WHERE id=?", (campaign,)).fetchone()
    terms = _terms(db, campaign, session_id)
    if full:
        roster = campaign_roster(db, campaign, session_id)
        yield {"campaign_id": campaign, "session_id": session_id, "run_id": source["run_id"],
               "segments": [read_line(i, segments[i]["id"] not in revisions) for i in range(start, end)],
               **roster, "aliases": terms,
               "context_revision": context_revision["revision"] if context_revision else None}
        return
    # Individual unusually long lines can be inspected using a human edit.
    # Counting and iteration preserve the exact span of every submitted line.
    chunks = 0
    position = start
    while position < end:
        if chunks == MAX_CHUNKS:
            raise PackageError("Select a shorter transcript range.")
        core = []
        used = 0
        before = position
        while position < end and len(core) < CORE_LINES:
            line = read_line(position, True)
            size = len(line["text"])
            if size > CORE_CHARACTERS:
                raise PackageError("A selected line exceeds the proofreading chunk limit.")
            if used + size > CORE_CHARACTERS:
                break
            core.append(line)
            used += size
            position += 1
        preceding = read_overlap(read_line, range(before - 1, max(-1, before - OVERLAP_LINES - 1), -1))
        following = read_overlap(read_line, range(position, min(len(segments), position + OVERLAP_LINES)))
        lines = [*reversed(preceding), *core, *following]
        heard = " ".join(line["text"].casefold() for line in lines)
        aliases = [term for term in terms if term["term"].casefold() in heard][:40]
        chunks += 1
        yield {"campaign_id": campaign, "session_id": session_id, "run_id": source["run_id"], "segments": lines,
               "aliases": aliases, "context_revision": context_revision["revision"] if context_revision else None}


def read_overlap(read_line, indices):
    result = []
    remaining = OVERLAP_CHARACTERS
    for idx in indices:
        line = read_line(idx, False)
        length = len(line["text"])
        if length > remaining:
            break
        result.append(line)
        remaining -= length
    return result


def _terms(db, campaign, session_id):
    session = db.execute("SELECT sequence FROM world_sessions WHERE campaign_id=? AND id=?",
                         (campaign, session_id)).fetchone()
    limit = session["sequence"] if session else -1
    return [dict(row) for row in db.execute(
        """SELECT t.term, t.preferred FROM world_terms t LEFT JOIN world_sessions s
           ON s.campaign_id=t.campaign_id AND s.id=t.session_id
           WHERE t.campaign_id=? AND (t.session_id IS NULL OR s.sequence<=?) ORDER BY t.term_key, t.id""",
        (campaign, limit))]


def stage_editorial(db, job_id, context, output):
    if not isinstance(output, list) or len(output) > 48 or len(encode(output)) > AI_RESULT_LIMIT:
        raise PackageError("The proofreading result exceeds its limit.")
    lines = {row["segment_id"]: row for row in context["segments"]}
    order = {ident: index for index, ident in enumerate(lines)}
    for suggestion in output:
        if not isinstance(suggestion, dict):
            raise PackageError("Expected a structured proofreading suggestion.")
        kind = suggestion.get("kind")
        common = {"kind", "segment_id", "segment_revision", "reason", "evidence"}
        patch_keys = {"start", "end", "original", "replacement"} if kind == "word_correction" else set()
        if not isinstance(kind, str) or kind not in {"word_correction", "speaker_boundary"} or set(suggestion) != common | patch_keys:
            raise PackageError("Invalid proofreading suggestion fields.")
        segment_id = require_id(suggestion["segment_id"])
        source = lines.get(segment_id)
        revision = number(suggestion["segment_revision"])
        if source is None or not source["editable"] or source["segment_revision"] != revision:
            raise PackageError("The suggestion must target a current, editable line in this chunk.")
        note = text(suggestion["reason"], 1000)
        evidence = suggestion["evidence"]
        if not isinstance(evidence, list) or not 1 <= len(evidence) <= 8:
            raise PackageError("Cite lines from the selected chunk.")
        if any(require_id(ident) not in lines for ident in evidence) or segment_id not in evidence:
            raise PackageError("Proofreading evidence must include the target line.")
        evidence_ids = set(evidence)
        if len(evidence_ids) != len(evidence):
            raise PackageError("Cite each supporting line once.")
        if kind == "speaker_boundary" and not any(
            abs(order[ident] - order[segment_id]) == 1 and source["speaker_label"]
            and lines[ident]["speaker_label"] == source["speaker_label"] for ident in evidence_ids
        ):
            raise PackageError("A boundary flag must cite a neighboring line with the same diarization label.")
        fields = ("segment_id", "segment_revision", "start_ms", "speaker_label", "text", "physical_player", "portrayed_character")
        references = [{key: row[key] for key in fields} for row in context["segments"] if row["segment_id"] in evidence_ids]
        patch = {}
        if kind == "word_correction":
            start = number(suggestion["start"], len(source["text"]))
            end = number(suggestion["end"], len(source["text"]))
            original, replacement = suggestion["original"], text(suggestion["replacement"], 160)
            if not isinstance(original, str) or not 1 <= end - start <= 160 or source["text"][start:end] != original:
                raise PackageError("The proposed replacement must match the original span.")
            if original == replacement or any(char in replacement for char in ("\n", "\r")):
                raise PackageError("Propose a changed phrase on the same line.")
            patch = {"start": start, "end": end, "original": original, "replacement": replacement}
        signature = digest([context["session_id"], context["run_id"], segment_id, revision, kind, patch])
        if db.execute("SELECT 1 FROM ai_editorial WHERE signature=?", (signature,)).fetchone():
            continue
        db.execute("""INSERT INTO ai_editorial VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)""",
                   (str(uuid4()), job_id, signature, context["session_id"], context["run_id"], segment_id,
                    revision, kind, encode(references), encode(patch), note))


def editorial_source(db, library, session_id, run_id, evidence_ids):
    """Load current evidence once for an entire job's bounded set of citations."""
    if not evidence_ids:
        return {}
    source = db.execute("SELECT run_id, transcript FROM sessions WHERE id=?", (session_id,)).fetchone()
    if source is None or source["run_id"] != run_id:
        return {}
    lines = [line for line in json.loads(source["transcript"])["segments"] if line["id"] in evidence_ids]
    assignments, people = _attribution(db, library.campaign_id, session_id, run_id)
    _, edits = library._latest_transcript_changes(db, session_id)
    return {line["id"]: {"revision": edits[line["id"]]["revision"] if line["id"] in edits else 0,
                         "text": edits[line["id"]]["text"] if line["id"] in edits else line["text"],
                         **_people_for(line, assignments, people)} for line in lines}


def current_editorial_line(source, target_id, evidence, applied_revision=None):
    for cite in evidence:
        ident = cite["segment_id"]
        line = source.get(ident)
        expected = applied_revision if ident == target_id and applied_revision is not None else cite["segment_revision"]
        if line is None or line["revision"] != expected or any(
            cite.get(role) != line[role] for role in ("portrayed_character", "physical_player")
        ):
            return None
    target = source.get(target_id)
    return (target["revision"], target["text"]) if target is not None else None
