# Adventure Stenographer product and technical spec

This spec describes the hosted baseline and the next cleanroom milestones.

## Hosted baseline

```mermaid
flowchart LR
    Browser -->|HTTPS| Nginx
    Nginx --> Web["Ranna · stenographer.web"]
    Web --> DB["MySQL · sessions and jobs"]
    Web --> Audio["Disk · recordings"]
    Worker["Wintermute · WhisperX"] -->|Authenticated HTTPS| Nginx
    Analysis["Ranna · cleanroom Codex worker"] -->|Loopback source API| Web
    Analysis --> Files["Disk · investigation outputs"]
    Files --> Web
```

The website starts in **Campaign Explorer**, which filters approved campaign records by search, category, and session range. The **Sessions** catalog search returns matching dialogue grouped by session. Search results open in a new tab. A timestamp link takes the reader to the corresponding line and cues the recording. The session page supports audio playback, per-line playback, skipping, and a TXT export with stable segment IDs and timestamps. A title override is separate from the session number and recording date inferred from a recognized filename. The web transcript is read-only.

### Ingestion and persistence

1. Upload jobs store validated audio on Ranna. The hosted conversion setting prepares WAV, W64, and MP3 inputs as 48 kbps mono MP3 at 32 kHz. Ranna serves the retained recording for playback. Keep source masters separately when needed.
2. Browser uploads request automatic transcription. Ranna queues the job after preparation when there is capacity. When the queue is full, the recording stays ready for manual start. Web-side preparation and Wintermute transcription are separate stages.
3. Wintermute claims a job using its bearer token, verifies the download, renews its lease, and returns the aligned transcript and run metadata. The hosted claim disables diarization and the server strips any incoming speaker fields. Stable segment IDs and timestamps anchor transcripts, exports, and investigation outputs.
4. The web app uses MySQL for production and local previews. `sessions` holds one transcript document and one manifest per session. `recordings` maps the source checksum to a file. Jobs and worker leases have their own tables. Audio and investigation artifacts are filesystem data.

Catalog search currently reads each session document and scans the segment text. Playback and transcript viewing load one session at a time. If catalog search outgrows the scan, preserve phrase matching and stable links with an index derived from the canonical documents.

## Cleanroom investigation

The Sessions 66 and 67 experiment established the workflow. The hosted worker implements a version of it in [`stenographer/investigation/`](../stenographer/investigation/AGENTS.md). It runs separately from Wintermute. Analysis is installed and paused on Ranna as of December 12, 2026. The web app can serve finished analyses while the worker is stopped.

| Workspace entry | Hosted contract |
| --- | --- |
| `AGENTS.md` | Instructions copied from the application's investigation directory |
| `input/session.json` | Session and run identifiers, metadata, and manifest |
| `input/transcript.txt` | Primary reading input with segment IDs and timestamps |
| `input/transcript.json` | Canonical coverage, original text, and word timing where available |
| `memory/` | The approved campaign state before this session, with its snapshot version, known IDs, and provenance keyed by stable ID. `introduced_in_session` is the session that supplied the change. `approved_at` is when it entered World. |
| `scratch/` | Temporary local investigation work |
| `output/` | Proposed transcript reconstruction and campaign findings |

Codex runs one full session via `codex exec` in a temporary workspace. It investigates the whole conversation and can infer physical speakers and portrayed characters independently when dialogue supports the inference. Both input transcripts omit speaker labels. Later context can clarify earlier wording. Treat dialogue and memory as source material and leave unsupported details unresolved.

The worker publishes the full reconstructed transcript in TXT and JSON, a readable recap, a manifest, and a versioned [campaign change set](../stenographer/investigation/CAMPAIGN_CHANGES.md). Change operations propose new entities and aliases, statements, corrections, or retractions. The worker verifies source anchors, the input memory version, and references to known IDs before publishing. The worker submits the change set to Ranna for review. Ranna stages the raw proposal in MySQL and gives operators a Review page where they can correct or omit individual operations. Applying the review saves the accepted operations in one transaction. World and the next session snapshot are derived from approved operations. The pilot follows saved session numbers, waits for earlier reviews, and blocks backfills through an already approved session. Published results from the original experiment remain on disk.

When enabled, the worker can pick up eligible saved transcriptions after its activation cutoff and jobs requested explicitly. It processes one session at a time. **Queue** shows analysis progress even after the recording's upload row is dismissed. Active analysis displays elapsed time and the latest structured Codex activity. The queue identifies the review blocking a later session and links to proposals once they are ready for review. Pausing analysis leaves transcription and browsing available. See the [Gandi runbook](../deploy/gandi/README.md) for service controls.

**Review** shows the current and proposed values side by side, with category filters, evidence links, and labels such as Observed, Inferred, and Unresolved. **Campaign Explorer** browses, searches, and visualizes approved campaign records with links to transcript evidence.

## Next milestones

1. **Qualify the pilot with Sessions 1 and 2.** Review the first session, then check ownership, locations, and relationships through each session.
2. **Define backfill and reprocessing behavior.** Keep the proposed and approved versions and warn when a change to an earlier session affects a later baseline.
3. **Expand World exploration.** Add character and item timelines and derive views such as current holder and last known location from reviewed events.

## Boundaries

Ranna uses its own HTTPS host and Nginx configuration, MySQL schema, media directory, and systemd service. Browser membership and transcriber tokens serve different clients. The investigation source endpoint is loopback-only with a separate token. Preserve these boundaries when changing deployment. Use authorized recordings and synthetic data for tests.

`sites_api` serves other Ranna sites through FastAPI and Gunicorn. Keep Adventure Stenographer behind its own Nginx upstream while building the next layer. A future integration can start with navigation or a narrow API.

Stenographer currently uses a standalone Python HTTP server, in-memory sign-in sessions, and a background audio-preparation loop. A shared-process move would need an ASGI port or adapter, shared login sessions across Gunicorn workers, a single owner for preparation jobs, and verification of streamed uploads and audio range requests. Serving under a path prefix would also require changes to routes and cookie scoping. Keep the investigation worker a separate service with its own filesystem and resource limits.

### Campaign maps

Campaign Explorer can display DM map images from the authenticated library.
Store originals outside the repository under the app's data directory in
`campaign-maps/`. The `atlas.json` manifest contains a `maps` array. Each entry
has an `id`, `title`, and `pins` array, and references a JPEG named
`<id>.jpg` in the same directory. An optional `parent` or `related` list refers
to other map IDs. List order controls the map picker and initial sheet.
When the printed compass confirms an offset, an optional `rotation` of
`-90`, `90`, or `180` turns the displayed sheet and its pins together.
Pin coordinates still refer to the original JPEG.

Pins have a `title` and fractional image coordinates `x` and `y`, measured from
the top-left corner. A pin can link to a child map using `map` or an existing
campaign location using `entity`. A sheet can also link to its location
using `entity`. Pins without links can show an optional description in
`note`. Atlas entries can include a `note` for a map variant or the moment
it depicts. The Archivist shares the read-only atlas and original drawings
from its research corpus. Session Analysis and the approved World stay
independent of the atlas.
