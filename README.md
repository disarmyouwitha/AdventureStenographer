# Adventure Log

A self-hostable, AI-assisted tabletop campaign archive.

**AI proposes. Humans decide. The database remembers.**

Stenographer processes recordings into timestamped transcripts and evidence-backed knowledge proposals. Adventure Log is a collaborative web application for reviewing, correcting and exploring the campaign. Human corrections feed back into future ingestion.

## Repository

- `stenographer/` — Python transcription and world-aware extraction worker.
- `adventure-log/` — hosted web application.
- `shared/` — versioned interchange contracts and synthetic fixtures.
- [Technical specification](docs/SPEC.md)
- [Development instructions](AGENTS.md)

## Status

Design and recovery of existing transcription scripts. No runnable web application yet.

Never commit real campaign recordings, transcripts, private lore, databases, credentials or voice embeddings. Use synthetic fixtures. Obtain participant consent before recording or processing sessions.

License not yet selected.
