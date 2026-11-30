# Backup & restore

LAMMA keeps **three independent copies**. GitHub is one of them, but never the only one.

| Copy | What | How often |
| --- | --- | --- |
| GitHub (`tvabaaly-arch/lamma-platform`) | Source code and history | Every push |
| Portable export / external drive | Source ZIP, git bundle (full history), database dump, migrations, docs, checksums | After every phase, and before any release |
| Production database backups (from launch) | Managed PostgreSQL point-in-time recovery, plus a daily `pg_dump` to object storage in a second location | Continuous / daily |

## Make a backup

```bash
# from the project root; needs pg_dump (PostgreSQL client 16+)
DATABASE_URL=postgres://USER:PASS@HOST:5432/DB scripts/backup.sh /Volumes/LAMMA-DRIVE/LAMMA/backups
```

Creates `lamma-backup-<UTC time>/`:

| File | Contents |
| --- | --- |
| `database.dump` | `pg_dump` custom format (schema + data) |
| `lamma-platform.bundle` | Every branch and its full history (`git clone lamma-platform.bundle`) |
| `uploads.tar.gz` | Merchant-uploaded images (when an upload folder exists) |
| `MANIFEST.txt` | Time, git commit, `pg_dump` version |
| `SHA256SUMS` | Checksums for every file |

The script never deletes or overwrites: each run creates a new folder.

## Restore

```bash
createdb lamma_restored                                     # must be EMPTY
scripts/restore-db.sh /path/to/lamma-backup-<time> postgres://USER:PASS@HOST:5432/lamma_restored
git clone /path/to/lamma-backup-<time>/lamma-platform.bundle lamma-platform
tar -xzf /path/to/lamma-backup-<time>/uploads.tar.gz -C lamma-platform/server
```

`restore-db.sh` verifies the checksums first and refuses to restore into a database that already has tables.

## Restore drill (required monthly after launch, and before every release)

1. Restore the latest backup into a scratch database.
2. Compare row counts for `products`, `orders`, `users`, `order_events` and the `order_number_seq` value.
3. Start the API against the restored database (`DATABASE_URL=… npm start`) and call `/health` and `/api/v1/products`.
4. Record the result below.

| Date (UTC) | Backup | Result |
| --- | --- | --- |
| 2026-11-30 | dev database, commit 798fb69 | ✅ counts identical (123 products, 19 orders, 24 users, 199 events, seq 248019). Non-empty target correctly refused. Bundle cloned |

## Secrets

Backups and exports never contain `.env` files or real keys. Keep production secrets in the hosting platform's secret store and in a password manager, never on the backup drive in plain text.
