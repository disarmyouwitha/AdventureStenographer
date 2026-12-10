# Adventure Log: Product and Technical Specification v0.4 — Detailed product and implementation requirements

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
The Stenographer web process owns the browser, library, original recordings, and transcription queue. The Stenographer worker runs WhisperX and FFmpeg on Wintermute. It connects through an authenticated outbound API and has no direct database access. Local operation can run both processes on Wintermute. The Gandi preview uses a loopback listener reached by SSH forwarding. Public deployment requires authenticated browser sessions and campaign permissions.

## Deployment and user journeys
An administrator uploads audio in the browser, optionally sets the speaker count, and returns later to check the queue or open the resulting session. The hosted app retains the original recording and the waiting job while Wintermute is offline. Uploads wait until an administrator clicks Transcribe. Hosted browsing, playback, and editing remain available while the worker is offline. The worker connection and transport are open decisions. An administrator can start AI extraction separately after a transcript is ready. The DM has access to the admin review workflows and notes visible only to the DM through the app. Invited campaign members can edit shared transcripts, objects, and relationships directly, with revision history and no approval queue for human corrections. The server is authoritative.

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
Session library, searchable timestamped transcript, audio playback when authorized and available, editable text and speaker mapping, review queue, evidence navigation, entity pages, inventory and ownership history, timeline, relationships, plot threads and audit history. Highlight unresolved speaker labels. Global session speaker mapping must not imply global character attribution. Invited members can edit shared records directly. AI proposals require a human decision before changing campaign facts. Core manual CRUD works without AI.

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

## Detailed functional requirements

The following expands the architectural overview into implementation guidance. Requirements marked "later" are not prerequisites for the initial release. Proposed field names and endpoint shapes are design guidance, not frozen schemas.

### F1. Campaign workspace
- An invited user lands on a campaign dashboard showing recent sessions, unresolved review work, active quests, recent approved discoveries, and navigation to characters, items, locations, factions, timeline and search.
- Each campaign has its own stable identifier, title, description, roster and session sequence. A session has a title, optional session number, recording date, narrative ordering key and processing/review status. Recording date, real-world edit time and in-world chronology are separate concepts.
- Start with Echoes of Oblivion as the first deployment, but do not hardcode its names or session count in application logic. A campaign can be created manually without transcripts.
- Roles: the administrator manages accounts, transcription jobs, AI runs, and deployment. The DM can use the admin review tools and has private notes. Invited players can browse and edit shared campaign records, including transcripts and historical information. Membership is campaign-scoped. Restrict or review direct edits later if the group needs it.
- Show useful empty states and allow ordinary manual creation and editing without any AI call.

### F2. Stenographer processing workspace
The primary workflow is drag-and-drop audio in the browser with Auto or an explicit speaker count. Upload preserves the original recording for workshop playback. An uploaded job waits for Transcribe, and a queued job runs independently of the page when a worker is available. A completed job creates a searchable session unless the recording already has an active transcript. The queue retains the completed candidate in that case. Moving a session to Trash frees the recording for a replacement while preserving the prior transcript, dialogue revisions, and character assignments for restoration. The CLI, desktop GUI, and browser use the same engine.
- Source selection: original MP3, WAV, M4A, FLAC or other FFmpeg-supported authorized audio, or imported transcript. Preserve source filename, size, digest, duration and optional original publication URL. Source adapters should return a local readable artifact plus metadata, not know anything about extraction or the database.
- Preprocessing: configurable conversion and normalization; record settings and retain mapping to the original recording timeline. Avoid destructive edits to source. Test intelligibility before making filtering mandatory.
- Pipeline stages: acquire, probe, preprocess, ASR, alignment, diarization, normalization, export, context fetch, extraction, reconciliation, package, submission. Each stage has explicit status, timing, configuration and error information. A failed extraction must not require retranscribing four hours of audio.
- CPU profile: configurable smaller model and INT8; GPU profile: configurable model, device, precision and batch size. Retain existing large-v3 CUDA defaults as a starting point, not a universal hardware requirement. Validate actual memory and real-time factor on short and representative long recordings before promising throughput. Never assume a Windows laptop can handle the default GPU profile.
- Store artifacts per run, with no accidental overwrite; resume from validated stage artifacts when configuration and input hashes match. Keep secrets in environment/config outside logs and exports. Make diarization optional if credentials/models are unavailable, visibly marking the result as unattributed.
- Job interface: progress by stage, elapsed time, actionable failure reason, retry/cancel, and artifact download. Do not display fabricated percentage progress when the backend cannot measure it. Later support worker heartbeats, lease expiration and resource-aware scheduling; start with one GPU job at a time.
- Output raw machine JSON, normalized transcript JSON and human-readable Markdown/TXT/subtitles where practical. Raw output is immutable evidence, normalized data is the interchange contract, Markdown is presentation only.

