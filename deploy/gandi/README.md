# Ranna deployment

## Live arrangement

The public hostname is `stenographer.ranna.ink`. Nginx terminates HTTPS and proxies to `stenographer.service` on `127.0.0.1:18766`. Ranna serves its other sites through a separate `sites_api` FastAPI and Gunicorn process. Both use the same Nginx installation.

On Ranna, `~/.local/share/stenographer/web-current` points to the active source release. Installed systemd drop-ins supply the runtime settings. The live web process uses a dedicated MySQL database, the app's invite-only HTTPS sign-in page, a separate Wintermute token, `production-mysql/audio-jobs/` for recordings, and an 8 GiB application storage cap. New WAV, W64, and MP3 uploads use the 48 kbps mono, 32 kHz playback and transcription copy. MySQL data and cleanroom investigation output are stored separately from that media directory.

## Deployment files

| File | Use |
| --- | --- |
| [`stenographer.service`](stenographer.service) | Web service template for the current MySQL and sign-in setup |
| [`nginx-https.conf`](nginx-https.conf) | HTTPS site, separate worker route, login limits, and HTTP redirect |
| [`nginx-http.conf`](nginx-http.conf) | HTTP-only certificate bootstrap |
| [`stenographer-investigation.service`](stenographer-investigation.service) | Optional cleanroom worker |
| [`mysql.md`](mysql.md) and [`invite-only.md`](invite-only.md) | Database changes, backups, and membership setup |

Render the web unit with absolute paths and the dedicated service user. `@ROOT@` holds `web-current`. `@PYTHON@` points to the MySQL-capable Python environment. `@DATA_DIR@` is the writable media and run directory. Supply private paths for the MySQL config, password file, and worker token. `@SESSION_TITLES@` points to the optional numbered-title lookup. `@INVESTIGATION_TOKEN@` is the optional separate cleanroom token. If either optional feature is absent, remove its option and argument together. Keep private settings and media outside the checkout and web root.

The installed unit and drop-ins are authoritative for a running host. Use `systemctl cat stenographer.service` privately to reconcile them before changing anything. Merge the desired settings into the installed configuration before replacing a template. Check the Nginx config before reloading. Bootstrap TLS with the HTTP template and Certbot's webroot at `/var/lib/stenographer-acme` when a certificate is needed.

## Cleanroom session investigations

**Ranna status as of December 12, 2026** · The web app can display published results. The investigation service is disabled and stopped, and its state directory has a `paused` file.

The worker calls only the app's loopback source API with a dedicated token. Render the investigation unit with a compatible release, Python runtime, standalone Codex package, service home, and token path. Authenticate Codex for the service account. The unit mounts the app and CLI read-only and gives the worker its own state directory. Verify a synthetic run before enabling production analysis.

The worker creates its activation cutoff on first start. It processes eligible saved transcriptions in order of import time and accepts explicit requests. It reads the text export first and provides canonical JSON for exact anchors. Memory is currently empty for each run. Output is published at `/var/lib/stenographer-investigation/<session-id>/<run-id>/result/output/` alongside the input snapshot, with status in the run directory. Completed results appear under **Session analysis**. The Upload page can show analysis states where available. Earlier campaign knowledge is a future, reviewed input.

The `paused` file holds new analyses while leaving transcription available. Stopping the service also stops its worker. Review the activation cutoff and pending work before removing the pause.
