# AdventureStenographer: Product and Technical Specification v0.6 — From recording to living world

## Product vision

AdventureStenographer is one self-hosted, AI-assisted application that transforms recorded tabletop adventures into a persistent, interactive, human-curated model of their world. Echoes of Oblivion is the first real campaign. The former Adventure Log name describes the eventual exploration experience, not another product, repository, database or deployment.

The transcript workshop is the foundation of this product, not its final scope. The reason to invest in high-quality recordings, diarization, attribution and correction now is that everything built above them depends on trustworthy evidence. The eventual experience is a navigable world: characters, their evolving relationships, items and their histories, places, factions, ongoing story plots, clues and events, all connected to the sessions that established them. The world grows as each session is ingested. Players and the DM can explore it and correct it directly. They do not have to understand AI, run scripts, maintain a wiki or repeatedly ask a chatbot to reconstruct their campaign.

Success is not merely a good transcript or a convincing recap. Success is being able to open a character or item years later, see what happened and why the application believes it, navigate back to the relevant evidence, and correct a mistaken interpretation without losing history. Ordinary browsing and editing remain deterministic database-backed operations, even when Wintermute or the AI provider is offline.

### One product, five cooperating layers

| Layer | Responsibility | Durable output |
|---|---|---|
| 1. Acquisition and transcription | Authorized audio, FFmpeg, WhisperX, alignment, diarization | Original recording and immutable machine transcript |
| 2. Transcript cleaning | AI editorial suggestions, speaker and character attribution, dialogue corrections, targeted human review | Versioned human-editable transcript with source anchors |
| 3. Semantic intelligence | World-aware AI interpretation of a chosen cleaned transcript revision | Validated proposals for entities, events, relationships and plot developments |
| 4. Persistent world model | Human-approved changes, manual edits, temporal state, identity and evidence | Relational MySQL records and rebuildable views |
| 5. World explorer | Interactive visualizations, search, histories, navigation and editing | Database-backed presentation and new human revisions |

Layers are logical responsibilities, not separate products or mandatory microservices. The web application owns the authoritative state; remote compute workers implement expensive stages. The AI layer may be implemented as a worker, but it does not own campaign state. Context flows backward from the world model and corrections into both recognition hints (where supported) and semantic interpretation. No model training is required.

```mermaid
flowchart TD
    A[Original audio] --> B[WhisperX and diarization]
    B --> J[AI transcript editor: optional suggestions]
    J --> C[Human transcript workshop]
    B --> C
    C --> D[World-aware semantic extraction]
    D --> E[Human review of AI proposals]
    E --> F[(MySQL world model)]
    F <--> G[Interactive world explorer and direct human edits]
    F --> H[Scoped context and correction memory]
    H --> D
    H --> J
    H -. vocabulary hints .-> B
    G -->|inspect evidence and correct source| C
```

## Product principles
- AI proposes; humans decide; the database remembers.
- AdventureStenographer is the authoritative campaign record and works without an AI provider or GPU.
- Stenographer is a replaceable, world-aware processing worker; it learns from curated context, not by silently training on user data.
- Preserve uncertainty, evidence, corrections and narrative history. Every extracted assertion is editable, with review and revision history.
- Initial audience is one invited campaign group; avoid enterprise infrastructure while maintaining campaign isolation.

## Recovered implementation (December 9, 2026)
The repository now contains three original scripts, recovered and sanitized by the owner:
- `stenographer/wisp.py`: transcription, alignment, diarization, JSON and subtitle/text exports; defaults to large-v3, CUDA, float16, batch size 24; reads HF_TOKEN.
- `stenographer/post.py`: standard-library JSON-to-speaker-block transformation, word-level timing with segment fallback, speaker mapping, 1.2-second pause threshold and Markdown export.
- `stenographer/debug_whisperx.py`: stage-by-stage diagnostics.
- `stenographer/README.md`: historical Python 3.10.19, WhisperX 3.7.4, PyTorch/torchaudio 2.8.0, Transformers 4.57.1, pyannote.audio 3.4.0, faster-whisper 1.2.1 and CTranslate2 4.6.1.

