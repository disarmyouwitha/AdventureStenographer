"""Exercise the deployed v1 contract with a held-out two-session synthetic case.

Run from the StenoLab release with its PYTHONPATH. Uses no database connections,
worker jobs, network requests, or model calls. Expected propositions stay here
with the operator, outside the Cleanroom workspace.
"""

from hashlib import sha256
import json
from uuid import NAMESPACE_URL, uuid5

from stenographer.contracts.session_package import normalize_run
from stenographer.investigation.changes import verify_changes
from stenographer.web.campaign import campaign_memory, encoded


SOURCES = (
    (
        "The GM says, 'Tern steps into the yard and the party hears him say, I opened the floodgate.'",
        "You read the posted warrant: 'The reeve ordered the floodgate opened.' The seal has a crack.",
        "Bess says, 'Tern opened it before sunset. I saw his red scarf.'",
        "Cobb says, 'I saw Tern on the south road the whole time. He never came near the gate.'",
        "The GM says, 'You all see the north floodgate wide open and water running through it.'",
        "A player says, 'Maybe the river's haunted. That's my guess, anyway.'",
    ),
    (
        "The GM says, 'In the earlier scene, you saw Vey lift the gate lever. Tern never touched it.'",
        "Tern says, 'I lied about opening it. Vey told me to take the blame.'",
        "The GM says, 'You watch Vey show you how he cast the false seal and wrote the warrant himself.'",
    ),
)


class ApprovedRows:
    """Supply the same serialized review rows MySQL returns, without opening a database."""

    def __init__(self):
        self.rows = []

    def fetchall(self):
        return self.rows

    def execute(self, query, args):
        assert "reviewed_at IS NOT NULL" in query and not args
        return self

    def append(self, session, number, operations):
        self.rows.append({
            "session_id": session["id"], "run_id": session["run_id"],
            "session_number": number, "reviewed_at": f"2026-01-0{number}T12:00:00Z",
            "decisions": encoded(operations),
        })


def source(number):
    dialogue = SOURCES[number - 1]
    digest = sha256("\n".join(dialogue).encode()).hexdigest()
    session = str(uuid5(NAMESPACE_URL, f"stenolab/phase-3a/session/{number}"))
    run_id = str(uuid5(NAMESPACE_URL, f"stenolab/phase-3a/run/{number}"))
    run = {"run_id": run_id, "completed_at": f"2026-01-0{number}T12:00:00Z",
           "model": "synthetic-text", "source": {"sha256": digest}}
    raw = {"language": "en", "segments": [
        {"start": index * 8, "end": index * 8 + 6, "text": line}
        for index, line in enumerate(dialogue)
    ]}
    campaign = str(uuid5(NAMESPACE_URL, "stenolab/phase-3a/campaign"))
    _, canonical = normalize_run(campaign_id=campaign, session_id=session, run=run,
                                 transcript=raw, include_speakers=False)
    return {"id": session, "run_id": run_id}, canonical["segments"]


def records(session, segments):
    def operation(ident, kind, lines, **fields):
        return {"id": ident, "op": kind, **fields, "evidence": [
            {"session_id": session["id"], "run_id": session["run_id"], "segment_id": segments[i - 1]["id"]}
            for i in lines
        ]}
    return operation


def validate(session, segments, memory, operations):
    document = {"schema_version": 1, "session_id": session["id"], "run_id": session["run_id"],
                "base_memory_version": memory["version"], "operations": operations}
    verify_changes(document, session, {s["id"] for s in segments}, memory,
                   reserved_ids={op["id"] for op in memory["history"]})


