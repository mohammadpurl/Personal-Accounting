#!/usr/bin/env bash
# Restore helper for the Storage files backup made by files-backup.sh.
# Developer tool; step-by-step guide in docs/backup.md.
#
# Needs rclone and the same environment variables as files-backup.sh. For
# "upload", the SUPABASE_S3_* variables must point to the project you restore
# INTO (normally a new, empty one), not to the old project.
#
#   files-restore.sh list
#       Buckets in the backup, with file count and size.
#   files-restore.sh download <folder> [<bucket>[/<path prefix>]] [--max-age <age>]
#       Decrypt the backup into <folder>/<bucket>/... (all buckets, one bucket,
#       or only part of one, e.g. archive/<ledger_id> for a single company).
#       --max-age 31d downloads only files uploaded in the last 31 days.
#       A damaged or tampered file fails to decrypt and is reported as an error.
#   files-restore.sh verify <folder> <media.csv> [<ledger_id>] [--max-age-days N]
#       Compare the downloaded files of bucket "archive" with the SHA-256 the
#       app recorded for each one. media.csv has lines
#       "storage_path,sha256,created_at" (export command in docs/backup.md).
#       With <ledger_id>, only that company's rows are checked; with
#       --max-age-days, only rows created in the last N days.
#   files-restore.sh upload <folder>
#       Upload <folder>/<bucket>/... into the buckets of the target project.
#       Run it AFTER the database restore: buckets and the storage.objects
#       rows come from the database; this puts the actual bytes behind them.
#       Asks you to type the target project's host name first.
#   files-restore.sh delete <bucket>/<path prefix>
#       Remove part of the backup for good, e.g. archive/<ledger_id> when a
#       company leaves. Needs SUPABASE_S3_* of the live project and refuses
#       while Supabase still has files there. Prints the encrypted folder name on the server, where
#       the lock (chattr +i) must be lifted first. Asks you to type the path
#       again.

set -Eeuo pipefail

die() { echo "files-restore: $*" >&2; exit 1; }
log() { echo "files-restore: $*" >&2; }

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" >&2; exit 2; }
[[ $# -ge 1 ]] || usage
cmd="$1"; shift
export LC_ALL=C

command -v rclone >/dev/null || die "rclone not found"
needs=()
case "$cmd" in
  list|download) needs=(FILES_BACKUP_SSH_HOST FILES_BACKUP_SSH_USER FILES_BACKUP_SSH_KEY FILES_BACKUP_SSH_KNOWN_HOSTS FILES_BACKUP_PASSWORD) ;;
  upload|delete) needs=(FILES_BACKUP_SSH_HOST FILES_BACKUP_SSH_USER FILES_BACKUP_SSH_KEY FILES_BACKUP_SSH_KNOWN_HOSTS FILES_BACKUP_PASSWORD
                 SUPABASE_S3_ENDPOINT SUPABASE_S3_REGION SUPABASE_S3_ACCESS_KEY_ID SUPABASE_S3_SECRET_ACCESS_KEY) ;;
  verify) ;;
  *) usage ;;
esac
for v in "${needs[@]}"; do [[ -n "${!v:-}" ]] || die "$v is not set"; done
if [[ "$cmd" != upload && "$cmd" != delete ]]; then
  # Not used by these commands, but the shared setup expects a value.
  : "${SUPABASE_S3_ENDPOINT:=https://unused.invalid}" "${SUPABASE_S3_REGION:=unused}"
  : "${SUPABASE_S3_ACCESS_KEY_ID:=unused}" "${SUPABASE_S3_SECRET_ACCESS_KEY:=unused}"
fi

common=(--retries 3 --low-level-retries 10)

clean_part() {
  local p="${1#/}"; p="${p%/}"
  [[ "$p" != *..* ]] || die "the path must not contain .."
  printf '%s' "$p"
}

