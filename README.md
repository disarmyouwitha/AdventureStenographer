# Stenographer

A self-hostable, AI-assisted tabletop campaign archive.

**AI proposes. Humans decide. The database remembers.**

Stenographer turns tabletop recordings into searchable, timestamped transcripts. The browser app queues recordings, shows completed sessions, and lets you assign characters to dialogue. The technical specification describes the planned campaign archive and review workflows.

## Repository

- `stenographer/` — Python transcription worker and desktop app.
- [`adventure-log/`](adventure-log/README.md) — browser app and launch instructions.
- `shared/` — versioned interchange contracts and synthetic fixtures.
- [Technical specification](docs/SPEC.md)
- [Development instructions](AGENTS.md)

## Status

The browser app runs locally on Wintermute. Hosted collaboration and AI extraction are future milestones.

Never commit real campaign recordings, transcripts, private lore, databases, credentials or voice embeddings. Use synthetic fixtures. Obtain participant consent before recording or processing sessions.

License not yet selected.