### F3. Transcript workshop
A session page contains metadata, transcript, review queue, extracted knowledge and session recap. Transcript is the primary workspace, not a static text dump.
- Show timestamp ranges, original diarization label, mapped physical speaker, portrayed character (if known), dialogue and unresolved/review markers. Distinguish DM narration, NPC speech, player in-character speech, out-of-character discussion, and uncertain classification. One player may portray several characters; one DM voices many NPCs.
- Preserve word-level timing and speaker information where available; use stable segment IDs and immutable revision IDs. Missing timing or speaker data must remain explicit. Grouping for display must not destroy source-level provenance.
- Clicking a timestamp seeks the authorized recording and optionally plays a short surrounding excerpt. Support play/pause, seek and speed controls when audio is present. No audio available is a supported state; transcripts remain readable and editable.
- Search dialogue, jump to a timestamp, filter by mapped/unmapped speaker, character, review status and dialogue type. Use pagination or virtualization for multi-hour transcripts.
- Edit text inline or in a focused editor; compare original machine text and latest corrected text. Save changes with actor, timestamp and previous revision; support undo through a new revision. A concurrent edit must produce a conflict instead of silently losing another user's work.
- Map a session-local speaker label to a known player in bulk, preview affected segments, and allow individual exceptions. Split or merge mislabeled segments with source anchors intact. Character attribution is separate and normally segment-scoped; bulk character changes require explicit scope and preview.
- Unknown speaker example: display "Speaker 03" with a visible unresolved marker, not an invented name. User listens, selects the actual person, chooses single segment or entire session mapping, and optionally identifies the portrayed character. Save, show impacted proposals, navigate to next unresolved entry.
- Prioritize review by uncertainty and downstream impact. Do not require every line of a four-hour session to be approved. Allow defer, skip, filter, next/previous, batch operations for safe mappings, and review progress based on real issue counts. A session can be usable with unresolved entries.

