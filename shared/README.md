# Shared contracts

Version 1 of the transcript-only `.adventure` package contains
`manifest.json` and `transcript.json`. The manifest identifies the destination
campaign and session, run, producer model and source checksum, and includes a
SHA-256 checksum of the transcript entry. Transcript times are integer
milliseconds. Missing word times and speaker labels are represented by
`null`. Segment IDs are deterministic for a session, source digest, segment
position, and time range.

From the repository root, use existing campaign and session UUIDs:

```sh
python3 -m shared export /path/to/run session.adventure --campaign-id "$CAMPAIGN_ID" --session-id "$SESSION_ID"
python3 -m shared preview session.adventure --campaign-id "$CAMPAIGN_ID" --session-id "$SESSION_ID"
```

Preview checks scope, version, size, archive entries, checksum, and transcript
data without extracting files or writing application state. Only transcript
packages are supported so far. Media, proposals, authorization, duplicate
import tracking and revision staging belong to later work. Use synthetic
fixtures in Git.
