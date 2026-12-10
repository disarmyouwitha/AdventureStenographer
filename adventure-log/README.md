# Stenographer web app

Run the local browser app on Wintermute from the repository root:

```sh
python3 adventure-log/server.py
```

Open [Stenographer](http://127.0.0.1:8765). Under **Upload audio**, drop a
recording, choose a processing profile, and enter the number of audible
speakers or leave the count blank for Auto. Click **Upload to queue** and
wait for the upload to finish. Recordings wait in **Transcription queue**
until you click **Transcribe**. After that, you can close the page and return
to check progress or open the completed session. Use `--no-worker` to run the local web server
without starting a transcription worker. The remote worker connection for
a separately hosted server is a later deployment step.
The server processes one job at a time. Waiting jobs survive a server restart.
If the server stops during transcription, retry that job from the queue.

**Characters** lets you add and rename characters. In a transcript,
**Assign speakers** sets session-wide character defaults for detected
speakers. The dropdown on a line overrides the default for that line.
The original dialogue and detected speaker labels remain available.

Uploaded originals are available in **Session recording**. Click a line's
timestamp to play from that point and turn on **Play only the selected line**
for a short replay. For older sessions, **Attach recording** accepts the
exact original audio. **Edit dialogue** shows revision history, and you can
save any previous version as a new revision. Search matches corrected text.

**Move to Trash** removes a session from the active library and frees the
recording for a replacement run. **Trash** restores it with its assignments.
If a queued rerun conflicts with an active session, move the active session
to Trash and use **Save this transcript** in the queue.

The app stores its SQLite library and browser-uploaded audio and artifacts
under `$XDG_DATA_HOME/adventure-log` (default `~/.local/share/adventure-log`).
Use `--data-dir` for an isolated test library. The worker defaults to `.venv/bin/python`
with the [Stenographer dependencies](../stenographer/README.md). Use
`--worker-python` to select a different installation.

The server listens on loopback. Hosted use requires invite-only accounts
and server-enforced campaign roles. DM-private notes and AI proposals
are separate from this local transcription and assignment workflow.
