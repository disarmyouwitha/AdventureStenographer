# Stenographer

A self-hostable, AI-assisted tabletop campaign archive.

**AI proposes. Humans decide. The database remembers.**

Stenographer turns tabletop recordings into searchable, timestamped transcripts. The browser app queues recordings, shows completed sessions, and lets you assign characters to dialogue. The technical specification describes the planned campaign archive and review workflows.

## Repository

- [`stenographer/web/`](stenographer/web/README.md) — browser app, queue, and library.
- [`stenographer/worker/`](stenographer/worker/README.md) — Wintermute worker and connection instructions.
- `stenographer/contracts/` — shared worker and transcript contracts. The desktop app and transcription engine live in `stenographer/`.
- [Technical specification](docs/SPEC.md)
- [Development instructions](AGENTS.md)

## Status

The web and worker run as separate processes. Hosted collaboration and AI extraction are future milestones.

Never commit real campaign recordings, transcripts, private lore, databases, credentials or voice embeddings. Use synthetic fixtures. Obtain participant consent before recording or processing sessions.

License not yet selected.