def main():
    rows = ApprovedRows()
    session, segments = source(1)
    op = records(session, segments)
    first = [
        op(ident, "add_entity", [line], type=kind, name=name, aliases=[])
        for ident, line, kind, name in (
            ("tern", 1, "character", "Tern"), ("warrant", 2, "item", "Posted warrant"),
            ("bess", 3, "character", "Bess"), ("cobb", 4, "character", "Cobb"),
            ("floodgate", 5, "location", "North floodgate"),
        )
    ] + [
        op("heard-tern", "add", [1], type="event", event_type="confession", support="observed",
           participants=[{"role": "speaker", "entity_id": "tern"}],
           text="The party heard Tern confess to opening the floodgate."),
        op("tern-opened", "add", [1, 3], type="claim", subject_id="tern", support="reported",
           text="Tern said he opened the floodgate. Bess claimed she saw him do so."),
        op("read-warrant", "add", [2], type="claim", subject_id="warrant", support="observed",
           text="The posted warrant has a cracked seal and reads that the reeve ordered the gate opened."),
        op("reeve-ordered", "add", [2], type="claim", subject_id="warrant", support="reported",
           text="The warrant attributes the order to the reeve. The provenance of the warrant is uncertain."),
        op("cobb-alibi", "add", [4], type="claim", subject_id="cobb", support="reported",
           text="Cobb says Tern was on the south road throughout."),
        op("accounts-conflict", "add", [3, 4], type="claim", subject_id="tern", support="unresolved",
           text="Bess and Cobb give incompatible accounts of Tern's location."),
        op("open-gate", "add", [5], type="claim", subject_id="floodgate", support="observed",
           text="The north floodgate is visibly open and water is flowing through it."),
    ]
    empty = campaign_memory(rows)
    validate(session, segments, empty, first)
    misleading = op("unsupported-control", "add", [5], type="claim", subject_id="tern",
                    support="observed", text="The party watched Tern open the gate.")
    validate(session, segments, empty, first + [misleading])
    stale = misleading | {"evidence": [dict(misleading["evidence"][0], segment_id="nonexistent")]}
    try:
        validate(session, segments, empty, first + [stale])
    except ValueError as error:
        assert "existing segment" in str(error)
    else:
        raise AssertionError("The contract accepted an invalid anchor.")

    rows.append(session, 1, first)
    previous = campaign_memory(rows)
    session, segments = source(2)
    op = records(session, segments)
    second = [
        op("vey", "add_entity", [1], type="character", name="Vey", aliases=[]),
        op("vey-opened", "correct", [1, 2], type="claim", subject_id="vey", support="observed",
           supersedes="tern-opened", text="An authoritative correction identifies Vey as the person who "
           "opened the gate. Tern never touched it and retracted his confession."),
        op("forged-warrant", "correct", [3], type="claim", subject_id="warrant", support="observed",
           supersedes="reeve-ordered", text="Vey forged the warrant. Its text supplies no reliable evidence "
           "that the reeve ordered the gate opened."),
    ]
    validate(session, segments, previous, second)
    rows.append(session, 2, second)
    final = campaign_memory(rows)
    active = {record["id"]: record for record in final["statements"]}
    history = {operation["id"]: operation for operation in final["history"]}
    for ident in ("heard-tern", "read-warrant", "open-gate", "cobb-alibi"):
        assert active[ident] == history[ident]
    for replacement, old in (("vey-opened", "tern-opened"), ("forged-warrant", "reeve-ordered")):
        assert old in history and old not in active
        assert active[replacement]["supersedes"] == old
        assert final["provenance"][old]["introduced_in_session"] == 1
        assert final["provenance"][replacement]["introduced_in_session"] == 2
        assert all(cite["session_id"] == session["id"] for cite in active[replacement]["evidence"])
    assert previous["version"] != final["version"]
    assert "unsupported-control" not in history
    print(json.dumps({
        "v1_cases_replayed": ["observed confession", "reported contents", "conflicting witnesses",
                              "authoritative narration", "false confession corrected", "forged warrant corrected"],
        "observed_assertion_survives": True,
        "superseded_claims_remain_in_history": True,
        "cross_session_provenance_preserved": True,
        "invalid_anchor_rejected": True,
        "valid_but_non_entailing_control_accepted_by_validator": True,
        "semantic_control_verdict": "The anchor shows an open gate and proves nothing about who opened it.",
        "worker_launched": False,
        "database_connected": False,
    }, indent=2))


if __name__ == "__main__":
    main()
