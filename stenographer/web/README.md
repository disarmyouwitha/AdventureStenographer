# Stenographer web app

On Ranna, **Sessions** lists saved recordings and searches all transcripts. Search results open in a new tab, and timestamp links scroll to the matching line and cue the recording. Each session offers a TXT export with stable segment IDs and timestamps. Session titles can be set on upload or changed from the session page.

**Upload** contains the recording form link and job list. Browser uploads request transcription automatically after preparation. A recording that reaches a full transcription queue waits for a manual **Transcribe** action. Wintermute publishes the timestamped transcript when it finishes. **Session analysis** displays any published cleanroom outputs. See the [Gandi runbook](../../deploy/gandi/README.md) for the hosted configuration.

## Local preview

Install FFmpeg and the [MySQL Python dependency](../../deploy/gandi/requirements-mysql.txt). Create a dedicated [MySQL database](../../deploy/gandi/mysql.md#rehearse-a-migration) for the preview. From the repository root, run migrations, initialize the new library once, and start the web app on loopback.

```sh
python3 -m stenographer.persistence.migrate migrate "$migration_config"
python3 -m stenographer.persistence.migrate initialize "$runtime_config"
python3 -m stenographer.web --mysql-config "$runtime_config" --data-dir /path/to/scratch-media
```

Open [the local app](http://127.0.0.1:8765). To process audio on the same machine, add `--local-worker` and install the [transcription dependencies](../README.md). Use `--worker-python` to select the worker environment, or connect a [separate worker](../worker/README.md) with a token.