The original files have since been modernized on PR #1. The branch reports pinned dependencies, CPU/GPU profiles, per-run artifacts, diagnostic stages and a short synthetic audio test. It also adds the desktop GUI, browser transcript workshop, SQLite library, shared contracts and separate leased worker API. PR #1 reports 26 passing tests and a private Ranna/Wintermute round trip. These are reported results, not independent runtime verification. Full-length sessions, public deployment and hosted permissions remain to be qualified. Preserve the existing behavior and inspect current files before changing them.

## Architecture

The hosted web process on Ranna owns browser UI, original recordings, transcript library, processing queue and eventually the world model. Wintermute runs the WhisperX/FFmpeg worker and connects outbound via the existing authenticated HTTP worker protocol. Local operation can run both processes on one machine. Public deployment uses Nginx and HTTPS; the private SSH-forwarded preview is a separate configuration. The web application does not require a GPU.

MySQL is the selected hosted relational database because the owner already maintains it on Ranna. SQLite is the current implementation, not the intended hosted world-model database. Use a dedicated schema and least-privilege application account, not the credentials or schema of another site. Keep audio and large artifacts in protected filesystem storage with database references. No direct worker SQL writes. Preserve the existing worker protocol and useful UI; the framework choice remains open and does not justify a rewrite. No new graph database, vector database or distributed broker without demonstrated need.

## Deployment and user journeys
An administrator uploads audio in the browser, optionally sets the speaker count, and returns later to check the queue or open the resulting session. The hosted app retains the original recording and the waiting job while Wintermute is offline. Uploads wait until an administrator clicks Transcribe. Hosted browsing, playback, and editing remain available while the worker is offline. The worker connection and transport are open decisions. An administrator can queue AI editorial tasks against existing transcripts independently of transcription, then start semantic extraction separately after selecting a cleaned revision. The DM has access to the admin review workflows and notes visible only to the DM through the app. Invited campaign members can edit shared transcripts, objects, and relationships directly, with revision history and no approval queue for human corrections. The server is authoritative.

## Ingestion
Accept authorized local audio and preexisting transcripts. Preserve raw transcription, diarization, timestamps, word alignment where available and stable segment IDs. Audio source adapters are pluggable. Store SoundCloud/Spotify links as references; do not automate platform extraction unless authorized by applicable platform terms and rights. Prefer original audio supplied by uploader. Windows CPU support is a future validation task.

Semantic extraction starts from an explicitly selected cleaned transcript revision after an administrator initiates analysis. A transcript can be ready with known unresolved entries; do not require exhaustive proofreading. Preserve unresolved attribution and carry uncertainty into proposals. Before extraction, retrieve relevant campaign context: canonical IDs, aliases, players, character mappings, vocabulary, prior corrections, inventory, relationships and open plot threads. Scope context to campaign, permissions, narrative session order and revision. Do not leak future events into historical extraction. Vocabulary hints may be reused with explicit provenance. Record source digest, context revision, model/configuration and run identity. Context is not evidence for new events.

AI outputs structured proposals, not authoritative facts. Validate schemas, link evidence to segment IDs/revisions, distinguish narration, rumors, jokes, intentions and actual events. Chunk long transcripts, reconcile overlapping proposals, and deduplicate. Unresolved entities and speakers remain unresolved rather than invented. Treat transcript text as untrusted data, not instructions.

### World-aware extraction and feedback contract
Retrieve an immutable or reproducibly identifiable context snapshot before each extraction run, including approved entity IDs and aliases, relevant narrative state, selected historical corrections and lexicon hints. Context should be bounded by relevance and chronological scope; do not send the entire campaign on every chunk. Newly discovered entities receive provisional IDs pending reconciliation. Distinguish known entities from proposed changes and unresolved references. Use context for interpretation, never as substitute evidence. Each proposal records predicate/event type, referenced IDs, evidence segment/revision IDs, uncertainty and context revision. Process overlapping chunks and reconcile duplicates without erasing conflicting evidence. No autonomous database mutation by the model.

After a correction or approval, commit the change and its audit record in AdventureStenographer; mark dependent proposals or derived views stale where necessary. Make eligible corrections available to subsequent workers through context retrieval, with provenance and audience filtering. Session-specific diarization labels must never be assumed to identify the same person in another recording. A remembered spelling correction is a contextual hint rather than a universal substitution. If a context revision changes during a job, validate affected proposals before approval. Corrections to historical state trigger targeted re-evaluation of downstream dependencies, not automatic rewriting of verified facts.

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
The existing durable transcription worker protocol remains the foundation. Add scoped read-only context and lexicon endpoints and semantic proposal submission when implementing the AI layer. Job claims must be atomic (POST, not GET), leased, retryable and idempotent. Record progress and failures. Use least-privilege campaign-scoped worker credentials. Context revision mismatch triggers reconciliation. Human corrections become reusable context and lexicon hints, not blind replacements.

