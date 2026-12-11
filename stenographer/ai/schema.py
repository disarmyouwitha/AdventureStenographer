"""Versioned, provider-neutral structured output schemas and task prompts."""

import argparse
import json
from pathlib import Path

from .contracts import FULL_PROMPT_VERSIONS, FULL_RESULT_COUNT, PROMPT_VERSIONS, SCHEMA_VERSION, task_name
from ..contracts.session_package import MAX_TIMESTAMP
from ..world.model import EVENT_KINDS, KINDS, PREDICATES


UUID = {"type": "string", "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}
NULLABLE_ID = {"anyOf": [UUID, {"type": "null"}]}
REVISION = {"type": "integer", "minimum": 0, "maximum": 2**31 - 1}


def string(limit, minimum=1):
    return {"type": "string", "minLength": minimum, "maxLength": limit}


def enumeration(values):
    return {"type": "string", "enum": sorted(values)}


def collection(item, minimum, maximum, *, unique=False):
    return {"type": "array", "items": item, "minItems": minimum, "maxItems": maximum, "uniqueItems": unique}


def record(properties, required=None):
    return {"type": "object", "properties": properties, "required": list(properties) if required is None else list(required),
            "additionalProperties": False}


def proofreading():
    common = {"segment_id": UUID, "segment_revision": REVISION, "reason": string(1000),
              "evidence": collection(UUID, 1, 8, unique=True)}
    offset = {"type": "integer", "minimum": 0, "maximum": 12000}
    correction = record({"kind": enumeration({"word_correction"}), **common,
                         "start": offset, "end": offset, "original": string(160), "replacement": string(160)})
    boundary = record({"kind": enumeration({"speaker_boundary"}), **common,
                       "evidence": collection(UUID, 2, 8, unique=True)})
    return {"oneOf": [correction, boundary]}


def semantic():
    anchor = record({"run_id": string(512), "segment_id": UUID, "segment_revision": REVISION})

    def proposal(kind, payload, roles):
        return record({"kind": enumeration({kind}), "payload": payload, "evidence": collection(anchor, 1, 12, unique=True),
                       "uncertainty": string(1000, 0), "unresolved": record({role: string(160) for role in roles}, ())},
                      ("kind", "payload", "evidence"))

    entity = proposal("entity", record({"kind": enumeration(KINDS), "name": string(160),
        "description": string(4000, 0), "character_role": enumeration({"pc", "npc"}), "player_id": NULLABLE_ID},
        ("kind", "name")), ("player_id",))
    roles = ("item_id", "giver_id", "recipient_id")
    event = proposal("event", record({"kind": enumeration(EVENT_KINDS), "title": string(160),
        "at_ms": {"type": "integer", "minimum": 0, "maximum": MAX_TIMESTAMP}, "ordinal": REVISION,
        **{role: NULLABLE_ID for role in roles}}, ("kind", "title", "at_ms")), roles)
    roles = ("subject_id", "object_id")
    relation = proposal("relationship", record({"predicate": enumeration(PREDICATES),
        "state": enumeration({"confirmed", "rumor", "disputed"}), **{role: NULLABLE_ID for role in roles}},
        ("predicate",)), roles)
    return {"oneOf": [entity, event, relation]}


def full_proofreading():
    line = {"segment_id": UUID, "segment_revision": REVISION}
    cited = {**line, "evidence": collection(UUID, 1, 8, unique=True), "reason": string(500)}
    return {"oneOf": [
        record({"kind": enumeration({"cleanup"}), **line, "text": string(10000)}),
        record({"kind": enumeration({"character", "speaker_character", "player"}), **cited, "identity_id": UUID}),
        record({"kind": enumeration({"listen"}), **cited}),
    ]}


def schema_for(task, version=SCHEMA_VERSION, prompt_version=None):
    if version != SCHEMA_VERSION:
        raise ValueError("Unsupported structured result schema version.")
    task = task_name(task)
    full = prompt_version == FULL_PROMPT_VERSIONS[task]
    variant = (full_proofreading() if full else proofreading()) if task == "proofread" else semantic()
    document = record({"suggestions": collection(variant, 0, FULL_RESULT_COUNT if full else 48)})
    return {"$schema": "https://json-schema.org/draft/2020-12/schema",
            "title": f"AdventureStenographer {task} v{version}", **document}


def prompt_for(task, version=None):
    expected = PROMPT_VERSIONS[task_name(task)]
    if version is not None and version not in {expected, FULL_PROMPT_VERSIONS[task]}:
        raise ValueError("Unsupported task prompt version.")
    return (Path(__file__).with_name("prompts") / ((version or expected) + ".txt")).read_text(encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", choices=sorted(PROMPT_VERSIONS))
    parser.add_argument("format", choices=("prompt", "schema"))
    args = parser.parse_args()
    if args.format == "schema":
        print(json.dumps(schema_for(args.task), indent=2))
    else:
        print(prompt_for(args.task), end="")


if __name__ == "__main__":
    main()
