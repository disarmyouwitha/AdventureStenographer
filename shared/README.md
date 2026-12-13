# Transcript package commands

These are operator commands for portable transcript archives. The hosted
worker and cleanroom use their own HTTP endpoints and workspace contracts.
The package implementation lives in [`stenographer/contracts/`](../stenographer/contracts).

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
data without extracting files or writing application state. Use synthetic
fixtures in Git.

To bring an authorized transcript package into an existing library, use the
operator command below. For MySQL, add `--mysql-config "$runtime_config"`
before the subcommand.

```sh
python3 -m stenographer.web.import_transcript --data-dir "$library_dir" target
python3 -m stenographer.web.import_transcript --data-dir "$library_dir" preview session.adventure
python3 -m stenographer.web.import_transcript --data-dir "$library_dir" save session.adventure --title "Session title"
```

The target command provides the current campaign ID and a fresh session ID for
export. Preview reports whether the package is new, already present, or
in conflict. Repeated imports preserve the active transcript and saved title.
A competing run is reported for human reconciliation. Audio and World
proposals use separate workflows.