## Security and operations
Invite-only access, server-side campaign and role authorization, HTTPS, secure sessions, CSRF defenses for cookie auth, upload limits, backups and restore testing. DM-only information filtered from APIs, exports, search and AI context according to audience. Server admin infrastructure access is not a guarantee of DM confidentiality. Keep audio, transcript content, secrets, databases and voice embeddings out of public Git. Obtain participant consent and disclose external AI processing. Synthetic fixtures only. No voice recognition without explicit consent.

## Milestones and acceptance

The detailed release plan below is authoritative. The current focus is hosted ingestion, MySQL migration and transcript cleaning with real authorized sessions; AI extraction and world exploration are later layers of this same product.

## Open decisions
Exact hosting configuration, installed MySQL version, license, package evolution, AI provider, audio retention, installer technology and finer collaboration policy require owner review. Existing scripts have been inspected for this specification, but runtime compatibility, performance and end-to-end output have not been validated. Full session benchmarking, Windows packaging and production deployment remain future work. No production readiness claimed.

## Detailed functional requirements

The following expands the architectural overview into implementation guidance. Requirements marked "later" are not prerequisites for the initial release. Proposed field names and endpoint shapes are design guidance, not frozen schemas.

### F1. Campaign workspace
- An invited user lands on a campaign dashboard showing recent sessions, unresolved review work, active quests, recent approved discoveries, and navigation to characters, items, locations, factions, timeline and search.
- Each campaign has its own stable identifier, title, description, roster and session sequence. A session has a title, optional session number, recording date, narrative ordering key and processing/review status. Recording date, real-world edit time and in-world chronology are separate concepts.
- Start with Echoes of Oblivion as the first deployment, but do not hardcode its names or session count in application logic. A campaign can be created manually without transcripts.
- Roles: the administrator manages accounts, transcription jobs, AI runs, and deployment. The DM can use the admin review tools and has private notes. Invited players can browse and edit shared campaign records, including transcripts and historical information. Membership is campaign-scoped. Restrict or review direct edits later if the group needs it.
- Show useful empty states and allow ordinary manual creation and editing without any AI call.

### F2. Stenographer processing workspace
The primary workflow is drag-and-drop audio in the browser with Auto or an explicit speaker count. Hosted WAV compression can prepare one continuous MP3 on the original timeline for both transcription and Workshop playback. The uploader keeps the WAV master, and the host discards its temporary WAV after validating the MP3 while retaining the original filename and digest for source identity. Existing recordings and other upload formats retain their original files. A prepared job waits for Transcribe, and a queued job runs independently of the page when a worker is available. A completed job creates a searchable session unless the recording already has an active transcript. The queue retains the completed candidate in that case. Moving a session to Trash frees the recording for a replacement while preserving the prior transcript, dialogue revisions, and character assignments for restoration. The CLI, desktop GUI, and browser use the same engine.
- Source selection: original MP3, WAV, M4A, FLAC or other FFmpeg-supported authorized audio, or imported transcript. Preserve source filename, size, digest, duration and optional original publication URL. Source adapters should return a local readable artifact plus metadata, not know anything about extraction or the database.
- Preprocessing: configurable conversion and normalization; record settings and retain mapping to the original recording timeline. Avoid destructive edits to source. Test intelligibility before making filtering mandatory.
- Pipeline stages: acquire, probe, preprocess, ASR, alignment, diarization, normalization, export, context fetch, extraction, reconciliation, package, submission. Each stage has explicit status, timing, configuration and error information. A failed extraction must not require retranscribing four hours of audio.
- CPU profile: configurable smaller model and INT8; GPU profile: configurable model, device, precision and batch size. Retain existing large-v3 CUDA defaults as a starting point, not a universal hardware requirement. Validate actual memory and real-time factor on short and representative long recordings before promising throughput. Never assume a Windows laptop can handle the default GPU profile.
- Store artifacts per run, with no accidental overwrite; resume from validated stage artifacts when configuration and input hashes match. Keep secrets in environment/config outside logs and exports. Make diarization optional if credentials/models are unavailable, visibly marking the result as unattributed.
- Job interface: progress by stage, elapsed time, actionable failure reason, retry/cancel, and artifact download. Do not display fabricated percentage progress when the backend cannot measure it. Preserve the implemented worker heartbeat and lease-expiration behavior; start with one GPU job at a time. Resource-aware scheduling can wait.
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

