# The Archivist

Phase 1 adds private research chat for campaign admins and DMs. Each signed-in account owns its conversations. The app stores them as private JSON beside the Codex thread ID, and the official SDK resumes the thread for each follow-up. The browser streams updates over the existing authenticated web server. One turn runs at a time on Ranna. Agentic is the default.

Every turn exports the latest approved World, a searchable World index, and the session catalog into a temporary directory. Agentic mode includes all current transcript exports plus available recaps and structured analysis. The Codex permission profile gives research tools read access to that directory and the minimal tool runtime. It disables tool networking and denies reads of the Codex credential store. The web app removes the temporary directory after the turn. The Archivist has no campaign write route.

| Mode | Research files | Reasoning effort | SDK deadline |
| --- | --- | --- | --- |
| Instant | World and session metadata | Low | 45 seconds |
| Agentic | World, all transcripts, recaps and change proposals | Medium | 5 minutes |

Agent activity includes streamed response text, command activity with capped output, and provider-supplied reasoning summaries when available. Transcript citations open in a new tab.

## Staging and deployment

1. Install [requirements-archivist.txt](../deploy/gandi/requirements-archivist.txt) into the Python environment that runs the web app. It pins the official SDK and pulls its matching bundled CLI.
2. Create a private, operator-owned directory for Archivist storage. Use a Codex home signed in with the intended ChatGPT account, free of custom connectors or provider settings. Ranna shares the existing Cleanroom Codex home so both services use the same login and credential refresh state. The app requires the SDK to report ChatGPT authentication before starting each turn.
3. Add `STENOGRAPHER_ARCHIVIST_DIR` and `STENOGRAPHER_ARCHIVIST_CODEX_HOME` to the invite-only web service. Add both paths to its existing `ReadWritePaths` if protected by systemd. The equivalent CLI flags are `--archivist-dir` and `--archivist-codex-home`. Use `STENOGRAPHER_ARCHIVIST_MODEL` only if the subscription and chosen model support the configured reasoning levels.
4. Rehearse with the actual service permissions and memory limit. Confirm that the tool can read the exported transcript, cannot read a neighboring sentinel or credential file, and cannot write into the corpus. Check sign-in with both operator roles and a regular member. Open The Archivist, ask a cited question, reload, and ask a follow-up. Verify that the World version matches before and after. For rollback, remove the two environment settings and restart the web service.

The launch path uses ChatGPT sign-in, clears API-key environment variables for the SDK, and refuses non-ChatGPT account types. The Archivist shares the selected ChatGPT account's Codex limits. Actual plan usage can be verified against that account's rate-limit windows. Browser chat and Codex thread state are stored separately and both should be retained for resume.
