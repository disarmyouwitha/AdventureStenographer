# Browser sign-in and membership

Ranna uses the app's HTTPS sign-in page and a private htpasswd-format file. The web unit sets `--invite-only`, `--public-origin`, and `--password-file`. Keep the password file readable by the service account. Nginx rate-limits login requests and clears browser-supplied identity and Authorization headers. The app checks membership on each authenticated browser request. Browser sessions expire after 12 hours or on a web service restart.

Transcription workers use a separate bearer token on the worker route. The cleanroom source API uses its own token and requires the loopback Host. Keep those credentials and private database settings out of Git.

Create a password-file entry separately from granting a campaign role. From the application release directory, use the configured runtime Python and data paths.

```sh
python -m stenographer.web.access --data-dir "$data_dir" --mysql-config "$runtime_config" grant player member
python -m stenographer.web.access --data-dir "$data_dir" --mysql-config "$runtime_config" list
python -m stenographer.web.access --data-dir "$data_dir" --mysql-config "$runtime_config" revoke player
```

Roles are `admin`, `dm`, and `member`. Administrators and DMs operate uploads and transcription jobs. Members can browse shared sessions and play recordings. After changing auth or proxy settings, check an unauthenticated visit, a member's ranged playback, an operator's Upload page, and a Wintermute request under its own token.