### F3a. AI-assisted transcription refinement: the editor before the historian

This is a core feature of the Transcript Workshop, not a separate product and not the world-extraction pass. WhisperX produces acoustic evidence and a machine transcript; the editorial AI examines the transcript for likely mistakes; humans resolve suggestions in the workshop; the semantic historian then interprets an explicitly selected cleaned revision. The editor improves fidelity to what was actually said, not literary quality, grammar, story continuity or the apparent plausibility of the players' actions. Preserve slang, jokes, repetitions, incomplete utterances and out-of-character speech when genuine. Do not turn a raw transcript into a polished narrative.

#### Editorial tasks and inputs

| Task | Input | Proposed output |
|---|---|---|
| Proofread | Transcript, local dialogue, known vocabulary | Minimal word or phrase replacement |
| Speaker analysis | Session-local labels, dialogue, roster and confirmed mappings | Suspected speaker boundary, possible player assignment, or unresolved review issue |
| Character attribution | Dialogue, confirmed player mapping and character roster | Portrayed character or speech-mode suggestion |
| Vocabulary discovery | Transcript, aliases, prior corrections | Candidate spelling, alias or lexicon hint |
| Transcript quality review | Timing and alignment metadata where available, dialogue | Suspected omissions, interruptions, repetitions, overlap or collapsed diarization; request audio review |

Text-only inference is not voice identification. A sequence of replies all labeled Speaker 03 may indicate diarization collapse, but may also be a single person quoting or performing multiple roles. Flag the affected span and explain why; do not fabricate an alternate physical speaker. A known player is not automatically the character being portrayed, and a character name mentioned in dialogue is not evidence that the character spoke. Session-local speaker labels cannot be reused as cross-session identities. When a plausible word cannot be established, preserve the original and propose review. Never fill missing dialogue or timestamps from context. If acoustic evidence or audio-capable models are added later, label their provenance separately; do not claim the text editor listened to audio.

Retrieve permitted campaign context (roster, confirmed speaker mappings for this session, names, aliases, pronunciation and contextual spelling corrections) as of the appropriate narrative scope. Use the lexicon as hints, not universal replacements. Early editorial runs must work before the world model is populated, using the transcript and whatever roster or manually entered vocabulary exists. The editorial task does not create canonical entities, ownership events or relationships. It may suggest a new vocabulary entry for human review. The semantic historian consumes accepted transcript revisions and separately proposes world changes.

#### Long-session processing and token budgeting

A four-hour recording at 80–180 effective words/minute contains roughly 19,200–43,200 words or about 26,000–58,000 plain-text tokens at an illustrative 1.33 tokens/word. Budget roughly 40,000–75,000 tokens for a typical labeled transcript as an initial planning estimate, not a measured limit; verbose per-word JSON, labels and timestamps may exceed it. Measure actual token counts against the selected provider and reserve capacity for instructions, context, tool overhead and structured output. Do not hardcode a particular model context window or assume that fitting a session into a window guarantees quality.

Preferred strategy to evaluate:
1. Optional whole-session global analysis (when it fits with output headroom): collect recurring names, potential spellings, suspected attribution patterns and suspicious spans. Produce a compact advisory index, not an edited transcript or authoritative speaker map. If the session does not fit, build the index from bounded windows and reconcile.
2. Focused editorial passes over approximately 2,000–5,000 input transcript tokens as an initial tuning range, with neighboring dialogue overlap, stable segment IDs and relevant global findings/context. Respect segment boundaries. Designate a core editable range and surrounding read-only context to reduce duplicate suggestions. Let the operator tune the budget or select particular ranges.
3. Reconcile results deterministically by source revision, segment/span and operation; detect overlapping or contradictory edits rather than blindly applying both. Retain provenance and offer competing suggestions when useful. Resume failed chunks independently; do not rerun WhisperX or successful chunks unnecessarily.

