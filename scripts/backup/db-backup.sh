#!/usr/bin/env bash
# Daily database backup: dumps the Supabase database with the Supabase CLI
# (roles, schema, data), checks the dump is complete, and packs it into one
# password-protected 7z archive (AES-256, file names hidden too).
#
# Runs in GitHub Actions (.github/workflows/db-backup.yml) or on a
# single-user Linux server with Docker, the Supabase CLI and 7z installed.
#
# Required environment:
#   SUPABASE_DB_URL      Postgres connection string (Supabase "Session pooler" URL).
#                        sslmode=require and connect_timeout=30 are added if missing.
#   BACKUP_ZIP_PASSWORD  archive password, at least 24 characters (generate it)
# Optional:
#   BACKUP_DIR           output folder (default: ./backup-out)
#
# Only the archive path is printed on stdout (last line); all progress goes to
# stderr. Inside GitHub Actions it is also written to $GITHUB_OUTPUT as `archive`.

set -Eeuo pipefail

die() { echo "backup: $*" >&2; exit 1; }

[[ -n "${SUPABASE_DB_URL:-}" ]] || die "SUPABASE_DB_URL is not set"
[[ -n "${BACKUP_ZIP_PASSWORD:-}" ]] || die "BACKUP_ZIP_PASSWORD is not set"
(( ${#BACKUP_ZIP_PASSWORD} >= 24 )) || die "BACKUP_ZIP_PASSWORD must be at least 24 characters"
command -v supabase >/dev/null || die "supabase CLI not found"
command -v 7z >/dev/null || die "7z not found (install p7zip-full)"

db_url="$SUPABASE_DB_URL"

# Never let a log line show the database password on its own.
if [[ -n "${GITHUB_ACTIONS:-}" && "$db_url" =~ ://[^:/@]+:([^@]+)@ ]]; then
  echo "::add-mask::${BASH_REMATCH[1]}"
fi

# Encrypt the connection: without sslmode libpq uses "prefer", which can be
# silently downgraded to plaintext.
if [[ "$db_url" =~ [?\&]sslmode=([A-Za-z-]+) ]]; then
  found="${BASH_REMATCH[1]}"
  case "${found,,}" in
    require|verify-ca|verify-full)
      # libpq only accepts lower case: normalise "Require" to "require".
      db_url="${db_url/sslmode=$found/sslmode=${found,,}}" ;;
    *) die "SUPABASE_DB_URL must use sslmode=require (found sslmode=$found)" ;;
  esac
else
  [[ "$db_url" == *\?* ]] && db_url+="&sslmode=require" || db_url+="?sslmode=require"
fi
[[ "$db_url" =~ [?\&]connect_timeout= ]] || db_url+="&connect_timeout=30"

out_dir="${BACKUP_DIR:-./backup-out}"
stamp="$(TZ=Asia/Tehran date +%Y-%m-%d_%H%M)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out_dir"

echo "backup: dumping roles" >&2
supabase db dump --db-url "$db_url" -f "$work/roles.sql" --role-only >&2

echo "backup: dumping schema" >&2
supabase db dump --db-url "$db_url" -f "$work/schema.sql" >&2

echo "backup: dumping data" >&2
supabase db dump --db-url "$db_url" -f "$work/data.sql" \
  --use-copy --data-only \
  -x "storage.buckets_vectors" -x "storage.vector_indexes" >&2

# A dump that "succeeds" but is empty is worse than a failure: check it.
grep -q '^CREATE TABLE IF NOT EXISTS "public"\."workspaces"' "$work/schema.sql" \
  || die "schema.sql is missing the public.workspaces table"
grep -q '^COPY "public"\."workspaces" ' "$work/data.sql" \
  || die "data.sql is missing the public.workspaces data"

cat > "$work/RESTORE.txt" <<'EOF'
Restore (developer task; needs psql 15+; the target must be an EMPTY Supabase database):

psql --single-transaction --variable ON_ERROR_STOP=1 \
  --file roles.sql \
  --file schema.sql \
  --command 'SET session_replication_role = replica' \
  --file data.sql \
  --dbname "<CONNECTION_STRING>"

Full guide, including recovering from a lost database: docs/backup.md in the project repository.
EOF

( cd "$work" && sha256sum roles.sql schema.sql data.sql > SHA256SUMS )

archive="$out_dir/db-backup_${stamp}.7z"
rm -f "$archive"
# -mhe=on encrypts file names as well; -bso0/-bsp0 keep the log quiet.
# The password is a process argument: fine on a throwaway CI runner or a
# single-user server, not on a shared machine.
if ! 7z a -t7z -mx=9 -mhe=on -bso0 -bsp0 -p"$BACKUP_ZIP_PASSWORD" "$archive" \
  "$work/roles.sql" "$work/schema.sql" "$work/data.sql" "$work/RESTORE.txt" "$work/SHA256SUMS" >&2; then
  rm -f "$archive"; die "creating the archive failed"
fi

# Prove the archive opens with the password before anyone relies on it.
if ! 7z t -bso0 -bsp0 -p"$BACKUP_ZIP_PASSWORD" "$archive" >&2; then
  rm -f "$archive"; die "archive test failed"
fi

size="$(stat -c %s "$archive")"
echo "backup: wrote $archive ($size bytes)" >&2
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "archive=$archive" >> "$GITHUB_OUTPUT"
fi
echo "$archive"
