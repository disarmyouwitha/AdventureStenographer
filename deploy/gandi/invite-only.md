# Invite-only campaign preview

The app can enforce campaign membership through a trusted HTTPS authentication proxy. The proxy authenticates a named user and overwrites `X-Stenographer-User` with that identity. The app listener stays on loopback. Apply repository migrations to the candidate database and keep the current public deployment separate until a cutover is approved.

Use the authenticated Nginx template or an equivalent configuration. For browser requests, set the upstream identity from `$remote_user` and clear the forwarded Authorization header. The application reserves the shared `public` identity for open previews. Keep the worker route on its separate bearer-token authentication.

Grant access separately from creating a password-file entry. The operator runs the following against the candidate data directory. Add `--mysql-config "$runtime_config"` before the subcommand for MySQL.

```sh
python3 -m stenographer.web.access --data-dir "$candidate_data" grant owner admin
python3 -m stenographer.web.access --data-dir "$candidate_data" grant gm dm
python3 -m stenographer.web.access --data-dir "$candidate_data" grant player member
python3 -m stenographer.web.access --data-dir "$candidate_data" list
```

Start the candidate with `--invite-only --public-origin https://your-hostname` and the existing hosted storage and worker arguments. An administrator can set up the World campaign. Administrators and DMs can manage transcription work and review World proposals. Members can read shared recordings and transcripts, edit dialogue and character attribution, and correct shared World records. Account names are case-sensitive. Revoking a member takes effect on the next request:

```sh
python3 -m stenographer.web.access --data-dir "$candidate_data" revoke player
```

Verify unauthenticated access, an unknown proxy identity, a member playing a byte range and editing dialogue, an operator managing the queue, and a worker claim under its token. The membership gate currently covers one shared campaign. With World enabled, administrators and DMs also have a **DM notes** workspace for private session notes and revision history. The app excludes notes from shared library and World responses and from both AI tasks. Treat SQL backups as private because they include notes. An account management UI remains future work.
