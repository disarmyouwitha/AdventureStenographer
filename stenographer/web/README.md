# Stenographer web app

On Ranna, **Sessions** lists saved recordings and searches all transcripts. Search results open in a new tab, and timestamp links scroll to the matching line and cue the recording. Each session offers a TXT export with stable segment IDs and timestamps. Session titles can be set on upload or changed from the session page.

**Upload** contains the recording form link and job list. Browser uploads request transcription automatically after preparation. A recording that reaches a full transcription queue waits for a manual **Transcribe** action. Wintermute publishes the timestamped transcript when it finishes. **Session analysis** displays any published cleanroom outputs. See the [Gandi runbook](../../deploy/gandi/README.md) for the hosted configuration.

## Local preview

Install FFmpeg so the app can validate uploads. From the repository root, start a local web app with an isolated SQLite library.

```sh
python3 -m stenographer.web --data-dir /path/to/scratch-library
```

Open [the local app](http://127.0.0.1:8765). To process audio on the same machine, add `--local-worker` and install the [transcription dependencies](../README.md). Use `--worker-python` to select a different worker environment, or connect a [separate worker](../worker/README.md) with a token. Omitting `--data-dir` opens the existing local library under `$XDG_DATA_HOME/adventure-log` or `~/.local/share/adventure-log`.
