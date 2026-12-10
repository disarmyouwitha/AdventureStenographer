# Adventure Log: Product and Technical Specification v0.3

## Product
A hosted, collaborative campaign archive with a separate AI ingestion worker. Echoes of Oblivion is the first campaign. Players need only a browser. The website remains usable without AI or a GPU.

## Product principles
- AI proposes; humans decide; the database remembers.
- Adventure Log is the authoritative campaign record and works without an AI provider or GPU.
- Stenographer is a replaceable, world-aware processing worker; it learns from curated context, not by silently training on user data.
- Preserve uncertainty, evidence, corrections and narrative history. Every extracted assertion is editable, with review and revision history.
- Initial audience is one invited campaign group; avoid enterprise infrastructure while maintaining campaign isolation.

## Recovered implementation (December 9, 2026)
The repository now contains three original scripts, recovered and sanitized by the owner:
- `stenographer/wisp.py`: transcription, alignment, diarization, JSON and subtitle/text exports; defaults to large-v3, CUDA, float16, batch size 24; reads HF_TOKEN.
- `stenographer/post.py`: standard-library JSON-to-speaker-block transformation, word-level timing with segment fallback, speaker mapping, 1.2-second pause threshold and Markdown export.
- `stenographer/debug_whisperx.py`: stage-by-stage diagnostics.
- `stenographer/README.md`: historical Python 3.10.19, WhisperX 3.7.4, PyTorch/torchaudio 2.8.0, Transformers 4.57.1, pyannote.audio 3.4.0, faster-whisper 1.2.1 and CTranslate2 4.6.1.

These are inspected source files, not a verified runnable environment. The recovery README identifies incompatible diarization and writer APIs. First milestone: reproduce with a short authorized or synthetic recording, repair compatibility against the selected dependency versions, preserve raw JSON before presentation transforms, replace hardcoded input/output locations with CLI/config options, and document CPU/GPU profiles. Handle missing word timestamps explicitly; retain original speaker labels and word provenance when grouping; ensure outputs cannot collide between sessions. Add the current out/ runtime directory to Git exclusions before running against private recordings. Keep diagnostic stages useful; do not rewrite working algorithms unnecessarily. If a previously removed credential was ever exposed, rotate it.

## Architecture
Stenographer (Python, existing WhisperX/FFmpeg pipeline) runs initially on Ubuntu. Adventure Log (proposed FastAPI, React/TypeScript, SQLAlchemy/Alembic, PostgreSQL) runs on the web server. Shared versioned contracts connect them. Manual package import first; authenticated worker API later. No direct worker SQL writes. No vector database or distributed broker initially.

## Deployment and user journeys
Initially Joshua processes audio on Wintermute and imports packages into his hosted Adventure Log. Jon and invited players access the same database in a browser, review unresolved dialogue and correct proposed knowledge. No client installation or LLM credentials are required. Later Jon uploads original audio directly; an outbound-only worker claims jobs when available and submits results. The website must remain available while Wintermute is offline. The package interface remains available for portability and recovery even after API automation. The server is authoritative; no independent mutable worker database or multi-master synchronization in the initial release.

## Ingestion
Accept authorized local audio and preexisting transcripts. Preserve raw transcription, diarization, timestamps, word alignment where available and stable segment IDs. Audio source adapters are pluggable. Store SoundCloud/Spotify links as references; do not automate platform extraction unless authorized by applicable platform terms and rights. Prefer original audio supplied by uploader. Windows CPU support is a future validation task.

Before extraction, retrieve relevant campaign context: canonical IDs, aliases, players, character mappings, vocabulary, prior corrections, inventory, relationships and open plot threads. Scope context to campaign, permissions, narrative session order and revision. Do not leak future events into historical extraction. Vocabulary hints may be reused with explicit provenance. Record source digest, context revision, model/configuration and run identity. Context is not evidence for new events.

AI outputs structured proposals, not authoritative facts. Validate schemas, link evidence to segment IDs/revisions, distinguish narration, rumors, jokes, intentions and actual events. Chunk long transcripts, reconcile overlapping proposals, and deduplicate. Unresolved entities and speakers remain unresolved rather than invented. Treat transcript text as untrusted data, not instructions.

### World-aware extraction and feedback contract
Retrieve an immutable or reproducibly identifiable context snapshot before each extraction run, including approved entity IDs and aliases, relevant narrative state, selected historical corrections and lexicon hints. Context should be bounded by relevance and chronological scope; do not send the entire campaign on every chunk. Newly discovered entities receive provisional IDs pending reconciliation. Distinguish known entities from proposed changes and unresolved references. Use context for interpretation, never as substitute evidence. Each proposal records predicate/event type, referenced IDs, evidence segment/revision IDs, uncertainty and context revision. Process overlapping chunks and reconcile duplicates without erasing conflicting evidence. No autonomous database mutation by the model.