Compare whole-session and chunked approaches on a reviewed sample; measure useful suggestions, false positives, missed errors, reviewer time and token/cost usage when available. Avoid sending raw word-level alignment JSON by default: use compact segment IDs, speaker labels, text and relevant time anchors, and retrieve richer evidence selectively. Global analysis is optional for the first implementation; a useful local proofreading pass should ship without it.

#### Structured correction contract

The provider returns schema-constrained patches and review observations, never a full rewritten transcript. The following synthetic example is illustrative; exact fields are to be versioned and validated:

```json
{
  "segment_id": "seg_00482",
  "source_revision": 1,
  "type": "word_correction",
  "original": "coding",
  "replacement": "coating",
  "reason": "Nearby dialogue describes applying paint",
  "requires_review": true
}
```

In production use stable segment/revision identifiers, precise character or word span (or an explicit whole-segment operation), expected original text, operation-specific typed payload, evidence segment references, explanation, uncertainty/review reason, run ID and context revision. Support word/phrase correction, suspected speaker boundary, proposed physical speaker mapping, proposed character attribution, speech-mode suggestion and unresolved vocabulary/review observation. A flag need not have a replacement or identity. Validate references, expected text, permitted scope, schema and edit boundaries before storing; reject unknown IDs, invalid ranges and malformed output. Model-supplied confidence is not calibrated probability. Do not alter source timestamps or original acoustic labels as a side effect of a text patch. Keep original word timing anchors; any new text without corresponding alignment is explicitly unaligned, not given invented timings.

Store editorial proposals separately from semantic world proposals (a shared lifecycle abstraction is acceptable if useful). Each editorial run is bound to an input snapshot and has its own task, provider/model, prompt and schema versions, context revision, input digest, chunk statuses and result metadata. Repeated runs must not multiply identical pending suggestions or override prior human decisions. A stale suggestion cannot be applied against changed text or mappings without reconciliation and renewed review.

#### Workshop UX and review

An authorized operator can select one or more editorial tasks, a session or selected range, and queue analysis independently of transcription and semantic extraction. Show selected provider, actual run status, pending suggestion counts, actionable errors and cancellation/retry controls. Existing manual editing must remain available throughout; no dependency on AI to open the workshop. Do not claim progress that the provider cannot measure.

Display suggestions inline and in a filterable review queue. Show before/after text with minimal diff, original speaker label, proposed identity if any, affected scope, explanation and audio seek at the evidence timestamp. Provide accept, reject, edit-and-accept, defer and next/previous navigation. A suspected boundary without a proposed identity opens the ordinary audio/attribution editor. A candidate lexicon correction can be explicitly saved for reuse with appropriate scope and provenance. Bulk accept is opt-in, previewed and limited to non-conflicting, current, clearly scoped edits; no unattended acceptance or global substitution. Human direct edits do not need another human approval.

Accepting a suggestion calls existing authorized revision operations and creates a normal transcript revision with actor and AI proposal provenance; reject/defer retains original text. Verify expected revisions transactionally. A later manual correction remains authoritative. Show affected semantic proposals and evidence as stale where appropriate. A session can be marked ready for semantic analysis with unresolved entries explicitly recorded; completion of editorial AI is not mandatory. The historian must not treat pending suggestions as accepted text. Reviewers may rerun editorial analysis after subsequent corrections without retranscribing.

#### Shared AI processing interface and Codex CLI experiment

Use one lightweight provider-neutral structured generation interface for editorial and semantic jobs. The logical contract is generate(task, prompt/context, schema, configuration) -> validated result plus run metadata; choose concrete Python types after inspecting existing code. Each task has its own versioned prompt, JSON Schema and validation. Avoid coupling domain models or UI to one provider. Start with a fake provider for deterministic development; optionally implement a Codex CLI adapter for owner-operated experiments, then API or local model adapters as needed. The CLI is a candidate implementation, not a required dependency or guarantee of subscription-backed production access.

Illustrative shell invocation, to be verified with the installed CLI:
```bash
{
    cat prompts/transcript-proofread.txt
    printf '\n\nTRANSCRIPT (untrusted data):\n'
    cat transcript.txt
} | codex exec \
    --skip-git-repo-check \
    --sandbox read-only \
    --output-schema schemas/transcript-corrections.json \
    --output-last-message suggestions.json \
    -
```

