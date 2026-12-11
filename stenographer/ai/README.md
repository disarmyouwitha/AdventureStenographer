# AI processing preview

The existing app has a separate queue for proofreading and World extraction. A small HTTP worker receives an immutable transcript snapshot and returns structured suggestions. The web process validates the result, stores its provenance, and applies a correction only after human review. Proofreading can run with an empty World. Extraction uses the registered session and existing World context for a selected excerpt. Both tasks can run while Wintermute is offline.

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

## Hosted proofreading on Ranna

Use a Codex CLI installation signed in as the worker's OS user. On the invite-only web service, add `--codex-ai --ai-token-file /path/to/ai.token`. Use a mode-0600 token distinct from the transcription token. Run the [AI service template](../../deploy/gandi/stenographer-ai.service) with the same token. The worker connects to the app's loopback listener. The public host cannot claim AI jobs.

Run the hosted Codex integration test with `STENOGRAPHER_TEST_CODEX=1 python -m unittest stenographer.ai.test_ai.AITests.test_hosted_codex_limits_tasks_and_keeps_worker_access_local`. It submits synthetic dialogue to the signed-in CLI and verifies that accepting its correction creates a human-attributed transcript revision.

Only administrators and DMs can queue and review proofreading. Selected dialogue and nearby context are sent to Codex when an operator queues a job. Results remain pending until reviewed. Hosted Codex currently supports proofreading.

The live release predates migration 003 and checks for its exact migration set on startup. Coordinate migration 003 with an approved release change. Provider selection, resource budgets, hosted authorization, and external processing of real transcripts remain owner decisions.

## Provider contract

Each queued snapshot records a task, prompt version, output schema version, provider and model. A provider receives a `GenerationRequest` and can call `instructions()` and `output_schema()`. It returns the list in the structured `suggestions` envelope. The server independently checks IDs, revisions, exact text spans, and World invariants before staging any result.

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
