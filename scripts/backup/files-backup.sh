#!/usr/bin/env bash
# Daily backup of Supabase Storage files (receipt photos, voice notes,
# documents) to a second server over SFTP, encrypted with rclone crypt.
#
# - Incremental: only files that are not on the backup server yet are sent.
#   Nothing is stored on the machine that runs this script (files stream
#   straight through), so the job never runs out of disk however large the
#   archive grows, and Supabase egress is only the new files of each day.
# - Encrypted before it leaves this machine: file contents AND file and
#   folder names. The backup server only ever sees scrambled names and bytes.
# - Never deletes and never overwrites on the backup server (--immutable).
#   A file deleted from Supabase stays in the backup. A file whose size changed
#   in Supabase makes the job fail, so a person looks at it.
# - All buckets are backed up, each under current/<bucket>/ in the backup.
#
# Runs in GitHub Actions (.github/workflows/files-backup.yml). Setup and
# restore guide: docs/backup.md. Restore helper: files-restore.sh.
#
# Required environment:
#   SUPABASE_S3_ENDPOINT           https://<ref>.storage.supabase.co/storage/v1/s3
#   SUPABASE_S3_REGION             the project's region, e.g. eu-central-1
#   SUPABASE_S3_ACCESS_KEY_ID      Storage > S3 Configuration > access key
#   SUPABASE_S3_SECRET_ACCESS_KEY
#   FILES_BACKUP_SSH_HOST          backup server address (IP address preferred)
#   FILES_BACKUP_SSH_USER          SFTP-only user on the backup server
#   FILES_BACKUP_SSH_KEY           that user's private key (OpenSSH text)
#   FILES_BACKUP_SSH_KNOWN_HOSTS   the server's host key line(s), from ssh-keyscan
#   FILES_BACKUP_PASSWORD          encryption password, at least 24 characters.
#                                  NEVER change it: the backup is one growing
#                                  store and every file in it uses this password.
# Optional:
#   FILES_BACKUP_SSH_PORT          default 22
#   FILES_BACKUP_PATH              folder on the server, default "files"
#                                  (relative to the SFTP user's chroot)
#   FILES_BACKUP_REQUIRED_BUCKET   bucket that must exist, default "archive"
#   FILES_BACKUP_MAX_MINUTES       stop starting new uploads after this many
#                                  minutes in total, default 240 (the job then
#                                  fails and the next night carries on)
#   FILES_BACKUP_REPORT            1 = also collect the weekly report values
#                                  (the workflow sets it on Saturdays, Tehran
#                                  time, and on manual runs)
#
# GitHub outputs:
#   reason   on failure: time-limit | changed | password | connection |
#            disk-full | missing | config | other
#   count, bytes                          on success
#   report=1, added7d, free, total         on success with FILES_BACKUP_REPORT=1
#
# Progress goes to stderr. The log of a public repository is public, so it
# shows counts and sizes only, never file names (except in rclone errors,
# where names are random ids).

set -Eeuo pipefail

reason=other
output() { if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "$1=$2" >> "$GITHUB_OUTPUT"; fi; }
die() { echo "files-backup: $*" >&2; output reason "$reason"; exit 1; }
log() { echo "files-backup: $*" >&2; }

reason=config
for v in SUPABASE_S3_ENDPOINT SUPABASE_S3_REGION SUPABASE_S3_ACCESS_KEY_ID \
         SUPABASE_S3_SECRET_ACCESS_KEY FILES_BACKUP_SSH_HOST FILES_BACKUP_SSH_USER \
         FILES_BACKUP_SSH_KEY FILES_BACKUP_SSH_KNOWN_HOSTS FILES_BACKUP_PASSWORD; do
  [[ -n "${!v:-}" ]] || die "$v is not set"
