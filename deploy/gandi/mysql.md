# MySQL on Ranna

The hosted library already uses a dedicated InnoDB schema over the local Unix socket. Ranna keeps audio and investigation artifacts on disk. The application account uses schema-scoped data access. Use a separate migration account for DDL.

The release verifies every applied migration checksum at startup. Preserve the original files for applied migrations and add a new numbered file when the schema changes.

## Rehearse a migration

Install [the MySQL dependency](requirements-mysql.txt) in the candidate runtime. Use a private mode 0600 settings file containing `unix_socket`, `database`, `user`, and `password`. Apply migrations to a disposable schema first.

```sh
python -m stenographer.persistence.migrate migrate "$migration_config"
```

The optional MySQL test configurations are `STENOGRAPHER_MYSQL_TEST_CONFIG` for a schema ending in `rehearsal` and `STENOGRAPHER_MYSQL_RESTORE_CONFIG` for an empty schema ending in `restore`. Apply the candidate migration set to those schemas before running their tests. Use synthetic data only.

## Production upgrade and rollback

1. Get approval for the production cutover. Verify a restore from a private MySQL backup and preserve matching media when the change affects it.
2. Wait for active uploads and worker leases to finish before stopping the service. Apply the candidate schema with the migration account. Start the matching application release with the runtime account.
3. Verify representative sessions, transcripts, ranged playback, and worker access. Confirm the active release and migration checksums before reopening traffic.
4. To roll back, use a schema compatible with the earlier release. Preserve any writes made after the cutover before restoring an earlier snapshot.

`backup-sqlite`, `import-sqlite`, and `export-sqlite` in the migration module are operator tools for previews and recovery. The current deployment uses MySQL for live writes.
