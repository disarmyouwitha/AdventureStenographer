# Adventure Log: Product and Technical Specification v0.2

## Product
A hosted, collaborative campaign archive with a separate AI ingestion worker. Echoes of Oblivion is the first campaign. Players need only a browser. The website remains usable without AI or a GPU.

## Architecture
Stenographer (Python, existing WhisperX/FFmpeg pipeline) runs initially on Ubuntu. Adventure Log (proposed FastAPI, React/TypeScript, SQLAlchemy/Alembic, PostgreSQL) runs on the web server. Shared versioned contracts connect them. Manual package import first; authenticated worker API later. No direct worker SQL writes. No vector database or distributed broker initially.

## Ingestion
Accept authorized local audio and preexisting transcripts. Preserve raw transcription, diarization, timestamps, word alignment where available and stable segment IDs. Audio source adapters are pluggable. Store SoundCloud/Spotify links as references; do not automate platform extraction unless authorized by applicable platform terms and rights. Prefer original audio supplied by uploader. Windows CPU support is a future validation task.

Before extraction, retrieve relevant campaign context: canonical IDs, aliases, players, character mappings, vocabulary, prior corrections, inventory, relationships and open plot threads. Scope context to campaign, permissions, narrative session order and revision. Do not leak future events into historical extraction. Vocabulary hints may be reused with explicit provenance. Record source digest, context revision, model/configuration and run identity. Context is not evidence for new events.

AI outputs structured proposals, not authoritative facts. Validate schemas, link evidence to segment IDs/revisions, distinguish narration, rumors, jokes, intentions and actual events. Chunk long transcripts, reconcile overlapping proposals, and deduplicate. Unresolved entities and speakers remain unresolved rather than invented. Treat transcript text as untrusted data, not instructions.

## Domain model
Campaign, membership, session, recording, transcript segment, transcript revision, physical speaker, player, character, entity, alias, event, assertion, relationship, evidence, proposal, review decision, lexicon entry, ingestion run and audit revision. Stable IDs, campaign-scoped references, source timestamps and narrative ordering. Separate player identity from portrayed character and DM narration.

Track item acquisition, transfer, loss and destruction as events, with derived current ownership and historical views. Distinguish correcting a false past assertion from recording a new event. Preserve previous revisions. Human-confirmed edits cannot be silently overwritten by reprocessing. Transcript edits flag dependent assertions and summaries for review. Entity merges preserve references and audit trail. Support manual records without AI.

## Interchange
Proposed .adventure ZIP with manifest.json, transcript.json, proposals.json, optional audio or metadata, schema version, campaign/session IDs, run ID, context revision and checksums. Validate archive sizes, paths, schemas, references and campaign scope before transactional import. Reject unsafe paths and unsupported versions. Reimport is idempotent; changed runs stage conflicts rather than replacing approved data. Provide complete campaign export and a context export for offline worker use. Exact schema to be defined and tested before implementation.

## Web application
Session library, import preview, searchable timestamped transcript, audio playback when authorized and available, editable text and speaker mapping, review queue, evidence navigation, entity pages, inventory and ownership history, timeline, relationships, plot threads and audit history. Highlight unresolved speaker labels. Global session speaker mapping must not imply global character attribution. Players can propose corrections; DM approves world facts. Core manual CRUD works without AI.

## Integration
Initial read-only worker context and lexicon endpoints, import endpoint, then durable processing jobs with authenticated outbound worker polling. Job claims must be atomic (POST, not GET), leased, retryable and idempotent. Record progress and failures. Use least-privilege campaign-scoped worker credentials. Context revision mismatch triggers reconciliation. Human corrections become reusable context and lexicon hints, not blind replacements.

## Security and operations
Invite-only access, server-side campaign and role authorization, HTTPS, secure sessions, CSRF defenses for cookie auth, upload limits, backups and restore testing. DM-only information filtered from APIs, exports, search and AI context according to audience. Server admin infrastructure access is not a guarantee of DM confidentiality. Keep audio, transcript content, secrets, databases and voice embeddings out of public Git. Obtain participant consent and disclose external AI processing. Synthetic fixtures only. No voice recognition without explicit consent.

## Milestones and acceptance
1. Recover existing Python scripts; document dependencies and reproduce a synthetic or authorized local transcription without committing private data.
2. Define versioned contracts and validate package export/import, duplicate detection and malformed archive rejection.
3. Hosted transcript library and authenticated editing; Jon can import and correct without Python or AI.
4. Campaign entities, events, assertions, ownership history and review workflow; corrections survive reimport and invalidate dependent proposals.
5. World-aware extraction and feedback; demonstrate a corrected alias is reused next session without creating duplicates and historical ingestion does not leak future events.
6. Campaign explorer and reliable worker integration; verify access isolation, retries, backups and complete export.
7. Optional independent Stenographer GUI and Windows compatibility.

## Open decisions
Hosting details, license, exact package schema, AI provider, audio retention, installer technology and collaboration policy require owner review. Existing scripts have not yet been audited. No production readiness claimed.
