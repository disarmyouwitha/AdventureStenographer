# Invite-only campaign preview

The app can enforce campaign membership through its HTTPS sign-in page or through a trusted authentication proxy. The app listener stays on loopback.

The Nginx template uses the sign-in page. Install Apache's `htpasswd` utility and add `--password-file /etc/stenographer/login.htpasswd` on the web service. Keep the password file readable by the web service account and inaccessible to other users. An existing Nginx htpasswd file can be copied to that location with its hashes intact. Update that file when managing credentials. The proxy clears browser identity and Authorization headers and rate-limits login requests. The app checks membership for each browser request. Sessions expire after 12 hours or on a web service restart.

Deployments using external authentication can omit `--password-file` and have their trusted proxy set the upstream `X-Stenographer-User` from the authenticated name. The application reserves the shared `public` identity for open previews. Keep the worker route on its separate bearer-token authentication.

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
