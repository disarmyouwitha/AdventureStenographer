# Wintermute worker

The web app retains audio, settings, queue state, and transcripts. The worker
downloads only the audio for a job it has claimed, runs the existing WhisperX
pipeline, and sends the original machine transcript back. Uploads remain in
**Ready to transcribe** until someone clicks **Transcribe**.

## Private test over SSH

Run the web process on Gandi with its separate Python environment. Use a
private token file containing 32–128 ASCII letters, digits, underscores, or
hyphens. The token grants worker API access to this single library.

```sh
~/.local/share/stenographer/venv/bin/python -m stenographer.web \
  --port 18765 --data-dir "$HOME/.local/share/stenographer/preview" \
  --worker-token-file "$HOME/.local/share/stenographer/worker.token"
```

From Wintermute or the Mac, forward the same port using your existing SSH
access:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 18765:127.0.0.1:18765 ubuntu@ranna.ink
```

Open [the preview](http://127.0.0.1:18765/), upload a recording, and click
**Transcribe** when you want it processed. From the repository root on
Wintermute, use the same token in a private local file:

```sh
.venv/bin/python -m stenographer.worker \
  --server http://127.0.0.1:18765 --token-file /path/to/private/worker.token
```

The worker handles one job and exits. Add `--watch` to keep picking up jobs.
The worker verifies the download checksum, renews its lease while it runs,
and submits a result tied to the original upload and requested settings.
Expired leases can be reclaimed. Repeat completion of the same lease returns
the existing result.

The test web server binds to loopback. Public traffic requires a separate
HTTPS deployment with invite-only sign-in and campaign permissions.

## Hosted workflow

Once the authenticated HTTPS site is live, upload a recording in your browser.
When you click **Transcribe**, the job waits for Wintermute if it is offline.
On Wintermute, run the worker against the HTTPS origin with its private token
file. A worker started with `--watch` picks up approved jobs as they arrive.

```sh
.venv/bin/python -m stenographer.worker \
  --server https://stenographer.example.org --token-file /path/to/private/worker.token
```

The worker uses HTTPS for downloads and transcript submission. Its token
cannot open the browser library.
