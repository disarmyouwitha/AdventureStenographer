# Wintermute transcription worker

Ranna owns uploads, queue state, and saved transcripts. A browser upload requests transcription when preparation finishes and capacity is available. A ready recording can also be queued manually from **Upload**. Wintermute claims queued jobs, verifies the downloaded recording, runs WhisperX locally, and returns aligned transcript segments and run metadata.

Run the worker from the repository root using the [WhisperX environment](../README.md).

```sh
.venv/bin/python -m stenographer.worker \
  --server https://stenographer.ranna.ink \
  --token-file /path/to/private/worker.token \
  --watch
```

Without `--watch`, the client handles one job or exits when no job is available. The worker renews its lease while it runs. Expired claims can be reclaimed, and repeated completion of the same lease is idempotent. The hosted job settings disable diarization. Standalone transcription can still use the engine's speaker options.

For a private preview, use a separate loopback app, data directory, and worker token, with an SSH tunnel when the client and preview are on different hosts. A Wintermute token authorizes the worker API. Browser access uses campaign sign-in separately.

The cleanroom Codex investigation runs in a separate process on Ranna. See [the hosted runbook](../../deploy/gandi/README.md).
