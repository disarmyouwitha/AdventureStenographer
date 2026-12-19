# The Archivist

Phase 1 adds private research chat for campaign admins and DMs. Each signed-in account owns its conversations. The app stores them as private JSON beside the Codex thread ID, and the official SDK resumes the thread for each follow-up. The browser streams updates over the existing authenticated web server. One turn runs at a time on Ranna.

Every turn uses medium reasoning effort. Investigations run until Codex finishes or the operator selects **Stop**. Stop requests an SDK interrupt and closes the SDK if the interrupt stalls. Browser disconnects leave the turn running. The chat reconnects to its latest snapshot and displays a retryable error if the provider fails.

## Research storage

- `corpus/current` points to the shared corpus under the Archivist data directory. Before a turn, the app checks the approved campaign version, session catalog, transcript hashes, available analysis artifacts, and map files. Refreshes reuse unchanged files and publish a complete replacement together. The SDK receives read-only access to the active corpus.
- Each conversation has a private `<conversation-id>.workbench` directory beside its chat JSON. Codex can write notes, scripts, and intermediate files there. They persist across turns and restarts as provisional research. Approved campaign knowledge comes from the shared corpus.
- The app records the approved campaign version on the assistant turn before starting Codex. The SDK permission profile grants write access to that conversation’s workbench and read access to the corpus and minimal runtime. Tool networking is disabled and tool reads of the Codex credential store are denied.

The chat streams answer text, tool activity with capped output, and provider-supplied reasoning summaries when available. Transcript citations open in a new tab.

## Staging and deployment

1. Install [requirements-archivist.txt](../deploy/gandi/requirements-archivist.txt) into the Python environment that runs the web app. It pins the official SDK and pulls its matching bundled CLI.
2. Create a private, operator-owned directory for Archivist storage. Use a Codex home signed in with the intended ChatGPT account, free of custom connectors or provider settings. Ranna shares the existing Cleanroom Codex home so both services use the same login and credential refresh state. The app requires the SDK to report ChatGPT authentication before starting each turn.
3. Add `STENOGRAPHER_ARCHIVIST_DIR` and `STENOGRAPHER_ARCHIVIST_CODEX_HOME` to the invite-only web service. Add both paths to its existing `ReadWritePaths` if protected by systemd. The equivalent CLI flags are `--archivist-dir` and `--archivist-codex-home`. Use `STENOGRAPHER_ARCHIVIST_MODEL` only if the subscription and chosen model support medium reasoning effort.
4. Rehearse with the actual service permissions and memory limit. Verify a transcript read and a workbench write. Confirm that the sandbox denies reads of neighboring workbenches and credential files and denies writes to the corpus. Check sign-in with both operator roles and a regular member. Open The Archivist, ask a cited question, reload, and ask a follow-up. Verify that the World version matches before and after. For rollback, remove the two environment settings and restart the web service.

The launch path uses ChatGPT sign-in, clears API-key environment variables for the SDK, and refuses non-ChatGPT account types. The Archivist shares the selected ChatGPT account's Codex limits. Actual plan usage can be verified against that account's rate-limit windows. Browser chat and Codex thread state are stored separately and both should be retained for resume.

## Editing the World Atlas

The DM can request a live Atlas edit in any Archivist conversation and attach a
reference image as usual. The same thread can edit the shared persistent Atlas
source and call `publish_atlas`. The request authorizes publishing immediately
after an automatic build and test run. A successful tool result gives the live
revision and URL. The chat can continue to adjust the same map on the next turn.

Atlas access is granted only to authenticated DM turns. The Codex sandbox can
write the Atlas source and its own workbench. The publisher's Unix socket is
denied inside the sandbox and the tool relay connects from the SDK host. The
publisher accepts one fixed operation without user-supplied command arguments or
paths. It snapshots regular files from `src/`, `public/`, and `index.html`,
uses the locked engine and tests, and builds without network or campaign access.
The entry document switches after its assets are installed. Previous versioned
URLs and Nginx cache rules are retained. Temporary build files are discarded.