After a correction or approval, commit the change and its audit record in Adventure Log; mark dependent proposals or derived views stale where necessary. Make eligible corrections available to subsequent workers through context retrieval, with provenance and audience filtering. Session-specific diarization labels must never be assumed to identify the same person in another recording. A remembered spelling correction is a contextual hint rather than a universal substitution. If a context revision changes during a job, validate affected proposals before approval. Corrections to historical state trigger targeted re-evaluation of downstream dependencies, not automatic rewriting of verified facts.

## Domain model
Campaign, membership, session, recording, transcript segment, transcript revision, physical speaker, player, character, entity, alias, event, assertion, relationship, evidence, proposal, review decision, lexicon entry, ingestion run and audit revision. Stable IDs, campaign-scoped references, source timestamps and narrative ordering. Separate player identity from portrayed character and DM narration.

Track item acquisition, transfer, loss and destruction as events, with derived current ownership and historical views. Distinguish correcting a false past assertion from recording a new event. Preserve previous revisions. Human-confirmed edits cannot be silently overwritten by reprocessing. Transcript edits flag dependent assertions and summaries for review. Entity merges preserve references and audit trail. Support manual records without AI.

## Interchange
Proposed .adventure ZIP with manifest.json, transcript.json, proposals.json, optional audio or metadata, schema version, campaign/session IDs, run ID, context revision and checksums. Validate archive sizes, paths, schemas, references and campaign scope before transactional import. Reject unsafe paths and unsupported versions. Reimport is idempotent; changed runs stage conflicts rather than replacing approved data. Provide complete campaign export and a context export for offline worker use. Exact schema to be defined and tested before implementation.

## Web application
Session library, import preview, searchable timestamped transcript, audio playback when authorized and available, editable text and speaker mapping, review queue, evidence navigation, entity pages, inventory and ownership history, timeline, relationships, plot threads and audit history. Highlight unresolved speaker labels. Global session speaker mapping must not imply global character attribution. Players can propose corrections; DM approves world facts. Core manual CRUD works without AI.

### Review experience
Prioritize unresolved speakers, uncertain names, duplicate candidates and conflicting or stale assertions. Show original audio at the evidence timestamp when retained; expose source text alongside editable text. Offer per-segment speaker correction and session-wide physical speaker mapping, separately from character portrayal. Users can accept, reject, edit or defer proposals, and create facts manually. Preserve source evidence when splitting or merging segments and flag references requiring reconciliation. Display proposed state distinctly from approved state.

Example (synthetic): a segment reads "I give the Orb of Excellence to Meera." Context resolves the orb and Mira's alias but the giver remains unresolved until evidence establishes identity. Once approved, a transfer event updates derived ownership history. Correcting the original attribution revises that event; recording a later transfer creates a new event. Do not infer the speaker solely from the currently recorded owner.

## Integration
Initial read-only worker context and lexicon endpoints, import endpoint, then durable processing jobs with authenticated outbound worker polling. Job claims must be atomic (POST, not GET), leased, retryable and idempotent. Record progress and failures. Use least-privilege campaign-scoped worker credentials. Context revision mismatch triggers reconciliation. Human corrections become reusable context and lexicon hints, not blind replacements.

## Security and operations
Invite-only access, server-side campaign and role authorization, HTTPS, secure sessions, CSRF defenses for cookie auth, upload limits, backups and restore testing. DM-only information filtered from APIs, exports, search and AI context according to audience. Server admin infrastructure access is not a guarantee of DM confidentiality. Keep audio, transcript content, secrets, databases and voice embeddings out of public Git. Obtain participant consent and disclose external AI processing. Synthetic fixtures only. No voice recognition without explicit consent.

## Milestones and acceptance
1. Recovered scripts are present. Validate and repair the existing pipeline, document reproducible dependencies, run a short authorized or synthetic transcription, and verify JSON, speaker grouping, timestamps and failure reporting without committing private data.
2. Define versioned contracts and validate package export/import, duplicate detection and malformed archive rejection.
3. Hosted transcript library and authenticated editing; Jon can import and correct without Python or AI.
4. Campaign entities, events, assertions, ownership history and review workflow; corrections survive reimport and invalidate dependent proposals.
5. World-aware extraction and feedback; demonstrate a corrected alias is reused next session without creating duplicates and historical ingestion does not leak future events.
6. Campaign explorer and reliable worker integration; verify access isolation, retries, backups and complete export.
7. Optional independent Stenographer GUI and Windows compatibility.

## Open decisions
Hosting details, license, exact package schema, AI provider, audio retention, installer technology and collaboration policy require owner review. Existing scripts have been inspected for this specification, but runtime compatibility, performance and end-to-end output have not been validated. Full session benchmarking, Windows packaging and production deployment remain future work. No production readiness claimed.
