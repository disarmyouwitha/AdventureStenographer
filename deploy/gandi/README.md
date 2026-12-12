# Gandi deployment

The systemd template starts the web process on loopback port 18766. Render
`@HOST@`, `@USER@`, and `@ROOT@` for the deployment. The runtime directory
contains the isolated Python venv, a `web-current` link to the source release,
and a private `production` data directory with `worker.token`. Keep recording
and database files outside the web root and Git.

Add a DNS record for the chosen subdomain pointing to the server. Install the
HTTP site for the ACME challenge, obtain a separate certificate using Certbot
webroot `/var/lib/stenographer-acme`, and then use the HTTPS site. Check the
Nginx configuration before reloading. Browser users are provisioned in
`/etc/nginx/stenographer.htpasswd`. The app receives the authenticated
username from the reverse proxy. The worker route separately verifies
its API token.

The first hosted deployment uses one SQLite library. The service limits
recording and artifact storage and retains a recording for playback.
Wintermute runs the separate worker and connects outbound over HTTPS.

Set `--audio-mp3-kbps 48` on the web service to prepare new WAV and MP3 uploads as 48 kbps mono MP3s at 32 kHz before transcription. Wintermute transcribes this copy and Ranna reuses it for playback. This uses the host's `ffmpeg` and `ffprobe`. The uploader keeps the master. The server validates duration and channel count before publishing the MP3 and removing the temporary upload.

## Clean-room session investigations

Set `--investigation-token-file` to a private token distinct from the
transcription worker token. Render `stenographer-investigation.service` with
the deployed release, Python runtime, service account, home, standalone Codex
package root containing `bin/` and `codex-resources/`, and the same token path.
Its authenticated endpoint is available only on the loopback listener.
The unit hides the web database configuration and recording directory. Install
and authenticate Codex for the service account before enabling the worker.
Retire the old `stenographer-ai.service` and remove its web CLI flags when using
this worker.

The first start records an activation time. Saved transcriptions arriving
after activation are picked up automatically in completion order. For each
run the worker reconstructs `input/transcript.txt` and provides the canonical
`input/transcript.json`, session metadata and an empty memory snapshot. Both
transcript inputs omit diarization labels while retaining source anchors.
Codex writes to a private working directory. The worker checks source order,
IDs, timestamps and output format before publishing `result/input/` and
`result/output/` under `/var/lib/stenographer-investigation/<session-id>/<run-id>/`.
Adjacent `status.json` records success or failure. Failed attempts get one
delayed retry. The Queue displays these states alongside transcription.
Saved outputs are available from Session analysis. Outputs are standalone
proposals. Reviewed memory carry-forward is a separate step.

Create a private `paused` file in the investigation state directory to hold
new analysis jobs. An investigation already in progress can finish unless the
investigation service is stopped. Transcription continues independently.