### F4. Campaign knowledge extraction
Extract useful structured information, not a replacement narrative for the world. The initial extraction types are characters/NPCs, items, locations, factions, quests/plot threads, meaningful events and relationships. Recaps, memorable moments and emotional scenes may be added as derived editorial views, clearly distinguished from canon. Analysis of real players' psychology is not a required product feature.
- Provider interface accepts a bounded context snapshot, transcript chunks with stable evidence IDs, extraction schema and configuration, and returns typed proposals. Provider/model choice is open. Keep prompts and schema versions under source control; record run metadata and token/cost metrics when available. No provider-specific objects in the canonical database.
- Discovery pass identifies mentions, aliases and candidate entity matches; extraction pass proposes typed events/assertions; reconciliation pass deduplicates overlapping chunks and resolves provisional IDs. This is a logical decomposition, not a requirement to use three separate model calls.
- Context selection includes campaign roster, canonical entities, aliases, lexicon, relevant historical state and nearby narrative summaries. Retrieve additional context when necessary rather than sending the entire campaign with every chunk. Include canonical IDs and evidence boundaries in structured inputs.
- Distinguish observed action, narrated event, utterance, character belief, rumor, intention, joke and inference. "I'll take the orb" may be an intention, not proof of possession. An NPC claiming a king is dead is evidence of the claim, not necessarily of the death. Preserve uncertainty and contradictions. Missing evidence means no automatic canon update.
- All proposals are validated for known types, required fields, valid identifiers, allowed values, campaign scope and evidence references. Unmatched mentions remain provisional or unresolved. Do not invent precise confidence percentages when provider confidence is not calibrated; use explainable review reasons.
- New entity proposals can be accepted, mapped to an existing entity, merged, rejected or deferred. Do not resolve solely by similar spelling. Two people named Captain may be different entities. A rejected match should not be repeatedly suggested on identical evidence without a changed context or explicit retry.
- Approved facts are never automatically replaced by AI. Reprocessing creates a new run, compares proposals with prior decisions, stages conflicts and preserves human decisions. AI may suggest a correction; approval is a separate authorized operation.

### F5. Knowledge review and correction
A unified review queue contains unresolved speaker assignments, questionable spellings, proposed entities, duplicate candidates, proposed assertions/events, conflicting state, missing evidence and stale dependencies. Each issue has type, source, status, affected objects, reason and relevant evidence.
- Review detail shows the proposed change, existing world state, transcript excerpt with timestamp, and rationale/uncertainty. Provide accept, edit-and-accept, reject, defer, and open source. Manual additions use the same domain validation and audit trail. Rejections have optional reason and retain their provenance.
- Editing an approved fact creates a revision, not an invisible overwrite. Review state, factual validity and narrative time are separate attributes. Retraction/supersession preserves history but removes the assertion from current approved projections.
- When a source segment or mapping changes, find dependent evidence and mark affected proposals/assertions and generated summaries for targeted review. Retain previous confirmed value until an authorized correction is approved, but surface that it is disputed/stale; do not present it as freshly verified. Recalculate derived views only from the applicable approved revisions.
- When a later event changes the world, append a new event. When an earlier event was wrong, revise or retract that event with provenance. Do not implement a correction by fabricating a later in-world transfer.
- Support entity merges with canonical redirect, preserved aliases, relationship/evidence reassignment and audit trail. Prevent cross-campaign merges. Provide a review path for erroneous merges; do not promise arbitrary automatic unmerge without a designed migration.
- Use transactions for approval, audit and revision updates. Optimistic concurrency or equivalent protects against two reviewers approving incompatible proposals from the same old state.

### F6. Campaign explorer
The explorer is the long-term player-facing product, usable without an LLM:
- Character page: name, aliases, portrait optional, player association, description, status, first/last appearances, related characters, items held, relevant quests, notable events and source citations.
- Item page: canonical name, aliases, description, type, first discovery, current holder/location (or unknown/disputed), acquisition and transfer history, loss/destruction status, related characters and evidence. Distinguish unique items from item types/quantities; advanced stackable inventory can wait.
- Location page: description, visits, related NPCs/factions, discoveries and events. Geographic maps are optional later, not mandatory for a fictional location database.
- Quest/plot page: title, description, state (discovered, active, resolved, abandoned, unknown), participants, clues, chronological developments and linked sessions. A rumor or theory is not a confirmed revelation.
- Faction page: description, membership and allegiance history, related locations and conflicts.
- Timeline: ordered campaign events with session and timestamp links; filters by entity, event type and session; support as-of-session views and an explicit distinction between narrative time and revision time. Unknown in-world dates need not be fabricated.
- Relationship view: navigable typed edges with direction, temporal validity, uncertainty and evidence. Begin with lists/tables; graph visualization is later. Never infer a permanent friendship merely from one friendly utterance.
- Session recap: approved discoveries, notable events, item changes, quest changes, participants, unresolved questions and links to transcript. AI summaries are optional drafts with provenance and stale markers; manual summaries are supported.
- Global search: authorized names, aliases, descriptions, transcript and events; result snippets deep-link to evidence. Start with database full-text search. Permission checks apply to results, counts and snippets, not only detail pages.
- Responsive UI for desktop review and phone lookup during play. Normal browsing must not call a model. Later conversational Q&A retrieves permitted evidence and cites sessions/segments, explicitly separating facts from inference.

