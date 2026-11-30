#!/usr/bin/env bash
# Restore a LAMMA database dump into an EMPTY target database (never into a database that has tables).
# Usage: scripts/restore-db.sh <backup-folder> <target-database-url> [dump-file]
#   dump-file defaults to database.dump (backups) or database-demo.dump (portable export)
set -euo pipefail
DIR="${1:?backup folder}"; TARGET="${2:?target database url}"
DUMP="${3:-}"
if [ -z "$DUMP" ]; then if [ -f "$DIR/database.dump" ]; then DUMP=database.dump; else DUMP=database-demo.dump; fi; fi
(cd "$DIR" && (sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)) >/dev/null
echo "✓ checksums verified"
TABLES=$(psql "$TARGET" -Atc "select count(*) from information_schema.tables where table_schema='public'")
if [ "$TABLES" != "0" ]; then echo "target database is not empty ($TABLES tables) — refusing to restore" >&2; exit 1; fi
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TARGET" "$DIR/$DUMP"
echo "✓ restored into $(echo "$TARGET" | sed -E 's#://[^@]+@#://***@#')"
