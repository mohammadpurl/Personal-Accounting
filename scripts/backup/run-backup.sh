#!/usr/bin/env bash
# Full nightly run for a server cron job (GitHub Actions uses the workflow
# instead): take the backup, email it, and email a failure notice that says
# which part failed. Needs the same environment variables as the two scripts.
#
# cron starts with an almost empty environment and a short PATH, so:
#   - keep the variables in a file readable only by the backup user
#     (chmod 600) and load it in the crontab line. The file is run by the
#     shell, so put every value in single quotes, e.g.
#       SUPABASE_DB_URL='postgresql://postgres.ref:pw@host:5432/postgres'
#       SMTP_PASSWORD='abcd efgh ijkl mnop'
#     (a single quote inside a value is written as '\'');
#   - set PATH so the Supabase CLI, 7z and python3 are found;
#   - the cron user must be able to run Docker (member of the docker group).
# Example (02:47, server clock in Asia/Tehran):
#   47 2 * * * PATH=/usr/local/bin:/usr/bin:/bin; set -a; . /etc/db-backup.env; set +a; cd /path/to/repo && bash scripts/backup/run-backup.sh >> /var/log/db-backup.log 2>&1

set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

if archive="$(bash "$here/db-backup.sh")"; then
  python3 "$here/send-backup-email.py" success "$archive"
  rc=$?
  # 3 = too big to attach; the script already sent a "not delivered" email.
  if [[ $rc -ne 0 && $rc -ne 3 ]]; then
    FAILED_STEP=email python3 "$here/send-backup-email.py" failure
  fi
  [[ $rc -eq 0 ]]
else
  FAILED_STEP=dump python3 "$here/send-backup-email.py" failure
  exit 1
fi