setup_remotes() {
  here="$(cd "$(dirname "$0")" && pwd)"
  # shellcheck source=files-rclone-env.sh
  source "$here/files-rclone-env.sh"
  # A name that cannot be decrypted is an error here, not a skipped file:
  # a restore must not silently leave anything out.
  export RCLONE_CONFIG_VAULT_STRICT_NAMES=true
  # Unfinished uploads ("*.partial") cannot be decrypted and would make the
  # strict check fail. One older than an hour is a leftover of an interrupted
  # night (a single file never takes that long); do not restore while the
  # nightly backup is running (03:17 until about 07:30 Tehran).
  rclone delete "${common[@]}" "dest:$FILES_BACKUP_PATH" --include '*.partial' --min-age 1h \
    || die "cannot reach the backup server"
  local check
  check="$(rclone cat -q "${common[@]}" vault:.key-check)" \
    || die "cannot read the backup with this password (wrong FILES_BACKUP_PASSWORD or FILES_BACKUP_PATH, or the server is unreachable)"
  [[ "$check" == "personal-accounting files backup v1" ]] || die "backup key check failed"
}

# listing <remote:path> <file>: like rclone lsf, but a failure stops the script.
listing() {
  rclone lsf -R --files-only --format sp --separator '|' "${common[@]}" "$1" > "$2.unsorted" \
    || die "cannot list $1"
  sort "$2.unsorted" > "$2"
}

