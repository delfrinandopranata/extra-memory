#!/usr/bin/env bash
# Compressed pg_dump of extra-memory, keeps the newest ones. See --help.
set -euo pipefail
cd "$(dirname "$0")"
# The folder can be set in the environment or in .secrets.env; the environment wins.
from_env="${XM_BACKUP_DIR:-}"
keep_from_env="${XM_BACKUP_KEEP:-}"
password_from_env="${XM_BACKUP_PASSWORD_FILE:-}"
# shellcheck disable=SC1091
if [ -f .secrets.env ]; then set -a; . ./.secrets.env; set +a; fi
DIR="${from_env:-${XM_BACKUP_DIR:-$HOME/.extra-memory/backups}}"
KEEP="${keep_from_env:-${XM_BACKUP_KEEP:-7}}"
[[ "$KEEP" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "XM_BACKUP_KEEP must be a whole number from 1 to 9999, not $KEEP" >&2; exit 2; }
PASSWORD_FILE="${password_from_env:-${XM_BACKUP_PASSWORD_FILE:-}}"
if [ -n "$PASSWORD_FILE" ]; then
  case "$PASSWORD_FILE" in /*) ;; *) echo "XM_BACKUP_PASSWORD_FILE must be a full path, not $PASSWORD_FILE" >&2; exit 2 ;; esac
fi
LABEL="com.extra-memory-backup"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
OLD_LABEL="com.del.claude-extra-mem-backup"   # before 2.0.0
remove_old_schedule() {
  launchctl bootout "gui/$(id -u)/${OLD_LABEL}" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/${OLD_LABEL}.plist"
}

usage() {
  cat <<EOF
Back up the extra-memory database of the Docker setup and keep the newest $KEEP backups.

Usage:
  ./backup.sh               Back up now
  ./backup.sh --schedule    Back up every day at 03:17 (macOS)
  ./backup.sh --unschedule  Stop the daily backup

Backups go to $DIR.
Set XM_BACKUP_DIR to use another folder, and XM_BACKUP_KEEP to keep another number of backups (default 7).
Set XM_BACKUP_PASSWORD_FILE to the full path of a file with a password to encrypt the backups.
All of them can be set here or in .secrets.env.
EOF
}
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
need_launchd() { command -v launchctl >/dev/null || { echo "the schedule needs macOS (launchctl was not found)" >&2; exit 1; }; }

schedule() {
  need_launchd
  case "$DIR" in /*) ;; *) echo "XM_BACKUP_DIR must be a full path, not $DIR" >&2; exit 2 ;; esac
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  # launchd starts jobs with a bare PATH, which does not hold docker.
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$(xml "$PWD/backup.sh")</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(xml "$(dirname "$(command -v docker || echo /usr/local/bin/docker)")"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>XM_BACKUP_DIR</key><string>$(xml "$DIR")</string>
$([ -z "$keep_from_env" ] || printf '    <key>XM_BACKUP_KEEP</key><string>%s</string>' "$KEEP")
$([ -z "$password_from_env" ] || printf '    <key>XM_BACKUP_PASSWORD_FILE</key><string>%s</string>' "$(xml "$PASSWORD_FILE")")
  </dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>17</integer></dict>
  <key>StandardOutPath</key><string>$(xml "$HOME/Library/Logs/${LABEL}.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$HOME/Library/Logs/${LABEL}.log")</string>
</dict></plist>
EOF
  remove_old_schedule
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrapping too early fails.
  for _ in $(seq 10); do launchctl print "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || break; sleep 1; done
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "daily backup at 03:17 to $DIR (log: ~/Library/Logs/${LABEL}.log)"
}
unschedule() {
  need_launchd
  remove_old_schedule
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
  rm -f "$PLIST"
  echo "daily backup stopped (existing backups are kept)"
}

[ $# -le 1 ] || { echo "too many arguments (see --help)" >&2; exit 2; }
case "${1:-}" in
  "") ;;
  -h|--help) usage; exit 0 ;;
  --schedule) schedule; exit 0 ;;
  --unschedule) unschedule; exit 0 ;;
  *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
esac
: "${PG_PASSWORD:?is missing. This script is for the Docker setup. The built-in database backs itself up every day}"
mkdir -p "$DIR"; chmod 700 "$DIR"
out="$DIR/extra-memory-$(date +%Y%m%d-%H%M%S).dump"
seal() { cat; }
if [ -n "$PASSWORD_FILE" ]; then
  [ -r "$PASSWORD_FILE" ] || { echo "cannot read the password file $PASSWORD_FILE. Nothing was backed up" >&2; exit 1; }
  XM_BACKUP_PASSWORD="$(cat "$PASSWORD_FILE")"; export XM_BACKUP_PASSWORD
  out="$out.enc"
  # Only the name of the variable is on the command line, so the password never shows in a process list.
  seal() { docker exec -i -e XM_BACKUP_PASSWORD extra-memory-api bun encrypt.ts encrypt; }
fi
trap 'rm -f "$out.partial"' EXIT   # a failed dump leaves nothing behind
docker exec -e PGPASSWORD="$PG_PASSWORD" extra-memory-pg pg_dump -U cm -d claude_mem -Fc | seal > "$out.partial"
mv "$out.partial" "$out"; chmod 600 "$out"
# Names hold the time, so the order of names is the order of age. The folder may have spaces: no xargs.
old=()
for file in "$DIR"/extra-memory-*.dump*; do case "$file" in *.dump|*.dump.enc) old+=("$file") ;; esac; done
for ((i = 0; i < ${#old[@]} - KEEP; i++)); do rm -f "${old[i]}"; done
echo "backup: $out ($(du -h "$out" | cut -f1))"
