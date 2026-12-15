# The Archivist

Phase 1 adds private research chat for campaign admins and DMs. Each signed-in account owns its conversations. The app stores them as private JSON beside the Codex thread ID, and the official SDK resumes the thread for each follow-up. The browser streams updates over the existing authenticated web server. One turn runs at a time on Ranna.

Every turn uses medium reasoning effort. Investigations run until Codex finishes or the operator selects **Stop**. Stop requests an SDK interrupt and closes the SDK if the interrupt stalls. Browser disconnects leave the turn running. The chat reconnects to its latest snapshot and displays a retryable error if the provider fails.

## Research storage

- `corpus/current` points to the shared corpus under the Archivist data directory. Before a turn, the app checks the approved campaign version, session catalog, transcript hashes and available analysis artifacts. Refreshes reuse unchanged files and publish a complete replacement together. The SDK receives read-only access to the active corpus.
- Each conversation has a private `<conversation-id>.workbench` directory beside its chat JSON. Codex can write notes, scripts, and intermediate files there. They persist across turns and restarts as provisional research. Approved campaign knowledge comes from the shared corpus.
- The app records the approved campaign version on the assistant turn before starting Codex. The SDK permission profile grants write access to that conversation’s workbench and read access to the corpus and minimal runtime. Tool networking is disabled and tool reads of the Codex credential store are denied.

The chat streams answer text, tool activity with capped output, and provider-supplied reasoning summaries when available. Transcript citations open in a new tab.

## Staging and deployment

1. Install [requirements-archivist.txt](../deploy/gandi/requirements-archivist.txt) into the Python environment that runs the web app. It pins the official SDK and pulls its matching bundled CLI.
2. Create a private, operator-owned directory for Archivist storage. Use a Codex home signed in with the intended ChatGPT account, free of custom connectors or provider settings. Ranna shares the existing Cleanroom Codex home so both services use the same login and credential refresh state. The app requires the SDK to report ChatGPT authentication before starting each turn.
3. Add `STENOGRAPHER_ARCHIVIST_DIR` and `STENOGRAPHER_ARCHIVIST_CODEX_HOME` to the invite-only web service. Add both paths to its existing `ReadWritePaths` if protected by systemd. The equivalent CLI flags are `--archivist-dir` and `--archivist-codex-home`. Use `STENOGRAPHER_ARCHIVIST_MODEL` only if the subscription and chosen model support medium reasoning effort.
4. Rehearse with the actual service permissions and memory limit. Verify a transcript read and a workbench write. Confirm that the sandbox denies reads of neighboring workbenches and credential files and denies writes to the corpus. Check sign-in with both operator roles and a regular member. Open The Archivist, ask a cited question, reload, and ask a follow-up. Verify that the World version matches before and after. For rollback, remove the two environment settings and restart the web service.

The launch path uses ChatGPT sign-in, clears API-key environment variables for the SDK, and refuses non-ChatGPT account types. The Archivist shares the selected ChatGPT account's Codex limits. Actual plan usage can be verified against that account's rate-limit windows. Browser chat and Codex thread state are stored separately and both should be retained for resume.
