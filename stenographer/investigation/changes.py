"""Validate evidence and references in a proposed campaign change set."""

import re
from math import isfinite


CHANGE_FILE = "campaign-changes.json"
SCHEMA_VERSION = 1
ENTITY_TYPES = {"character", "player", "item", "location", "faction", "creature", "other"}
CLAIM_TYPES = {"claim", "relationship", "event"}
SUPPORT = {"observed", "reported", "inferred", "speculative", "unresolved"}


def omit_repeated_casting(operations, statements):
    """Drop repeated player-to-character links while preserving explicit corrections."""
    def casting_key(operation):
        if operation.get("type") == "relationship" and operation.get("predicate") == "plays":
            return operation.get("subject_id"), operation.get("object_id")
        return None

    known = {casting_key(statement) for statement in statements}
    changes = []
    for operation in operations:
        key = casting_key(operation)
        if key is not None and operation["op"] == "add":
            if key in known:
                continue
            known.add(key)
        changes.append(operation)
    return changes


def text(value):
    return isinstance(value, str) and bool(value.strip())


def stable_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,95}", value) is not None


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_changes(document, session, segment_ids, memory, *, reserved_ids=()):
    headers = {"schema_version", "session_id", "run_id", "base_memory_version", "operations"}
    require(isinstance(document, dict) and document.keys() == headers, "Invalid campaign change set fields.")
    require(type(document["schema_version"]) is int and document["schema_version"] == SCHEMA_VERSION,
            "Unsupported campaign change schema.")
    require(document["session_id"] == session["id"] and document["run_id"] == session["run_id"],
            "Campaign changes refer to a different session or run.")
    require(document["base_memory_version"] == memory["version"], "Campaign changes refer to a different memory version.")
    operations = document["operations"]
    require(isinstance(operations, list), "Campaign operations must be an array.")

    entities = {entry["id"] for entry in memory["entities"]}
    statements = {entry["id"] for entry in memory["statements"]}
    used_ids = entities | statements | set(reserved_ids)
    superseded = set()
    for operation in operations:
        require(isinstance(operation, dict), "Each campaign operation must be an object.")
        kind = operation.get("op")
        common = {"op", "id", "evidence"}
        ident = operation.get("id")
        require(stable_id(ident) and ident not in used_ids, "Campaign operation IDs must be unique stable identifiers.")
        evidence = operation.get("evidence")
        require(isinstance(evidence, list) and evidence, "Each campaign operation must cite source evidence.")
        for cite in evidence:
            require(isinstance(cite, dict) and cite.keys() == {"session_id", "run_id", "segment_id"}
                    and cite["session_id"] == session["id"] and cite["run_id"] == session["run_id"]
                    and isinstance(cite["segment_id"], str) and cite["segment_id"] in segment_ids,
                    "Campaign evidence must cite an existing segment from this session and run.")
        used_ids.add(ident)

        def known_entity(value):
            return stable_id(value) and value in entities

        if kind == "add_entity":
            require(operation.keys() == common | {"type", "name", "aliases"}
                    and text(operation["type"]) and operation["type"] in ENTITY_TYPES and text(operation["name"])
                    and isinstance(operation["aliases"], list) and all(text(alias) for alias in operation["aliases"]),
                    "Invalid entity proposal.")
            entities.add(ident)
            continue
        if kind == "add_alias":
            require(operation.keys() == common | {"entity_id", "alias"} and known_entity(operation["entity_id"])
                    and text(operation["alias"]), "Invalid entity alias proposal.")
            continue
        require(kind in ("add", "correct", "retract"), "Unknown campaign operation.")
        fields = common | {"text"}
        if kind in ("correct", "retract"):
            fields = fields | {"supersedes"}
            target = operation.get("supersedes")
            require(stable_id(target) and target in statements and target not in superseded,
                    "Corrections and retractions must reference a distinct statement from the input memory.")
            superseded.add(target)
        require(text(operation.get("text")), "Campaign statements need a readable explanation.")
        if kind == "retract":
            require(operation.keys() == fields, "Invalid retraction fields.")
            continue
        record_type = operation.get("type")
        require(text(record_type) and record_type in CLAIM_TYPES and text(operation.get("support"))
                and operation["support"] in SUPPORT, "Invalid statement type or evidence classification.")
        fields = fields | {"type", "support"}
        if record_type == "relationship":
            require(operation.keys() == fields | {"subject_id", "predicate", "object_id"}
                    and known_entity(operation["subject_id"]) and stable_id(operation["predicate"])
                    and known_entity(operation["object_id"]), "Invalid relationship or unknown endpoint.")
        elif record_type == "event":
            event_fields = fields | {"event_type", "participants"}
            require(event_fields <= operation.keys() <= event_fields | {"quantity"} and stable_id(operation["event_type"])
                    and isinstance(operation["participants"], list), "Invalid event proposal.")
            item_transfer = operation["event_type"] == "item_transfer"
            for participant in operation["participants"]:
                require(isinstance(participant, dict) and participant.keys() == {"role", "entity_id"}
                        and stable_id(participant["role"])
                        and (known_entity(participant["entity_id"]) or
                             item_transfer and participant["role"] in ("giver", "recipient")
                             and participant["entity_id"] is None),
                        "Invalid event participant or unknown entity.")
            if item_transfer:
                require(sorted(entry["role"] for entry in operation["participants"]) == ["giver", "item", "recipient"],
                        "An item transfer requires one item, one giver, and one recipient.")
            if "quantity" in operation:
                quantity = operation["quantity"]
                require(isinstance(quantity, dict) and quantity.keys() == {"amount", "unit"}
                        and type(quantity["amount"]) in (int, float) and 0 < quantity["amount"] <= 1e12
                        and isfinite(quantity["amount"]) and text(quantity["unit"]), "Invalid event quantity.")
        else:
            require(operation.keys() == fields | {"subject_id"} and known_entity(operation["subject_id"]),
                    "Invalid claim or unknown subject.")
