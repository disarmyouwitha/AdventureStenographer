# Transcript cleanup and World AI

**Clean transcript with AI** sends the complete saved session to a long-context
Codex model. The Workshop applies routine corrections as audited dialogue
revisions and preserves original transcription and human edits. The transcript's
**Review suggestions** filter shows uncertain lines and proposed speaker
identities. Accept a player mapping for a diarization label, a default character
for that speaker, or a character on one line. Play the source audio or edit
dialogue when needed. The model uses the Workshop character directory, eligible
World players, confirmed mappings, and campaign spellings as reference.

**Analyze session for World** sends the current transcript, including applied
cleanup and accepted attribution, with chronologically scoped campaign context.
Sol traces context across the full session. Humans still approve new World
records. Both tasks can run while Wintermute is offline.

## Try it with synthetic data

From the repository root, in the first terminal:

```sh
umask 077
demo=$(mktemp -d)
python3 -m stenographer.world.demo "$demo/data" --pending-transfer
python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$demo/ai.token"
printf 'Preview directory %s\n' "$demo"
python3 -m stenographer.web --world --data-dir "$demo/data" --ai-token-file "$demo/ai.token"
```

Open the loopback address printed by the app and select **AI jobs**. Choose *The Bell at Glass Quay* and queue proofreading. Leave the range blank for the whole transcript or choose numbered lines. For World extraction, choose up to 48 consecutive lines from a registered session. Queue submission checks that the transcript still matches the revision loaded by the operator.

In a second terminal, use the preview directory printed above:

```sh
python3 -m stenographer.ai.worker --server http://127.0.0.1:8765 \
    --token-file "$demo_dir/ai.token" --watch
```

Open a job and refresh it. The fixture suggests a spelling correction and flags a same-label question and reply for audio review. Open the source link, then approve, edit and approve, defer, or reject a correction. Approval creates an ordinary transcript revision. World extraction results appear in **Review**, where they remain proposals until a human decision. Failed or cancelled chunks retain their status, and failed chunks can be retried independently.

The fixture provider is deterministic and runs locally. It uses bounded chunks, stable line references, read-only overlap and a separate bearer token. This preview uses SQLite by default. For rehearsal MySQL, apply the migrations and pass a private settings file with `--mysql-config`.

## Hosted Codex on Ranna

Use a Codex CLI installation signed in as the worker's OS user. On the invite-only web service, add `--codex-ai --ai-token-file /path/to/ai.token`. Use a mode-0600 token distinct from the transcription token. Run the [AI service template](../../deploy/gandi/stenographer-ai.service) with the same token. The worker connects to the app's loopback listener. The public host cannot claim AI jobs.

The worker uses `gpt-6.1-sol` by default. Set `STENOGRAPHER_CODEX_MODEL` on the
web service to queue jobs with a different long-context Codex model available to
the worker's account. Use an approved external processing account. New jobs use
one request per session. The serialized input budget is 800,000 UTF-8 bytes.
Oversized sessions stop at queue submission with an explanation. Performance
and correction coverage on real long sessions still need qualification.

Run `STENOGRAPHER_TEST_CODEX=1 python3 -m unittest stenographer.ai.test_ai.AITests.test_hosted_codex_keeps_worker_access_local_and_requires_review`
to check synthetic live cleanup and World proposal approval. Run
`python3 -m unittest stenographer.ai.test_full_review` for deterministic coverage
of full-session snapshots, cleanup, stale revisions and inline attribution.

For a hosted upgrade, back up the library and apply migration 006 for MySQL
using the existing migration command before restarting the web and AI worker
services together. SQLite initializes the additional table when the library
opens. Existing jobs keep their saved prompts and review behavior.

## Provider contract

Each queued snapshot records a task, prompt version, output schema version, provider and model. A provider receives a `GenerationRequest` and can call `instructions()` and `output_schema()`. It returns the list in the structured `suggestions` envelope. The server independently checks IDs, revisions, text revision and edit scope, and World invariants before staging any result.

```sh
python3 -m stenographer.ai.schema proofread prompt
python3 -m stenographer.ai.schema proofread schema
python3 -m stenographer.ai.schema extract schema
```

Run `python3 -m stenographer.ai.evaluate` for the local fixture baseline.
The report counts exact editorial suggestions and typed ownership proposals,
lists missing or unexpected results, and flags confirmed suggestions anchored to
the fixture's rumor or theory scenes. Other World expectations are listed
separately. The result describes the synthetic fixture's coverage.
