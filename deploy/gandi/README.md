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

Install [the portrait dependency](requirements-character.txt) into the web
service's Python environment. Include `character-profiles/` under the data
directory in private backups. It holds one account-owned sheet and portrait
per file and uses the existing HTTPS login. The sheet owner edits it, and
DMs can read player sheets and portraits from DM Sanctum. Include
`dm-workshop/` in private backups for DM-only Archivist drafts, stats, and
illustrations. It is outside the shared research corpus and approved World.

## DM Atlas publisher

Use the same `ubuntu` service identity as the web app. Install Bubblewrap and
Node.js 22 or newer. Install the trusted Atlas engine's locked dependencies
with `npm ci --ignore-scripts`. Place the Node distribution at
`/opt/stenographer-atlas/node` and the engine's `scripts`, `tests`,
`node_modules`, package files and TypeScript config at
`/opt/stenographer-atlas/engine`. Keep both trees and
`/opt/stenographer-atlas/atlas-publisher.py` root-owned.

Seed `/var/lib/stenographer-atlas/source` from the Atlas revision currently
serving Ranna, including `src`, `public`, `index.html` and `README.md`.
Give `ubuntu` ownership of this directory and the adjacent `builds`
directory with mode `0700`. Give the same user write access to the Atlas
document directory and its `maps` and `vendor` directories. Preserve prior
immutable releases and the current Nginx configuration.

Install `stenographer-atlas.socket` and `stenographer-atlas@.service` in
`/etc/systemd/system`, reload systemd, and enable and start the socket. Add
`STENOGRAPHER_ARCHIVIST_ATLAS_SOURCE=/var/lib/stenographer-atlas/source` and
`STENOGRAPHER_ARCHIVIST_ATLAS_SOCKET=/run/stenographer-atlas.sock` to the web
service, then restart it. Verify an existing DM conversation can publish,
that a failed build leaves the current entry in place, and that a Player
turn cannot access the tool or source. Removing both web settings and
stopping the socket disables editing while the live map remains available.

## Cleanroom session investigations

The worker calls only the app's loopback investigation API with a dedicated token. Render the investigation unit with a compatible release, Python runtime, standalone Codex package, service home, and token path. Authenticate Codex for the service account. The unit mounts the app and CLI read-only and gives the worker its own state directory. When a systemd override clears `BindReadOnlyPaths=`, redeclare the writable `BindPaths=` entry for the Codex login after that reset. Verify a synthetic run before enabling production analysis.

The worker creates its activation cutoff on first start. It processes eligible saved transcriptions in session number order and accepts explicit requests. Codex reads the transcript and an immutable snapshot of approved campaign memory. New output is published at `/var/lib/stenographer-investigation/<session-id>/<run-id>/review-result/output/` alongside the input and memory snapshots. Older results remain under `result/`. After validation, the worker stages the change set in MySQL. Operators can review it before it is applied to **World** and used for the next session.

The `paused` file holds new analyses while leaving transcription available. Stopping the service also stops its worker. Review the activation cutoff and pending work before removing the pause.

Failed analyses retry every five minutes. Operators can choose **Retry now** from Queue or Session analysis. The worker applies the same session order and Review gate to retries.