On Ranna, follow [the Atlas publisher deployment notes](../deploy/gandi/README.md#dm-atlas-publisher).
Back up the server-side Atlas source alongside other persistent application
data. Coordinate manual Atlas releases with this checkout so it reflects the
latest authored map. Chat-driven publishing updates Ranna directly. The source
remains in the server checkout for subsequent edits.

## World Lite

New conversations start with `world-lite/index.md`. Search its canonical
names and aliases, open the individual Markdown profiles, and use the stable
entity IDs to find directed relationships in `relationships.tsv` and events
in `timeline.md`. Profiles include approved claims and the latest documented
transfer for items where that evidence exists. The canonical schema records
claims and transfers, so a recipient alone cannot establish current ownership.
Source session and transcript time order the timeline. Recaps and flashbacks
can describe events from an earlier point in the story.

An R-reference maps to a canonical record ID in `world-lite/evidence.jsonl`.
Each reference lists one or more arrays containing a source number, segment
ID, and a timestamp when the current transcript matches the cited run. Source
rows resolve each number to a session ID, run ID, and session number. Keep the
World version and canonical ID when saving research notes across generations.
R-references are local to a generation.

The shared corpus refreshes World Lite using the approved World version and
the source transcript versions. It publishes complete generations atomically
and reuses unchanged files. The five source certainty labels carry through
unchanged, and each active record remains traceable to its source. Canonical
`campaign.json` and `world-records.jsonl` remain available alongside raw
transcripts, session analyses, and maps. The exporter uses only the shared
approved snapshot and shared transcript exports. Existing conversations keep
their original research instructions, workbench, and Codex thread.

See the [World Lite benchmark](ARCHIVIST_WORLD_LITE_BENCHMARK.md) for file sizes,
coverage, and paired research results.

## DM Sanctum V1

Enable Sanctum with `STENOGRAPHER_ARCHIVIST_PLAYER_HOME` or
`--archivist-player-home`. It requires the existing HTTPS form sign-in and
invite-only membership. In this mode, the application accepts Admin and Player
(case-insensitive), stores them under the canonical usernames `admin` and
`player`, and displays the signed-in name. Grant both names the existing
`admin` campaign membership through `python -m stenographer.web.access
--mysql-config <runtime-config> grant <username> admin`. Both identities
receive the same campaign features. There is still one shared analysis queue
and one active Archivist turn at a time.

Create a private htpasswd file outside the checkout. Use `htpasswd -B -c
<new-file> admin` followed by `htpasswd -B <new-file> player` and enter each
password interactively. Restrict the file to the service owner and mode
`0600`. Install it atomically at the service's configured password path.
Sanctum uses a new browser session file under the media data directory to
retire pre-Sanctum cookies at cutover. Browser sessions use secure cookies
and persisted token hashes, expire after 12 hours, and can be revoked with
Sign out. The media data directory must remain private and writable by the
web service.

Configure a private, non-overlapping Codex home for each identity. Keep the
existing Admin home if it contains historical Archivist threads. Sign in to
the new Player home separately using the pinned Codex CLI and an authorized
ChatGPT subscription. On a headless host use
`CODEX_HOME=<player-home> <bundled-codex> login --device-auth`. Each home's
auth files, thread logs and SQLite state stay in that home. The validated
sandbox allows each turn's workbench and the published read-only corpus. It
denies both Codex homes and the other identity's Archivist storage. Playback
and campaign pages continue to share the same campaign and database.

Before cutover, inventory the existing conversation owner directories in
the Archivist data root and stop the web process before any reassignment.
The canonical Admin bucket is the SHA-256 hex digest of the lowercase string
`admin`. Existing conversations in that bucket keep the same IDs, messages,
workbenches and SDK thread links. If historical conversations are already
mapped there, no move is needed. For an approved reassignment from another
legacy bucket, back up the private owner directories, check for conflicting
IDs, and move the chat JSON together with its same-ID workbench into the
canonical Admin bucket while the app is stopped. Preserve the original Admin
Codex home that contains those SDK sessions. Keep backups outside the shared
corpus and the workbench directories. Player starts from the separate
`player` bucket.

**Export my conversations** downloads the requesting identity's visible
messages. It excludes Codex thread IDs, tool histories, reasoning summaries,
and workbench contents. The shared corpus is built from campaign records,
transcripts and session analysis artifacts. It does not ingest chat exports.
Previously published archives remain controlled by their own repository
permissions. Deleting a conversation removes the chat and workbench. The
account's private Codex state follows Codex's own retention behavior.

Before enabling the service, verify both Codex homes report ChatGPT login and
probe the sandbox with synthetic files in both identity directories. After
cutover, sign in as each identity, verify the same campaign version and
session access, verify the other identity's chat and stream URLs return 404,
and test an attributed answer and its continuation. Back up the previous
release pointer, credential file and service drop-in for rollback.

### Invited accounts and roles

Under Admin's **Manage access**, create a Player invitation. The link expires
in 24 hours and can be redeemed once. The recipient chooses a username and
enters the same password twice. There is no minimum length or complexity rule. The link token is passed in the browser
fragment and submitted to the existing rate-limited sign-in endpoint. A
private JSON store under the media data directory records hashed invite
tokens, salted password hashes, and invited account roles. Back up
`sanctum-accounts.json` and the existing credential file as private operator
data.

Archivist conversations, attachments, generated images and exports belong
to the signed-in account. Invited accounts store chats in a private
subdirectory of their role's storage. Existing conversations stored directly
in the Admin or Player directory remain with the corresponding built-in
account because those records carry no individual creator. Accounts with
the same role share the role's Codex login and use the same campaign corpus.
Each turn continues to use its conversation's existing workbench.

Set `STENOGRAPHER_ARCHIVIST_ADMIN_ALIAS` to an invited DM's username when
that account and the built-in Admin represent the same person. Both account
names then use the built-in Admin's Archivist history, including new chats.
The setting takes effect only while the invited account has the DM role.

An operator can promote an invited account to DM from the server.
Stop the web service before changing roles. As the service user, from the
application release directory, run
`python -m stenographer.web.sanctum --data-dir <media-data-dir> <username> dm`
(or use `player` to demote), then start the web service. The command revokes
that account's active website sessions. After a role change, the account
uses the chat history and Codex login configured for its new role. Chats
from its previous role stay in that role's storage. Approved World records
and transcripts remain shared. Individual invitees do not need Codex
accounts or sign-in steps.


The read-only corpus also includes `maps/atlas.json` and the original map
JPEGs named by the atlas. Map citations open the specific sheet in Campaign
Explorer. Atlas metadata records display rotation separately from the
original drawing, so the Archivist can read the printed compass.


### Conversation attachments

Use **Attach files** to add JPG, PNG, WebP, PDF, DOCX, UTF-8 text, Markdown,
CSV or JSON to a conversation. Files are limited to 10 MB each and 10 files
or 40 MB per conversation, with a 200 MB budget per Archivist workspace on
Ranna. Adding files before the first question saves a new conversation.

Uploads live in a private sibling `<conversation-id>.uploads/` directory.
They survive restarts and are available to follow-up turns. Codex receives
read-only access to that conversation's files and uses its separate workbench
for intermediate work. Download requests check conversation ownership. Files
stay outside the shared campaign corpus and conversation exports. Deleting
the conversation deletes its uploads.

Install `poppler-utils` on Ranna for PDF text and selected-page rendering.
These tools run in the existing Codex research sandbox. DOCX is read from its
document XML without unpacking the archive.


Images produced by Codex appear inline on their own reply and open at full
size when selected. When a turn finishes, the Archivist publishes new
image-generation files from that turn's Codex thread into a private
`<conversation-id>.images/` directory. The browser retrieves them through an
ownership-checked route. Unpublished workbench files and images from earlier
turns are excluded. Published images survive reloads and are removed from the
app when their conversation is deleted.