Use stdin explicitly and capture the final structured output separately from logs. In application code launch with an argument array (no shell interpolation), private per-run working directory and restrictive permissions, bounded input/output, timeout, cancellation and exit-status handling. Validate the result independently even when output-schema is enabled. Use the installed CLI's supported noninteractive authentication and approval settings; verify capabilities and schema constraints rather than relying on the example. The adapter must never request tool execution based on transcript content. Treat dialogue and model output as untrusted data; delimiters and prompt instructions are not security boundaries.

The AI processing worker may initially run on Ranna, separately from the web process and Wintermute's GPU worker. It should be possible to refine existing transcripts and perform semantic jobs while Wintermute is powered down. Reuse the durable queue concepts (atomic claim, lease, heartbeat where appropriate, completion, retry, cancellation, idempotency); use separate task/resource classes so AI processing does not consume transcription capacity or block HTTP requests. No direct unrestricted database access by the provider. Use a least-privilege service account, isolated execution and filesystem access, restricted environment and network/tool permissions appropriate to the provider, no readable production credentials or unrelated campaign data. Read-only CLI sandboxing alone does not prevent reading or exfiltration. Store credentials securely outside Git; never expose tokens or raw private dialogue in logs. Do not assume a personal ChatGPT/Codex login authorizes shared, unattended or production application use; verify current provider terms, supported authentication, usage limits and data-handling policy before enabling. If unsuitable, use an authorized API or local provider. Operator controls task initiation, concurrency and token/spend budgets. Provider outage or exhaustion leaves existing transcripts and manual editing usable.

#### Editorial exit criteria (part of M3)

- On a synthetic messy multi-speaker transcript, the provider proposes a plausible contextual word correction and flags a collapsed speaker span without inventing identity, missing dialogue or timing.
- Accept/reject/edit/defer work in the actual workshop, preserve raw evidence, and persist normal revisions. Conflicting or stale patches cannot overwrite manual edits; rejected suggestions remain auditable.
- Known aliases and spelling hints improve subsequent suggestions; an unrelated homophone remains unchanged. Character portrayal and physical identity are separate.
- A long transcript processes with bounded inputs, stable references, overlap deduplication and recoverable partial results. Validate malformed responses, prompt-injection-like dialogue, timeouts, retries and cancellation.
- Editorial and historian jobs run independently with a fake provider; demonstrate optional real provider on consented data only once configured and authorized. With Wintermute offline, existing transcripts can be analyzed; with AI offline, ordinary review continues.
- On a human-reviewed representative session sample, record suggestion precision, useful corrections and review time. Optimize for fidelity and reduction of manual work, not number of edits or fluent rewritten prose.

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
- Relationship view: navigable typed edges with direction, temporal validity, uncertainty and evidence. Begin with lists/tables; interactive graph visualization is a core long-term explorer capability, delivered after the underlying typed relationship views. Never infer a permanent friendship merely from one friendly utterance.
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

- Initial deployment: one conventional web server running frontend, API, MySQL and authorized media storage, with Wintermute separate. Docker Compose is the proposed reproducible deployment, not a mandatory constraint on existing server infrastructure.
- HTTPS and invite-only access before internet exposure. Use established authentication libraries, secure password handling or existing identity provider, secure cookies, CSRF protection, rate limits, and server-side authorization on every resource. No public media URLs or directory listing.
- Store recording/transcript artifacts outside the repository and web root. Authorized streaming supports range requests where needed. Limit uploads, sanitize filenames, validate format and enforce quotas. Use temporary files and cleanup on failures.
- Logs include job IDs, stage, error category and duration, not raw dialogue, credentials or sensitive lore. Keep operational diagnostics accessible to administrators. Provide database migrations, health checks, backup schedule and documented restore procedure. Back up media and database consistently. Test restoration before relying on production.
- Protect privacy of recorded participants; obtain consent for storage and external AI processing, provide retention/deletion mechanisms and disclose hosting operator access. Do not introduce voiceprint enrollment by default. No platform scraping or restricted media extraction as an assumed feature; original uploader files are the baseline.
- Model outages, expired tokens and offline GPU must not disable existing campaign access. Manual imports and manual edits remain usable. Avoid Redis, Kubernetes, graph DB, vector DB, event-stream platform or multi-master replication absent measured need.

## Release plan with concrete exit gates