## Logical data model and invariants

The following is a proposed relational model. Implement migrations incrementally, not every table at once. UUIDs or equivalent opaque IDs are recommended; do not use names as identifiers. All campaign-owned records must have enforceable campaign scope (including indirect references).

| Record | Essential data and relationships |
|---|---|
| Campaign | ID, title, settings, revision counter |
| User / Membership | Account identity, campaign ID, role, status |
| Player | Campaign ID, optional linked account, display name, aliases |
| Session | Campaign ID, title, sequence/order key, recording date, status |
| Recording | Session ID, digest, media metadata, storage reference, retention policy |
| IngestionRun | Session ID, input digest, model/config, context revision, status, artifact references |
| SpeakerLabel | Recording/run ID, raw label, optional mapped player, mapping revision |
| TranscriptSegment | Session ID, stable ID, source anchors, ordering key |
| SegmentRevision | Segment ID, revision, text, start/end, source speaker label, mapped player override, character attribution, dialogue type, actor, change reason |
| Entity | Campaign ID, kind, canonical name, status, visibility, redirect if merged |
| Alias | Entity ID, spelling, scope, provenance, review state |
| Event | Campaign/session ID, narrative order, event type, revision/status, participants |
| Assertion | Subject entity, predicate, object entity or typed scalar, effective interval/order, revision, state, visibility |
| Evidence | Assertion/event/proposal ID, segment and revision ID, optional word range and quoted excerpt; or explicitly identified manual source |
| Proposal | Run ID, operation/type, payload, provisional references, context revision, review status/reason |
| ReviewDecision | Proposal ID, actor, decision, reason, timestamp, resulting revision |
| LexiconEntry | Campaign ID, observed phrase, preferred spelling/entity, scope, source, status |
| AuditRevision | Actor, target, prior/new revision references, operation, timestamp, reason |
| ProcessingJob | Campaign/session ID, input ref, state, lease, attempt, progress, error |

Use explicit entity subtypes or validated typed attributes for domain fields rather than arbitrary unvalidated JSON. Typed predicates and events must enforce compatible entity types. Evidence is many-to-many. Maintain revision links rather than duplicating mutable facts across unrelated tables. A projection/cache can accelerate current inventory and timelines, but it must be rebuildable from approved state. Define retention/purge behavior separately from ordinary soft deletion.

### Temporal example: the Orb of Excellence
Synthetic example, not actual campaign canon:
1. Session 10, 00:30:05: party discovers ITEM-0042 in a chest.
2. Session 10, 00:30:20: approved acquisition by CHAR-0001 (Aragorn).
3. Session 12, 01:28:49: proposed transfer to CHAR-0007 (Mira); giver initially unresolved.
4. Player fixes Speaker 03's identity; reviewer approves actual transfer with evidence.
5. Current holder becomes Mira. As-of-session-10 holder remains Aragorn.
6. Later correction shows the Session 10 acquisition was misattributed. Revise that acquisition, flag dependent transfer for review, preserve original revision and actor. Do not append a fictional transfer at the date of the correction.
7. If the orb is destroyed in Session 15, record destruction; show no current holder and retain prior ownership.

One unique item's approved possession should not overlap incompatible holders without explicit shared custody or disputed status. Unknown possession is not synonymous with party inventory. The projection must not silently resolve conflicting events by last database write.

## Interchange contract design