done
(( ${#FILES_BACKUP_PASSWORD} >= 24 )) || die "FILES_BACKUP_PASSWORD must be at least 24 characters"
[[ "$SUPABASE_S3_ENDPOINT" == https://* ]] || die "SUPABASE_S3_ENDPOINT must start with https://"
command -v rclone >/dev/null || die "rclone not found"
max_minutes="${FILES_BACKUP_MAX_MINUTES:-240}"
[[ "$max_minutes" =~ ^[0-9]+$ ]] && (( max_minutes > 0 )) || die "FILES_BACKUP_MAX_MINUTES must be a whole number above 0"

here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=files-rclone-env.sh
source "$here/files-rclone-env.sh"   # defines the remotes src:, dest: and vault:

# A host name in the secret is masked, but connection errors print the
# resolved IP address: mask that too in the public log.
if [[ -n "${GITHUB_ACTIONS:-}" ]] && command -v getent >/dev/null; then
  { getent ahosts "$FILES_BACKUP_SSH_HOST" || true; } | awk '{print $1}' | sort -u \
    | while read -r ip; do echo "::add-mask::$ip"; done
fi

required_bucket="${FILES_BACKUP_REQUIRED_BUCKET:-archive}"
export LC_ALL=C   # same sort order for sort and comm

# Flags shared by every rclone call.
common=(--retries 3 --low-level-retries 10 --stats 0)

# ---------- 1. what is there to back up ----------
reason=connection
log "listing buckets"
rclone lsf --dirs-only "${common[@]}" src: > "$files_tmp/buckets.lst" \
  || die "cannot list Supabase Storage (wrong S3 endpoint or keys, or Supabase is down)"
mapfile -t buckets < <(sed 's:/$::' "$files_tmp/buckets.lst")
reason=config
(( ${#buckets[@]} > 0 )) || die "no buckets found in Supabase Storage (wrong S3 keys or endpoint?)"
grep -qxF "$required_bucket/" "$files_tmp/buckets.lst" \
  || die "bucket '$required_bucket' not found in Supabase Storage (wrong project?)"
log "${#buckets[@]} bucket(s)"

# The list of source files is taken BEFORE copying: files uploaded while the
# copy runs (it can take hours) are tomorrow's job, not a "missing" file.
reason=connection
for i in "${!buckets[@]}"; do
  rclone lsf -R --files-only --format sp --separator '|' "${common[@]}" "src:${buckets[$i]}" \
    | sort > "$files_tmp/src-$i.lst" \
    || die "cannot list bucket ${buckets[$i]} in Supabase Storage"
done

# ---------- 2. is this the right password for the existing backup? ----------
# A small known file, encrypted with the backup password, sits next to the
# backup. If it cannot be read back, the password (or the folder) is wrong and
# going on would mix two passwords in one backup.
check_text="personal-accounting files backup v1"
rc=0
found="$(rclone cat -q "${common[@]}" vault:.key-check 2>"$files_tmp/cat.err")" || rc=$?
if (( rc == 0 )); then
  reason=password
  [[ "$found" == "$check_text" ]] || die "backup key check failed: FILES_BACKUP_PASSWORD does not match this backup"
elif (( rc == 3 )); then
  # Not found: either a brand-new backup or the wrong password (with another
  # password the encrypted name of the check file is different).
  existing="$(rclone lsf --max-depth 1 "${common[@]}" "dest:$FILES_BACKUP_PATH")" \
    || die "cannot list the folder '$FILES_BACKUP_PATH' on the backup server (wrong address, key or folder?)"
  if [[ -n "$existing" ]]; then
    reason=password
    die "the backup folder is not empty but cannot be read with FILES_BACKUP_PASSWORD (password changed?)"
  fi
  log "empty backup folder: starting a new backup"
  # --inplace: no temporary name, so an interrupted first run cannot leave a
  # stray file that would later look like "a backup with another password".
  printf '%s' "$check_text" | rclone rcat -q --inplace "${common[@]}" vault:.key-check \
    || die "could not write the key check file to the backup server"
  [[ "$(rclone cat -q "${common[@]}" vault:.key-check)" == "$check_text" ]] \
    || die "could not read back the key check file"
else
  # Found but unreadable (damaged, or written with another password), or the
  # server could not be reached.
  if grep -qi 'authenticate\|decrypt' "$files_tmp/cat.err"; then reason=password; fi
  sed 's/^/  /' "$files_tmp/cat.err" >&2
  die "cannot read the key check file on the backup server"
fi

# A run cut off mid-upload leaves "<name>.<hex>.partial" files. They are never
# locked on the server and would make a later restore fail, so remove the
# ones older than 12 hours (never a file being written right now).
reason=connection
rclone delete "${common[@]}" "dest:$FILES_BACKUP_PATH" --include '*.partial' --min-age 12h \
  || die "cannot clean up unfinished uploads on the backup server"

# ---------- 3. copy what is new ----------
# --size-only: a file is "already backed up" when it has the same name and
#   size. Times are not compared, so a full restore (which gives every file a
#   new upload time) does not make every file look changed.
# --use-server-modtime: S3 "Last-Modified" from the listing becomes the time of
#   the backup copy, with no extra request per file.
# --immutable: never overwrite; a source file whose size changed is an error.
# The time limit is shared by all buckets, so a first run with years of files
# is spread over several nights and the step never hits its hard timeout.
start=$SECONDS
status=0
: > "$files_tmp/copy.err"
for b in "${buckets[@]}"; do
  left=$(( max_minutes * 60 - (SECONDS - start) ))
  if (( left <= 0 )); then
    echo "max transfer duration reached (FILES_BACKUP_MAX_MINUTES)" | tee -a "$files_tmp/copy.err" >&2
    status=1
    break
  fi
  log "copying bucket $b"
  # An empty bucket creates no folder; make it so the check below can list it.
  if ! rclone mkdir "${common[@]}" "vault:current/$b" 2>&1 | tee -a "$files_tmp/copy.err" >&2; then
    status=1
    continue
  fi
  if ! rclone copy "src:$b" "vault:current/$b" "${common[@]}" \
      --immutable --size-only --use-server-modtime \
      --transfers 8 --checkers 8 \
      --max-duration "${left}s" \
      --stats 5m --stats-one-line --stats-log-level NOTICE \
      2>&1 >/dev/null | tee -a "$files_tmp/copy.err" >&2; then
    log "bucket $b: copy finished with errors"
    status=1
  fi
done
if (( status != 0 )); then
  if grep -qi 'max transfer duration' "$files_tmp/copy.err"; then reason=time-limit
  elif grep -qi 'no space left\|quota\|disk full' "$files_tmp/copy.err"; then reason=disk-full
  elif grep -qi 'immutable file modified' "$files_tmp/copy.err"; then reason=changed
  elif grep -qi 'ssh\|dial tcp\|connection\|timeout\|EOF' "$files_tmp/copy.err"; then reason=connection
  else reason=other
  fi
  die "some files were not backed up (see the errors above)"
fi

# ---------- 4. check: every listed source file is in the backup, same size ----------
# Two listings compared here (no download), so it is cheap enough for every
# night. ("rclone check" would also work but logs a scary "no common hash"
# ERROR on every run, because encrypted files cannot share a hash.)
for i in "${!buckets[@]}"; do
  b="${buckets[$i]}"
  log "checking bucket $b"
  reason=connection
  rclone lsf -R --files-only --format sp --separator '|' "${common[@]}" "vault:current/$b" \
    | sort > "$files_tmp/vault.lst" || die "cannot list the backup of bucket $b"
  missing="$(comm -23 "$files_tmp/src-$i.lst" "$files_tmp/vault.lst" | wc -l)"
  reason=missing
  (( missing == 0 )) || die "bucket $b: $missing file(s) missing from the backup or with the wrong size"
done

# ---------- 5. summary ----------
reason=connection
summary="$(rclone size --json "${common[@]}" vault:current)" || die "cannot measure the backup"
count="$(sed -E 's/.*"count":([0-9]+).*/\1/' <<<"$summary")"
bytes="$(sed -E 's/.*"bytes":([0-9]+).*/\1/' <<<"$summary")"
log "done in $(( (SECONDS - start) / 60 )) min: backup holds $count file(s), $bytes bytes"
output count "$count"
output bytes "$bytes"

if [[ "${FILES_BACKUP_REPORT:-}" == 1 ]]; then
  # Files added in the last 7 days (the backup copy keeps the upload time).
  added="$(rclone lsf -R --files-only --max-age 7d "${common[@]}" vault:current | wc -l)" || added=""
  # Free space on the backup server (SFTP statvfs). Unknown is not an error.
  about="$(rclone about --json "${common[@]}" "dest:$FILES_BACKUP_PATH" 2>/dev/null)" || about=""
  free="$(tr -d ' \n\t' <<<"$about" | sed -nE 's/.*"free":([0-9]+).*/\1/p')"
  total="$(tr -d ' \n\t' <<<"$about" | sed -nE 's/.*"total":([0-9]+).*/\1/p')"
  log "report: $added added in 7 days; server free ${free:-?} of ${total:-?} bytes"
  output report 1
  output added7d "$added"
  output free "$free"
  output total "$total"
fi
