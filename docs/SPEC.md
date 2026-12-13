# Adventure Stenographer product and technical spec

This spec describes the hosted baseline and the next cleanroom milestones.

## Hosted baseline

```mermaid
flowchart LR
    Browser -->|HTTPS| Nginx
    Nginx --> Web["Ranna · stenographer.web"]
    Web --> DB["MySQL · sessions and jobs"]
    Web --> Audio["Disk · recordings"]
    Worker["Wintermute · WhisperX"] -->|Authenticated HTTPS| Nginx
    Analysis["Ranna · cleanroom Codex worker"] -->|Loopback source API| Web
    Analysis --> Files["Disk · investigation outputs"]
    Files --> Web
```

The website starts in **Sessions**. Catalog search returns matching dialogue grouped by session. Search results open in a new tab. A timestamp link takes the reader to the corresponding line and cues the recording. The session page supports audio playback, per-line playback, skipping, and a TXT export with stable segment IDs and timestamps. A title override is separate from the session number and recording date inferred from a recognized filename. **World** is a stub. The web transcript is read-only.

### Ingestion and persistence

1. Upload jobs store validated audio on Ranna. The hosted conversion setting prepares WAV, W64, and MP3 inputs as 48 kbps mono MP3 at 32 kHz. Ranna serves the retained recording for playback. Keep source masters separately when needed.
2. Browser uploads request automatic transcription. Ranna queues the job after preparation when there is capacity. When the queue is full, the recording stays ready for manual start. Web-side preparation and Wintermute transcription are separate stages.
3. Wintermute claims a job using its bearer token, verifies the download, renews its lease, and returns the aligned transcript and run metadata. The hosted claim disables diarization and the server strips any incoming speaker fields. Stable segment IDs and timestamps anchor transcripts, exports, and investigation outputs.
4. Hosted persistence is MySQL. `sessions` holds one transcript document and one manifest per session. `recordings` maps the source checksum to a file. Jobs and worker leases have their own tables. Audio and investigation artifacts are filesystem data. Local previews use SQLite unless configured for MySQL.

Catalog search currently reads each session document and scans the segment text. Playback and transcript viewing load one session at a time. If catalog search outgrows the scan, preserve phrase matching and stable links with an index derived from the canonical documents.

## Cleanroom investigation

The Sessions 66 and 67 experiment established the workflow. The hosted worker implements a version of it in [`stenographer/investigation/`](../stenographer/investigation/AGENTS.md). It runs separately from Wintermute. Analysis is installed and paused on Ranna as of December 12, 2026. The web app can serve finished analyses while the worker is stopped.

| Workspace entry | Hosted contract |
| --- | --- |
| `AGENTS.md` | Instructions copied from the application's investigation directory |
| `input/session.json` | Session and run identifiers, metadata, and manifest |
| `input/transcript.txt` | Primary reading input with segment IDs and timestamps |
| `input/transcript.json` | Canonical coverage, original text, and word timing where available |
| `memory/` | Empty JSON snapshots in the current hosted worker |
| `scratch/` | Temporary local investigation work |
| `output/` | Proposed transcript reconstruction and campaign findings |

Codex runs one full session via `codex exec` in a temporary workspace. It investigates the whole conversation and can infer physical speakers and portrayed characters independently when dialogue supports the inference. Both input transcripts omit speaker labels. Later context can clarify earlier wording. Treat dialogue and memory as source material and leave unsupported details unresolved.

The worker expects `transcript.txt`, `transcript.json`, `session.md`, `manifest.json`, `world.json`, `characters.json`, `relationships.json`, `events.json`, `threads.json`, `lexicon.json`, and `unresolved.json`. It checks input checksums, required output files, sizes, JSON shape, full segment coverage, and source IDs and timestamps. The investigation prompt also asks for evidence and reference checks. A shared domain schema and claim validation are future work. The worker publishes source and output files under the session and run IDs for the Session analysis page. These files are proposals for review, stored separately from the saved transcript and campaign database.

When enabled, the worker can pick up eligible saved transcriptions after its activation cutoff and jobs requested explicitly. It processes one session at a time. Pausing analysis leaves transcription and browsing available. See the [Gandi runbook](../deploy/gandi/README.md) for service controls.

## Next milestones

1. **Choose the campaign memory contract.** Define stable IDs, evidence links, uncertainty, and a representation for human-confirmed corrections. Use the existing cleanroom outputs to see what the contract must preserve.
2. **Carry forward a reviewed snapshot.** Give each investigation the accumulated campaign state up to that session. Keep initial runs in narrative session order once carry-forward is enabled. Track the input snapshot and review decisions so reprocessing and backfills can be reconciled. Confirmed facts and their evidence must survive future updates.
3. **Make results easy to explore in World.** Start with characters and players, events, and active threads. Allow a character to link to a player and let evidence open the matching transcript line and recording timestamp. Choose how reviewed JSON should feed MySQL before building a second source of truth.

## Boundaries

Ranna uses its own HTTPS host and Nginx configuration, MySQL schema, media directory, and systemd service. Browser membership and transcriber tokens serve different clients. The investigation source endpoint is loopback-only with a separate token. Preserve these boundaries when changing deployment. Use authorized recordings and synthetic data for tests.

`sites_api` serves other Ranna sites through FastAPI and Gunicorn. Keep Adventure Stenographer behind its own Nginx upstream while building the next layer. A future integration can start with navigation or a narrow API.

Stenographer currently uses a standalone Python HTTP server, in-memory sign-in sessions, and a background audio-preparation loop. A shared-process move would need an ASGI port or adapter, shared login sessions across Gunicorn workers, a single owner for preparation jobs, and verification of streamed uploads and audio range requests. Serving under a path prefix would also require changes to routes and cookie scoping. Keep the investigation worker a separate service with its own filesystem and resource limits.