case "$cmd" in
  list)
    setup_remotes
    rclone lsf --dirs-only "${common[@]}" vault:current > "$files_tmp/buckets.lst" || die "cannot list the backup"
    while IFS= read -r b; do
      b="${b%/}"
      echo "== $b"
      rclone size "${common[@]}" "vault:current/$b" || die "cannot measure bucket $b"
    done < "$files_tmp/buckets.lst"
    ;;

  download)
    [[ $# -ge 1 ]] || usage
    out="$1"; shift
    part=""; age=()
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --max-age) [[ $# -ge 2 ]] || usage; age=(--max-age "$2"); shift 2 ;;
        *) part="$(clean_part "$1")"; shift ;;
      esac
    done
    setup_remotes
    from="vault:current${part:+/$part}"; to="$out${part:+/$part}"
    mkdir -p "$to"
    log "downloading ${part:-all buckets}${age:+ (only ${age[1]})} into $out"
    rclone copy "$from" "$to" "${common[@]}" "${age[@]}" \
      --transfers 8 --checkers 8 --stats 1m --stats-one-line --stats-log-level NOTICE
    log "checking every file arrived"
    if (( ${#age[@]} )); then
      rclone lsf -R --files-only --format sp --separator '|' "${common[@]}" "${age[@]}" "$from" > "$files_tmp/want.unsorted" \
        || die "cannot list $from"
      sort "$files_tmp/want.unsorted" > "$files_tmp/want.lst"
    else
      listing "$from" "$files_tmp/want.lst"
    fi
    listing "$to" "$files_tmp/got.lst"
    missing="$(comm -23 "$files_tmp/want.lst" "$files_tmp/got.lst" | wc -l)"
    (( missing == 0 )) || die "$missing file(s) did not arrive or have the wrong size"
    log "done: $(wc -l < "$files_tmp/want.lst") file(s) in $out"
    ;;

  verify)
    [[ $# -ge 2 ]] || usage
    dir="$1/archive"; csv="$2"; shift 2
    ledger=""; days=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --max-age-days) [[ $# -ge 2 && "$2" =~ ^[0-9]+$ ]] || usage; days="$2"; shift 2 ;;
        *) ledger="$1"; shift ;;
      esac
    done
    [[ -d "$dir" ]] || die "$dir not found (download first)"
    [[ -f "$csv" ]] || die "$csv not found"
    since=""
    if [[ -n "$days" ]]; then
      since="$(date -u -d "-$days days" +%Y-%m-%d 2>/dev/null)" || die "--max-age-days needs GNU date"
    fi
    ok=0; missing=0; bad=0
    while IFS=, read -r path sum created; do
      path="${path//\"/}"; sum="${sum//[$'\r\"']/}"; created="${created//[$'\r\"']/}"
      [[ "$path" == storage_path || -z "$path" ]] && continue
      [[ -n "$ledger" && "$path" != "$ledger/"* ]] && continue
      [[ -n "$since" && "${created:0:10}" < "$since" ]] && continue
      if [[ ! -f "$dir/$path" ]]; then
        missing=$((missing + 1)); echo "MISSING  $path"
      elif [[ "$(sha256sum "$dir/$path" | cut -d' ' -f1)" != "$sum" ]]; then
        bad=$((bad + 1)); echo "CHANGED  $path"
      else
        ok=$((ok + 1))
      fi
    done < "$csv"
    echo "verify: $ok match, $missing missing, $bad changed"
    (( ok > 0 )) || die "nothing was checked (wrong folder, company id or CSV?)"
    (( missing == 0 && bad == 0 )) || exit 1
    ;;

  upload)
    [[ $# -eq 1 ]] || usage
    in="$1"
    [[ -d "$in" ]] || die "$in not found"
    shopt -s nullglob
    dirs=("$in"/*/)
    (( ${#dirs[@]} > 0 )) || die "$in has no bucket folders (download first)"
    host="${SUPABASE_S3_ENDPOINT#https://}"; host="${host%%/*}"
    echo "Files will be uploaded into: $host" >&2
    echo "Files with the same name there are OVERWRITTEN. Never run this against a project that is still healthy." >&2
    read -r -p "Type that host name to continue: " answer
    [[ "$answer" == "$host" ]] || die "cancelled"
    setup_remotes
    rclone lsf --dirs-only "${common[@]}" src: > "$files_tmp/target.lst" || die "cannot list buckets of the target project"
    for d in "${dirs[@]}"; do
      b="$(basename "$d")"
      grep -qxF "$b/" "$files_tmp/target.lst" \
        || die "bucket '$b' does not exist in the target project (restore the database first)"
    done
    for d in "${dirs[@]}"; do
      b="$(basename "$d")"
      log "uploading bucket $b"
      # After a database restore Supabase already lists every file (the rows
      # are back, the bytes are not), so do not compare with the target:
      # upload everything.
      rclone copy "$d" "src:$b" "${common[@]}" --no-check-dest \
        --transfers 8 --stats 1m --stats-one-line --stats-log-level NOTICE
    done
    log "done"
    ;;

  delete)
    [[ $# -eq 1 ]] || usage
    part="$(clean_part "$1")"
    [[ "$part" == */* ]] || die "give a bucket and a folder inside it, e.g. archive/<ledger_id> (a whole bucket is never deleted)"
    setup_remotes
    rclone size "${common[@]}" "vault:current/$part" >&2 || die "nothing found at $part"
    enc="$(rclone backend encode vault: "current/$part")" || die "cannot work out the encrypted folder name"
    echo "On the backup server: /srv/backup-chroot/$FILES_BACKUP_PATH/$enc" >&2
    # Files still in Supabase would simply be backed up again the next night.
    # Exit 3 = "directory not found", i.e. nothing left; any other error stops.
    rc=0
    rclone lsf -R --files-only "${common[@]}" "src:$part" > "$files_tmp/left.lst" 2>"$files_tmp/left.err" || rc=$?
    if (( rc == 3 )); then : > "$files_tmp/left.lst"
    elif (( rc != 0 )); then cat "$files_tmp/left.err" >&2; die "cannot check Supabase Storage (SUPABASE_S3_* keys?)"
    fi
    [[ ! -s "$files_tmp/left.lst" ]] || die "$part still has files in Supabase Storage (the SUPABASE_S3_* project): delete them there first"
    echo "Unlock it there first:  sudo chattr -R -i /srv/backup-chroot/$FILES_BACKUP_PATH/$enc" >&2
    echo "This removes the files above from the backup FOR GOOD." >&2
    read -r -p "Type the path ($part) again to continue: " answer
    [[ "$answer" == "$part" ]] || die "cancelled"
    rclone purge "${common[@]}" "vault:current/$part" \
      || die "delete failed (is the lock lifted on the server? see docs/backup.md)"
    log "deleted $part from the backup"
    ;;
esac
