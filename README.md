# AdventureStenographer

A self-hosted, AI-assisted system for transforming recorded tabletop adventures into a persistent, interactive, human-curated model of their world.

**AI proposes. Humans decide. The database remembers.**

## One product, five layers

1. **Ingestion:** acquire authorized recordings, transcribe with WhisperX, align words and diarize speakers.
2. **Cleaning:** review timestamps and original audio, resolve speakers and portrayed characters, edit dialogue and preserve revisions.
3. **Semantic intelligence:** interpret cleaned transcripts using existing campaign knowledge; propose evidence-backed entities, events, relationships, items and story developments.
4. **World model:** store structured, human-editable campaign history in a relational database (MySQL is the selected hosted target).
5. **Exploration:** visualize, search and directly correct the world, navigate to source evidence, and feed corrections back into future ingestion.

AdventureStenographer encompasses all five layers. Adventure Log is not a separate planned product. Echoes of Oblivion is the first campaign.

## Deployment and current focus

Ranna hosts the browser application, recording library and queue. Wintermute performs GPU transcription through the outbound authenticated worker protocol. The website and existing data remain usable when the worker or future AI provider is offline.

PR #1 implements the local and remote transcription foundation, browser transcript workshop, SQLite library and deployment templates. The next priorities are authenticated HTTPS deployment, migration to MySQL and qualification of transcript cleaning with real authorized sessions. Semantic extraction and world exploration are planned, not implemented.

## Repository

- [Web application](stenographer/web/README.md)
- [Worker](stenographer/worker/README.md)
- `stenographer/contracts/` — shared contracts.
- `stenographer/` — transcription engine and desktop GUI.
- [Deployment](deploy/gandi/README.md)
- [Product and technical specification](docs/SPEC.md)
- [Development instructions](AGENTS.md)

Never commit real campaign recordings, transcripts, private lore, databases, credentials or voice embeddings. Use synthetic fixtures. Obtain participant consent before recording or processing sessions.

License not yet selected.
