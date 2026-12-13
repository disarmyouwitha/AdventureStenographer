# Adventure Stenographer

Adventure Stenographer turns tabletop recordings into searchable, playable transcripts and gives Codex a workspace to investigate each session. The campaign World view is built from reviewed investigation output.

## What runs today

- **Ranna** hosts the [web app](https://stenographer.ranna.ink/). **Sessions** opens the catalog, searches dialogue across sessions, and accepts recording uploads. **Queue** shows transcription and analysis jobs. A session has a transcript, recording, timestamp links, and a text export. **Review** lets operators correct proposed changes before they appear in **World**.
- **Wintermute** takes transcription jobs from Ranna, runs WhisperX locally, and returns timestamped segments. Ranna stores the session in MySQL and keeps the recording on disk.
- **Cleanroom Codex** is the investigation path. A separate Ranna worker builds a per-session workspace for `codex exec` and publishes validated files to **Session analysis**. The automatic queue is paused during the first review pilot. Approved changes become the read-only campaign memory for the next session.

## Where things live

| Path | Purpose |
| --- | --- |
| [`stenographer/web/`](stenographer/web/README.md) | Hosted app, UI, uploads, audio playback, transcript search, and job API |
| [`stenographer/worker/`](stenographer/worker/README.md) | Wintermute client. It invokes the transcription engine in `stenographer/wisp.py` |
| [`stenographer/investigation/`](stenographer/investigation/AGENTS.md) | Cleanroom worker and the instructions copied into every workspace |
| [`stenographer/persistence/`](stenographer/persistence/migrations) | MySQL connections and schema migrations |
| [`stenographer/contracts/`](stenographer/contracts) | Worker protocol and portable transcript package format |
| [`deploy/gandi/`](deploy/gandi/README.md) | Ranna's Nginx and systemd templates and operations notes |
| [`docs/SPEC.md`](docs/SPEC.md) | Current product and technical spec |
| [`stenographer/gui.py`](stenographer/README.md) and [`shared/`](shared/README.md) | Optional local desktop app and operator packaging commands |

For a local web preview, use a dedicated MySQL database and media directory. Add `--local-worker` when the machine has the transcription dependencies. See the [local startup commands](stenographer/web/README.md#local-preview).

The [Sessions 66 and 67 experiment](https://github.com/disarmyouwitha/AdventureStenographer-Transcripts/tree/codex/cleanroom-sessions-066-067) is in the separate transcript repository. Keep real recordings, transcripts, campaign knowledge, databases, and credentials out of this code repository. Use synthetic fixtures.

See the [web README](stenographer/web/README.md) for local startup and the [Gandi runbook](deploy/gandi/README.md) for hosted operation.
