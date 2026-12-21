# Sourced by files-backup.sh and files-restore.sh: defines three rclone
# remotes from environment variables, with no rclone.conf on disk.
#   src:    Supabase Storage (S3 protocol), one folder per bucket
#   dest:   the backup server over SFTP (raw, encrypted bytes)
#   vault:  dest:$FILES_BACKUP_PATH seen through rclone crypt (plain files)
# See files-backup.sh for the variables. The SSH key and host key are written
# to a private temporary folder that is removed when the calling script exits.

FILES_BACKUP_PATH="${FILES_BACKUP_PATH:-files}"
FILES_BACKUP_PATH="${FILES_BACKUP_PATH%/}"
[[ -n "$FILES_BACKUP_PATH" && "$FILES_BACKUP_PATH" != *..* ]] || die "FILES_BACKUP_PATH is not a valid folder"

files_tmp="$(umask 077 && mktemp -d)"
trap 'rm -rf "$files_tmp"' EXIT
# rclone.exe under Git Bash on Windows needs Windows-style paths.
native_path() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# Never read a stray rclone.conf on the machine: use an empty private one
# (all settings come from the environment below).
(umask 077 && : > "$files_tmp/rclone.conf")
export RCLONE_CONFIG="$(native_path "$files_tmp/rclone.conf")"
# Secrets pasted on Windows may carry CR line ends; ssh rejects those.
(umask 077 && printf '%s\n' "$FILES_BACKUP_SSH_KEY" | tr -d '\r' > "$files_tmp/key")
(umask 077 && printf '%s\n' "$FILES_BACKUP_SSH_KNOWN_HOSTS" | tr -d '\r' > "$files_tmp/known_hosts")
grep -q 'PRIVATE KEY-----' "$files_tmp/key" || die "FILES_BACKUP_SSH_KEY does not look like a private key"
[[ -s "$files_tmp/known_hosts" ]] || die "FILES_BACKUP_SSH_KNOWN_HOSTS is empty"

# The obscured password is reversible, so keep it out of public logs.
vault_password="$(printf '%s' "$FILES_BACKUP_PASSWORD" | rclone obscure -)"
if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::add-mask::$vault_password"; fi

export RCLONE_CONFIG_SRC_TYPE=s3
export RCLONE_CONFIG_SRC_PROVIDER=Other
export RCLONE_CONFIG_SRC_ENDPOINT="$SUPABASE_S3_ENDPOINT"
export RCLONE_CONFIG_SRC_REGION="$SUPABASE_S3_REGION"
export RCLONE_CONFIG_SRC_ACCESS_KEY_ID="$SUPABASE_S3_ACCESS_KEY_ID"
export RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY="$SUPABASE_S3_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_SRC_FORCE_PATH_STYLE=true
# Buckets are created by migrations, never by the backup or the restore.
export RCLONE_CONFIG_SRC_NO_CHECK_BUCKET=true

export RCLONE_CONFIG_DEST_TYPE=sftp
export RCLONE_CONFIG_DEST_HOST="$FILES_BACKUP_SSH_HOST"
export RCLONE_CONFIG_DEST_PORT="${FILES_BACKUP_SSH_PORT:-22}"
export RCLONE_CONFIG_DEST_USER="$FILES_BACKUP_SSH_USER"
export RCLONE_CONFIG_DEST_KEY_FILE="$(native_path "$files_tmp/key")"
# Refuse to connect if the server's host key is not the one we know.
export RCLONE_CONFIG_DEST_KNOWN_HOSTS_FILE="$(native_path "$files_tmp/known_hosts")"
# SFTP-only account: no shell commands (no remote md5sum, df, ...).
export RCLONE_CONFIG_DEST_SHELL_TYPE=none
export RCLONE_CONFIG_DEST_DISABLE_HASHCHECK=true
# At most 8 SSH connections at once: OpenSSH's default MaxStartups and tools
# like fail2ban drop or ban a client that opens many more.
export RCLONE_CONFIG_DEST_CONNECTIONS=8

export RCLONE_CONFIG_VAULT_TYPE=crypt
export RCLONE_CONFIG_VAULT_REMOTE="dest:$FILES_BACKUP_PATH"
export RCLONE_CONFIG_VAULT_PASSWORD="$vault_password"
export RCLONE_CONFIG_VAULT_FILENAME_ENCRYPTION=standard
export RCLONE_CONFIG_VAULT_DIRECTORY_NAME_ENCRYPTION=true
# base32 names work on case-insensitive disks too (a Windows restore).
export RCLONE_CONFIG_VAULT_FILENAME_ENCODING=base32