The portable package is an ordinary ZIP with a versioned schema and a proposed .adventure extension. It is an interchange envelope, not a serialized database or executable payload.

| Entry | Purpose |
|---|---|
| manifest.json | Package/schema version, package/run/session/campaign IDs, source digest, producer/config, creation time, context revision, file hashes |
| transcript.json | Stable segment references, text, timestamps, raw speaker labels, optional word records and source anchors |
| proposals.json | Optional typed entity, event and assertion proposals with evidence and provisional references |
| source.json | Optional recording metadata and authorized reference |
| media/ | Optional original/derived audio, subject to policy and size limits |

Use JSON Schema or equivalent shared validation with explicit version compatibility; define canonical timestamp units (proposed integer milliseconds) and deterministic ID handling. Distinguish a transcript-only package from a completed extraction; both must import. An offline producer must either use preassigned campaign/session IDs from exported context or explicitly select and reconcile them during import. Never silently create a new campaign on ID mismatch.

Import preview shows session identity, recording digest, package version, segment count, proposed changes, duplicates/conflicts and media size. Validate checksums, required fields, foreign references, bounds, ZIP traversal/symlinks/decompression limits and visibility. Stage payload before transactional commit. Same package/run reimport is a no-op; same session with different run stages a revision and conflicts. Import failures leave authoritative state unchanged. A complete campaign backup/export includes approved records, revisions, membership-independent identities, evidence, and optionally retained media; exclude secrets and unauthorized content. Restore and export are separate from routine session ingestion.

## Integration API sketch

Proposed routes; version and exact request/response schemas to be finalized with implementation. Use campaign-scoped access and consistent errors.

| Endpoint | Responsibility |
|---|---|
| GET /api/v1/campaigns/{id}/context | Read scoped snapshot for target session/order |
| GET /api/v1/campaigns/{id}/lexicon | Read approved interpretation hints |
| POST /api/v1/campaigns/{id}/imports | Validate/stage or commit package with idempotency key |
| GET /api/v1/sessions/{id}/transcript | Paginated/filterable segments with revision metadata |
| PATCH /api/v1/segments/{id} | Authorized correction with expected revision |
| POST /api/v1/sessions/{id}/speaker-mappings | Preview/apply physical speaker mapping |
| GET /api/v1/campaigns/{id}/review | Filtered review queue |
| POST /api/v1/proposals/{id}/decision | Accept/edit/reject/defer with expected revision |
| GET /api/v1/entities/{id}/history | Authorized history, optional as-of session |
| POST /api/worker/v1/jobs/claim | Atomically lease an approved job |
| GET /api/worker/v1/jobs/{id}/audio | Download the original audio for a live lease |
| POST /api/worker/v1/jobs/{id}/heartbeat | Renew the lease and report actual progress |
| POST /api/worker/v1/jobs/{id}/complete | Validate and idempotently accept the transcript |
| POST /api/worker/v1/jobs/{id}/fail | Record a failed attempt and retain the audio |

No direct unrestricted database access by the AI or worker. Authentication for worker uses revocable scoped service credentials, separate from browser users. The API handles validation and domain operations; prompts cannot override permissions. Revisions, run IDs and package digests allow retry without duplicate world changes. A worker must not see private DM context by default; access policy is explicit and applies to external model transmission as well.

## Deployment and operational requirements

