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
recording and artifact storage and retains the original audio for playback.
Wintermute runs the separate worker and connects outbound over HTTPS.

Set `--wav-mp3-kbps 80` on the web service to prepare new mono or stereo WAV uploads as MP3 before they enter the transcription queue. This uses the host's `ffmpeg` and `ffprobe`. The uploader keeps the master. The server validates duration and channel count before publishing the MP3 and removing its temporary WAV.
