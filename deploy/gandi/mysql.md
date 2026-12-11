# MySQL migration and rollback on Ranna

The live web service uses MySQL as of December 10, 2026. Ranna runs application release `beb0ce2` with the `90-mysql.conf` systemd drop-in. The owner approved initializing a fresh database. Existing SQLite rows were skipped, and the verified SQLite and audio archive was retained in `mysql/sqlite-before-cutover.OGg5di` under the Stenographer runtime directory. The current media directory is `production-mysql/audio-jobs`.

The production schema `adventurestenographer` and localhost-only application credentials were provisioned separately on Ranna. The runtime account has schema-scoped SELECT, INSERT, UPDATE and DELETE. The service still uses its existing worker token, loopback listener and filesystem-backed audio storage. The MySQL server is 8.0.42, with InnoDB and a Unix socket. Migrations use a binary utf8mb4 collation to preserve case and diacritics on identifiers.

## Rehearse

Use private 0600 JSON files containing `unix_socket`, `database`, `user` and `password`. Install `requirements-mysql.txt` into the candidate release's Python environment. Keep DDL credentials separate from runtime credentials. Apply migrations with a schema-scoped account that has CREATE and REFERENCES in addition to the runtime grants. The schema migration runner uses a named lock, records checksums and resumes incomplete idempotent DDL files.

```sh
python -m stenographer.persistence.migrate migrate "$migration_config"
STENOGRAPHER_MYSQL_TEST_CONFIG="$rehearsal_config" \
STENOGRAPHER_MYSQL_RESTORE_CONFIG="$restore_config" \
python -m unittest stenographer.web.test_access stenographer.ai.test_ai \
    stenographer.web.test_library stenographer.world.test_world \
    stenographer.test_post shared.test_session_package stenographer.persistence.test_migrate
```

The tests require dedicated empty schemas ending in `rehearsal` and `restore`. During the test run they populate and clear only those schemas. Apply the candidate release’s full migration set to both test schemas first. A rehearsal can also be run with `--mysql-config` and a separate loopback port, data directory and worker token. The worker continues using its HTTP API.

## Upgrade the existing MySQL deployment

The live release uses migrations 001 and 002. The candidate adds 003 for AI jobs, 004 for membership, and 005 for private DM notes. The live release checks for its own exact migration set at startup. Coordinate DDL and the service switch in an approved maintenance window.

1. Rehearse with synthetic sessions, an active synthetic transcription lease, and the candidate release on a private listener. Verify the original rows and a pre-upgrade backup against the existing release. The rehearsal on Ranna verified both against MySQL 8.0.42. A separate loopback HTTPS Nginx test verified the authenticated proxy headers, member audio ranges, private notes, and independent worker authentication.
2. Pause writes and worker claims in production before taking the logical database and matching media backups. Verify and retain the pair. Apply the candidate migrations with the schema administration account, then start the candidate with the existing service runtime account and flags. Check representative sessions, the worker token, and the exact access configuration before reopening traffic. The current hosted flag set leaves the new workspaces disabled. An invite-only rollout also uses the [authenticated proxy and membership setup](invite-only.md).
3. To roll back before admitting writes, restore the pre-upgrade database and media state and start the prior release. After admitting writes, preserve the updated database and media first. Use the candidate rollback export procedure below to preserve new records or reconcile them explicitly before using a prior snapshot.

## Cutover when preserving SQLite rows

1. Agree on a maintenance window. Keep the old release, unit and Nginx site configuration. Pause workers and ensure there are no active uploads or leases. Pending, failed, and completed jobs are preserved.
2. Stop the web service and block incoming traffic while validating the candidate. Check free disk space for the media copy and permissions on the backup destination. Use a new private backup directory, on a separate filesystem or backed up to a protected location. Capture checksums and verify the SQLite snapshot and media archive as a pair while mutations are paused.

   ```sh
   umask 077
   python -m stenographer.persistence.migrate backup-sqlite \
       "$data_dir/library.sqlite3" "$backup/library.sqlite3"
   tar -C "$data_dir" -cpf "$backup/audio-jobs.tar" audio-jobs
   tar -C "$data_dir" -df "$backup/audio-jobs.tar"
   (cd "$backup" && sha256sum library.sqlite3 audio-jobs.tar > SHA256SUMS)
   ```

3. Apply the migrations to the dedicated production schema using the separate schema administration account. Use the runtime account to import the snapshot. The tool requires an empty destination and compares every transported column and row before commit. The audio archive stays outside MySQL. Keep the live media path in place.

   ```sh
   python -m stenographer.persistence.migrate migrate "$migration_config"
   python -m stenographer.persistence.migrate import-sqlite \
       "$runtime_config" "$backup/library.sqlite3"
   ```

4. Restore the archive into a temporary location and verify playable recordings and retained run artifacts there. Start the candidate on a private listener with the existing media path and `--mysql-config "$runtime_config"`. Verify representative sessions, assignments and edits, ranged audio, and queue states. Confirm the same campaign ID loads. Use a separate synthetic fixture for mutating tests. After verification, update the production systemd command to use the candidate release with the MySQL argument, restart it, check Nginx and reopen traffic. Flip only this application's service. Retain the backup separately and keep the worker token and TLS settings.
5. Capture regular MySQL logical backups with the media backed up under the same quiescence policy. Restore into a dedicated empty schema and verify it before use. A DBA can use `mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-triggers --skip-add-drop-table --skip-add-locks --skip-disable-keys` from the Unix socket; give backup secrets through a private client option file or socket authentication. Keep dumps and media archives private.

## Rollback

Before MySQL accepts any app writes, stop the candidate, remove the MySQL argument or restore the old service command and restart on the original SQLite file and media path. Verify the original library and queue before reopening traffic. Restore the paired verified SQLite and media backups if the original files are unavailable.

After any MySQL writes, stop the service and worker clients and preserve the current MySQL and media snapshots. Export to a new filename with `python -m stenographer.persistence.migrate export-sqlite "$runtime_config" "$rollback/library.sqlite3"`. This verifies the same rows and keys on export. Pair the export with the current media path or a verified copy. Run the candidate code in SQLite mode on a private port to verify it, then promote the rollback file and restart the service without the MySQL argument. Keep the original SQLite backup for recovery. Use a version that understands the World tables if World writes have occurred. Never simply point the service back to a pre-cutover snapshot after it has accepted new writes.

The initial app keeps one writer transaction at a time using an InnoDB row lock at the same point SQLite takes its write lock. This preserves lease and compare-and-revise semantics without changing the worker protocol. Measure real recording sizes, throughput and query plans before broad rollout. The production cutover used a private listener to verify an empty library, queue, and worker authentication before switching the live service.
