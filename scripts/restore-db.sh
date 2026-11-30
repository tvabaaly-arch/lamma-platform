#!/usr/bin/env bash
# Restore a LAMMA database dump into an EMPTY target database (never into a database that has tables).
# Usage: scripts/restore-db.sh <backup-folder> <target-database-url>
set -euo pipefail
DIR="${1:?backup folder}"; TARGET="${2:?target database url}"
(cd "$DIR" && (sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)) >/dev/null
echo "✓ checksums verified"
TABLES=$(psql "$TARGET" -Atc "select count(*) from information_schema.tables where table_schema='public'")
if [ "$TABLES" != "0" ]; then echo "target database is not empty ($TABLES tables) — refusing to restore" >&2; exit 1; fi
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TARGET" "$DIR/database.dump"
echo "✓ restored into $(echo "$TARGET" | sed -E 's#://[^@]+@#://***@#')"
