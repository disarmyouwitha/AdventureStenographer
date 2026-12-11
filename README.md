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

Ranna hosts the MySQL-backed browser application, recording library and queue. Wintermute performs GPU transcription through the outbound authenticated worker protocol. The website and existing data remain usable when the worker or future AI provider is offline.

The live release covers recording ingestion, the transcription queue and the manual transcript workshop. The development branch adds private AI jobs with a deterministic fixture provider, human review, an evidence-backed World catalog and timeline, invite-only membership, and private DM notes. Real-session quality and an external provider still need qualification.

## Repository

- [Web application](stenographer/web/README.md)
- [Worker](stenographer/worker/README.md)
- [World and synthetic campaign](stenographer/world/README.md)
- [AI workbench and evaluation](stenographer/ai/README.md)
- `stenographer/contracts/` — shared contracts.
- `stenographer/` — transcription engine and desktop GUI.
- [Deployment](deploy/gandi/README.md)
- [MySQL upgrade and rollback](deploy/gandi/mysql.md)
- [Invite-only deployment preview](deploy/gandi/invite-only.md)
- [Product and technical specification](docs/SPEC.md)
- [Development instructions](AGENTS.md)

Never commit real campaign recordings, transcripts, private lore, databases, credentials or voice embeddings. Use synthetic fixtures. Obtain participant consent before recording or processing sessions.

License not yet selected.