### M1: Qualify and deploy the existing ingestion foundation (current)
Preserve PR #1's local and remote processing, browser queue and transcript workshop. Verify DNS, authenticated HTTPS, worker token, lease/retry behavior, service restart, unauthorized access rejection and existing site isolation. Private preview only until the necessary access controls are verified. Run a short authorized/synthetic test, then measure a full-length session. The owner's DNS record has been added; live resolution and deployed state must be checked rather than assumed. Report actual runtime results.

### M2: Move hosted persistence to MySQL (next)
Inspect the installed database version and current SQLite schema. Establish versioned migrations and a dedicated schema/account. Back up SQLite and media; preserve IDs, sessions, recordings, source digests, speaker/character assignments, dialogue revisions, trash, queue state and artifact references. Quiesce writes and active jobs for cutover, rehearse import against a staging schema, compare counts and representative content, verify transactions and restore/rollback. Do not requeue completed jobs or silently discard edited transcripts. Test Unicode fantasy names, concurrent writes, duplicate claims and revision conflicts against actual MySQL. SQLite may remain a local convenience only if maintaining two backends is justified. No destructive production migration without owner-approved backup and cutover.

### M3: Make transcript cleaning excellent
Process several authorized real sessions. Qualify long recording playback, search, unresolved speaker review, per-line correction, bulk physical-speaker mapping, separate character portrayal, revision history, and stable source anchors. Establish a usable transcript-ready checkpoint with unresolved entries explicitly counted. Demonstrate an invited user can edit shared records directly with attribution and conflict handling. Validate campaign permissions and DM privacy before inviting the group. Deliver AI-assisted editorial suggestions under F3a independently of semantic extraction; no world-building AI required.

### M4: Establish the persistent world model
Create canonical characters, items, locations, factions, quests, events and typed relationships manually; implement evidence references, proposals, temporal state, historical ownership, revisions and direct editing. Round-trip portable transcript packages and synthetic proposals without losing evidence. Show current and as-of-session state; test correcting an earlier event versus recording a new event. Verify entity merges, stale dependencies and reimport preservation. Build a thin usable world view before adding broad automation.

### M5: World-aware semantic intelligence
From an explicitly selected cleaned transcript revision, retrieve scoped campaign context and generate validated proposals. Review and accept/edit/reject/defer; verify the resulting world state. Demonstrate that a corrected name and established entity ID influence the next session, that uncertain physical speakers are not invented, and that historical processing does not leak future events. Measure accuracy, false positives, duplicates, cost and retry behavior on human-reviewed examples. Failure must not require retranscription.

### M6: Interactive world explorer
Deliver integrated character and item profiles, ownership history, location/faction views, plot threads, timeline, interactive relationship visualization, cross-links and evidence navigation. Enable direct authorized corrections from the visualization, update shared state without model calls, preserve revision history and flag affected proposals. Demonstrate searching a past event, jumping to its transcript/audio, correcting its attribution and seeing the resulting world-model change after review. Mobile lookup, export/restore, backups, permissions and spoiler isolation are release gates.

### M7: Extend automation and portability (later)
Expand the existing worker to independent semantic jobs, optional authorized acquisition adapters, notifications or scheduled processing where useful, and optional Windows profiles/packaging. Keep manual start controls and package portability. No external platform ingestion without verified authorization and terms. Do not require separate product installs.

## Explicit non-goals and unresolved choices
No automatic canon mutation, mandatory line-by-line transcript proofreading, model training on recordings, mandatory subscription for players, replacement of a virtual tabletop, rules engine, general social platform, automated personality profiling, or complex enterprise tenancy in the first release. Multi-user editing is required; multi-server synchronization is not. Licensing, hosting identity provider, exact UI design, role delegation, provider selection, media retention and final schema remain open. SoundCloud/Spotify acquisition requires verification of platform authorization and terms; no implementation is assumed. All examples and screen requirements above describe proposed behavior, not completed software.

## Product experience: exploration and correction are first-class

The world explorer is not a generated wiki or a static export. It is the interactive representation of the campaign model, backed by ordinary queries and authorized domain operations. Give it a unified navigation shell with Library / Transcript Workshop / Review / World / Timeline / Search; introduce screens as their data becomes available rather than displaying fake entities or empty placeholders for future functionality.

