# MySQL on Ranna

The hosted library already uses a dedicated InnoDB schema over the local Unix socket. Ranna keeps audio and investigation artifacts on disk. The application account uses schema-scoped data access. Use a separate migration account for DDL.

The release verifies every applied migration checksum at startup. Preserve the original files for applied migrations and add a new numbered file when the schema changes.

## Rehearse a migration

Install [the MySQL dependency](requirements-mysql.txt) in the candidate runtime. Use a private mode 0600 settings file containing `unix_socket`, `database`, `user`, and `password`. Apply migrations to a disposable schema first.

```sh
python -m stenographer.persistence.migrate migrate "$migration_config"
```

For a brand-new app database, run `python -m stenographer.persistence.migrate initialize "$runtime_config"` once after applying the migrations. For integration tests, set `STENOGRAPHER_MYSQL_TEST_CONFIG` to the private settings file for an empty schema ending in `_rehearsal`. Apply migrations first. The suite initializes that test library and clears its test records between cases. Use synthetic data only.

## Production upgrade and rollback

1. Get approval for the production cutover. Verify a restore from a private MySQL backup and preserve matching media when the change affects it.
2. Wait for active uploads and worker leases to finish before stopping the service. Apply the candidate schema with the migration account. Start the matching application release with the runtime account.
3. Verify representative sessions, transcripts, ranged playback, and worker access. Confirm the active release and migration checksums before reopening traffic.
4. To roll back, use a schema compatible with the earlier release. Preserve any writes made after the cutover before restoring an earlier snapshot.

Use a verified MySQL dump and matching media snapshots for recovery.
