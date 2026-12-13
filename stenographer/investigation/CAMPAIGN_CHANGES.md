# Campaign changes v1

Write `output/campaign-changes.json` as a JSON object with exactly five fields.

| Field | Value |
| --- | --- |
| `schema_version` | Integer `1` |
| `session_id`, `run_id` | Copy from `input/session.json` |
| `base_memory_version` | Copy `version` from `memory/campaign.json`, including null if this run starts without a reviewed snapshot |
| `operations` | The evidence-backed changes from this session, in dependency order |

Every operation needs an `op`, a unique `id`, and a nonempty `evidence` array. Use lowercase stable IDs up to 96 characters, with letters, digits, underscores, or hyphens. Use an existing entity's ID from memory when referring to it. Each evidence entry contains only `session_id`, `run_id`, and `segment_id`, drawn from the current session's canonical source. Choose a few strong anchors per change.

| Operation | Additional fields |
| --- | --- |
| `add_entity` | `type`, `name`, `aliases` (an array of strings) |
| `add_alias` | `entity_id`, `alias` |
| `add` | The statement fields below |
| `correct` | The statement fields below plus `supersedes`, the ID of the earlier statement from memory |
| `retract` | `supersedes` and `text` explaining why the earlier statement needs review |

Use these entity types: `character`, `player`, `item`, `location`, `faction`, `creature`, `other`. Name a physical player and the character they portray separately. Use `other` for a recurring thread or term when it needs an identity. Record evidence-supported spelling variants as aliases.

Every statement has `type`, `text`, and `support`. Use `observed`, `reported`, `inferred`, `speculative`, or `unresolved` for support. This describes the source of the claim. Human review is separate.

- A `claim` also has `subject_id`.
- A `relationship` also has `subject_id`, `predicate`, and `object_id`. Use reusable predicate names like `plays`, `member_of`, and `located_in`. Keep the direction consistent. For example, the subject of `plays` is the player.
- An `event` also has `event_type` and `participants`. Each participant has `role` and `entity_id`. An `item_transfer` requires exactly one each of the `item`, `giver`, and `recipient` roles. Use null for an unknown giver or recipient. Supply an optional `quantity` with positive numeric `amount` and a text `unit` when the count is supported. The order and timing come from source evidence.

Introduce new entities before referring to them. A correction or retraction proposes a new operation with its own ID so the prior statement and its evidence can be retained. Leave unresolved identity matches as claims for review. An empty `operations` array is valid if the session yields no supported changes.

For example, a relationship operation in which the two entities already exist could look like this. Substitute real source IDs from the input.

```json
{
  "op": "add",
  "id": "s12-rel-player-portrays-character",
  "type": "relationship",
  "subject_id": "player-example",
  "predicate": "plays",
  "object_id": "character-example",
  "text": "The player introduces this character as their own.",
  "support": "reported",
  "evidence": [
    {"session_id": "<session ID>", "run_id": "<run ID>", "segment_id": "<segment ID>"}
  ]
}
```