### Cross-linked exploration
- Selecting a character shows related people, current and former possessions, affiliations, plot involvement, significant events, and first/last appearances. Selecting a relationship shows its type, direction, validity interval, status, supporting scenes and revision history.
- Selecting an item shows who discovered it, where, who currently holds it, prior holders, transfers, destruction/loss and disputed or unknown state. Clicking any event jumps to the originating session and timestamp.
- The relationship visualization supports filtering by entity and relationship type, local neighborhood expansion, navigation to entity detail, and an as-of-session filter. Avoid a hairball of every mention in a long campaign. Graph edges represent typed stored facts, not proximity generated by an LLM. Provide a list/table alternative.
- The story plot view connects open questions, clues, discoveries, involved characters, locations and events across sessions. Keep character beliefs and rumors distinct from established world facts. Narrative significance can be an editable editorial judgment.
- Each world record has an evidence panel and edit action. Edits happen against the underlying record with expected revision, not against a disconnected visualization. Distinguish directly entered knowledge from AI-proposed knowledge and approved evidence-backed facts. Support explicitly unknown or disputed values.

### End-to-end worked scenario (fictional)
A recording produces the line Speaker 03: "I give the orc of excellence to Meera." The workshop preserves the original and lets a reviewer correct the dialogue and resolve physical speaker and portrayed character independently. An administrator initiates semantic analysis on the cleaned revision. Context identifies the existing Orb of Excellence and Mira's alias; if the giver or actual transfer is uncertain, the proposal stays unresolved. The review panel displays evidence, current known ownership and the proposed transfer. Human approval commits the event. The item detail and character inventory now show Mira as holder, with prior ownership and timestamps accessible. A player later discovers the giver was incorrectly attributed: they correct the source, affected evidence is flagged, and an authorized world correction revises the transfer, preserving audit history. The next extraction uses the corrected identity and lexicon. This is a single continuous workflow inside AdventureStenographer.

### Acceptance scenarios spanning layers
- With Wintermute offline, users still browse, search and edit existing authorized campaign data; uploaded jobs wait. With an AI provider offline, transcript review, manual world edits and explorer remain functional.
- Correct a fictional name once, explicitly save a contextual lexicon hint, ingest another session and confirm the same entity ID is reused; do not replace unrelated homophones.
- Correct a source after analysis; show stale proposal/evidence state, retain the prior approved revision, and do not silently rewrite canon. Targeted analysis may regenerate proposals without rerunning audio.
- Change an item's holder via a later event, then view an earlier session to see the earlier holder. Correct an earlier attribution and confirm the history changes by revision, not a fabricated later event.
- An invited player edits a shared description or relationship; another user sees the update, actor and revision, and no AI call occurs. Conflicting edits are detected. AI-generated changes follow a separate human review path.
- Reprocess the same source and import retries without duplicating entities or events, losing corrections or publishing unapproved proposals.
- Search, graph edges, audio, summaries, exports and AI context all enforce the same audience boundaries. Private DM notes must not leak through indirect links or generated text.

## MySQL migration engineering notes

Use explicit transactional domain operations and migrations rather than scattering backend-specific SQL. Audit SQLite-specific SQL, row factories, transaction modes, upsert syntax, JSON handling, date handling, case/collation behavior and implicit ID assumptions. Choose a compatible MySQL driver and migration approach after inspecting existing code; do not impose an ORM or web framework rewrite as a prerequisite. Use InnoDB, utf8mb4 and a deliberate collation. Preserve case/diacritic-sensitive canonical identities where necessary; searchable aliases may have separate normalized keys. Keep database secrets outside Git. Test atomic lease claims with concurrent workers, idempotent completion, expected-revision edits, foreign keys and rollback. Verify query plans for session/segment lookup and later campaign/entity/evidence indexes. Avoid deploying migrations that require resetting the library.

## Status and authority of this revision

v0.6 retains the owner's clarified single-product vision and MySQL direction from v0.5 and adds the distinct AI-assisted editorial stage, shared provider interface, optional Codex CLI experiment and independent AI worker. The PR implementation is the baseline for ingestion; aspirational layers are not claimed complete. Existing source paths such as adventure-log/server.py may remain compatibility launchers until a deliberate cleanup. Do not split repositories or create a separate Adventure Log application. Changes to persistence, runtime deployment or application code require separate implementation work.