- Initial deployment: one conventional web server running frontend, API, PostgreSQL and authorized media storage, with Wintermute separate. Docker Compose is the proposed reproducible deployment, not a mandatory constraint on existing server infrastructure.
- HTTPS and invite-only access before internet exposure. Use established authentication libraries, secure password handling or existing identity provider, secure cookies, CSRF protection, rate limits, and server-side authorization on every resource. No public media URLs or directory listing.
- Store recording/transcript artifacts outside the repository and web root. Authorized streaming supports range requests where needed. Limit uploads, sanitize filenames, validate format and enforce quotas. Use temporary files and cleanup on failures.
- Logs include job IDs, stage, error category and duration, not raw dialogue, credentials or sensitive lore. Keep operational diagnostics accessible to administrators. Provide database migrations, health checks, backup schedule and documented restore procedure. Back up media and database consistently. Test restoration before relying on production.
- Protect privacy of recorded participants; obtain consent for storage and external AI processing, provide retention/deletion mechanisms and disclose hosting operator access. Do not introduce voiceprint enrollment by default. No platform scraping or restricted media extraction as an assumed feature; original uploader files are the baseline.
- Model outages, expired tokens and offline GPU must not disable existing campaign access. Manual imports and manual edits remain usable. Avoid Redis, Kubernetes, graph DB, vector DB, event-stream platform or multi-master replication absent measured need.

## Release plan with concrete exit gates

### M1: Recover and qualify Stenographer
Exit: a clean environment runs a short authorized/synthetic sample through ASR, alignment, optional diarization and normalized/export output; repeatable CLI/config; useful diagnostics; no secrets/private artifacts in Git. Test missing word timestamps, unknown speakers, timestamp formatting, speaker grouping and output collisions. Record compatibility fixes and benchmark baseline; do not build the frontend yet.

### M2: Versioned session contract and import foundation
Exit: a transcript-only package and a package containing synthetic proposals validate and round-trip without lost timestamps or speaker labels. Corrupt hashes, unsafe paths, mismatched IDs, malformed references and duplicate imports are tested. New runs cannot overwrite verified edits. Establish migrations and API domain boundary.

### M3: First usable hosted transcript application
Exit: Jon can sign in from an ordinary browser, import or view a session, search text, play authorized audio if present, correct one segment or map a speaker across a session, and reload to see durable changes. Another user cannot access unauthorized campaign/private content. Concurrent edits and revision audit verified. No LLM required.

### M4: Canonical knowledge and review
Exit: manually create characters/items/events, import synthetic proposals, accept/edit/reject/defer with evidence, see current ownership and prior session ownership, distinguish retroactive correction from later transfer, and flag dependent records on transcript correction. Entity aliases and merge behavior tested. Human decisions survive reimport.

### M5: World-aware AI ingestion
Exit: process a real authorized session or representative synthetic corpus through provider adapter, retrieve campaign context, produce validated evidence-backed proposals and import them. Correct a misspelled alias or identity in Adventure Log and demonstrate subsequent extraction reuses the canonical ID. Test ambiguous speakers, rumors, conflicting facts, context revision changes, historical backfill without future-event contamination, invalid model output and extraction retry without retranscription. Evaluate accuracy on a human-reviewed sample; record false positives/duplicates and cost rather than claiming perfect extraction.

### M6: Campaign explorer and hosted readiness
Exit: character/item/location/quest/faction pages, searchable timeline, filtered source navigation, session recaps and permissions. Demonstrate mobile lookup and complete export/restore. Verify backups, authorization, spoiler isolation, retention and failure recovery. Invite the initial campaign group only after privacy and access controls are ready.

### M7: Automated and independent ingestion (later)
Exit: authorized original upload queues a durable job, outbound worker claims it, records progress and submits validated results, retries safely after disconnect, and shows review-ready session. Optional standalone GUI and Windows CPU/GPU profiles qualified separately. Portable packages remain supported.

## Explicit non-goals and unresolved choices
No automatic canon mutation, mandatory line-by-line transcript proofreading, model training on recordings, mandatory subscription for players, replacement of a virtual tabletop, rules engine, general social platform, automated personality profiling, or complex enterprise tenancy in the first release. Multi-user editing is required; multi-server synchronization is not. Licensing, hosting identity provider, exact UI design, role delegation, provider selection, media retention and final schema remain open. SoundCloud/Spotify acquisition requires verification of platform authorization and terms; no implementation is assumed. All examples and screen requirements above describe proposed behavior, not completed software.
