#!/usr/bin/env bash
# LAMMA backup: database dump + full git history + uploaded media, with SHA-256 checksums.
# Usage: scripts/backup.sh [destination-dir]          (default: ./backups)
#   DATABASE_URL   database to dump (default: local dev database)
#   UPLOAD_DIR     merchant uploads folder (default: server/uploads)
# Never deletes or overwrites: each run writes a new timestamped folder.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST_ROOT="${1:-$ROOT/backups}"
DB_URL="${DATABASE_URL:-postgres://lamma:lamma@localhost:5432/lamma_dev}"
UPLOADS="${UPLOAD_DIR:-$ROOT/server/uploads}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$DEST_ROOT/lamma-backup-$STAMP"
if [ -e "$OUT" ]; then echo "refusing to overwrite $OUT" >&2; exit 1; fi
mkdir -p "$OUT"

echo "→ database ($(echo "$DB_URL" | sed -E 's#://[^@]+@#://***@#'))"
pg_dump --format=custom --no-owner --no-privileges --file="$OUT/database.dump" "$DB_URL"

echo "→ git history (all branches)"
git -C "$ROOT" bundle create "$OUT/lamma-platform.bundle" --all >/dev/null 2>&1

if [ -d "$UPLOADS" ]; then
  echo "→ uploads"
  tar -czf "$OUT/uploads.tar.gz" -C "$(dirname "$UPLOADS")" "$(basename "$UPLOADS")"
fi

{
  echo "created_utc=$STAMP"
  echo "git_head=$(git -C "$ROOT" rev-parse HEAD)"
  echo "git_branch=$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
  echo "pg_dump=$(pg_dump --version)"
} > "$OUT/MANIFEST.txt"

(cd "$OUT" && sha256sum ./* > SHA256SUMS 2>/dev/null || shasum -a 256 ./* > SHA256SUMS)
echo "✓ backup written to $OUT"
ls -la "$OUT"
