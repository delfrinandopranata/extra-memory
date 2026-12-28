#!/usr/bin/env bash
# Moves an installation of claude-extra-mem (1.x) to extra-memory on the host. See --help. Safe to run again.
set -euo pipefail

usage() {
  cat <<'EOF'
Move an installation of claude-extra-mem to extra-memory. The stored memory stays where it is.

Usage:
  ./scripts/upgrade-from-claude-extra-mem.sh <folder of claude-extra-mem>

Example:
  ./scripts/upgrade-from-claude-extra-mem.sh ~/claude-extra-mem

It backs up the database, stops the old containers, starts the new ones on the same database volume, and connects the
AI tools on this machine. It deletes nothing: the old folder, its settings and its backups stay.
EOF
}
fail() { echo "$1" >&2; exit "${2:-1}"; }

[ $# -eq 1 ] || { usage >&2; exit 2; }
case "$1" in -h|--help) usage; exit 0 ;; -*) fail "unknown flag: $1 (see --help)" 2 ;; esac
[ -d "$1" ] || fail "no such folder: $1" 2
OLD=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
[ "$OLD" != "$PWD" ] || fail "give the folder of claude-extra-mem, not this one" 2
[ -f "$OLD/.secrets.env" ] && [ -f "$OLD/compose.yml" ] || fail "$OLD has no .secrets.env and compose.yml, so it is not an installation of claude-extra-mem"
VOLUME=claude-extra-mem-pg-data
STATE="$HOME/.extra-memory"
umask 077

docker volume inspect "$VOLUME" >/dev/null 2>&1 || fail "the database volume $VOLUME was not found. Nothing was changed"
if [ -f .secrets.env ] && ! grep -q "^XM_PG_VOLUME=$VOLUME\$" .secrets.env; then
  fail "this folder already has a .secrets.env for another database. Nothing was changed"
fi

mkdir -p "$STATE/backups"
if docker exec claude-extra-mem-pg true >/dev/null 2>&1; then
  dump="$STATE/backups/before-upgrade.dump"
  echo "backing up the database to $dump"
  docker exec claude-extra-mem-pg pg_dump -U cm -d claude_mem -Fc > "$dump.partial" || { rm -f "$dump.partial"; fail "the backup failed. Nothing was changed"; }
  mv "$dump.partial" "$dump"
elif ! docker exec extra-memory-pg true >/dev/null 2>&1; then
  fail "the container claude-extra-mem-pg does not run, so the database cannot be backed up first. Start it, then run this again"
fi

if [ ! -f .secrets.env ]; then
  {
    grep -E '^(PG_PASSWORD|XM_TOKEN|XM_BACKUP_DIR)=' "$OLD/.secrets.env"
    echo "XM_PG_VOLUME=$VOLUME"
    echo "XM_PG_VOLUME_EXTERNAL=true"
  } > .secrets.env
fi
for f in client.json ingest-state.json recent.ok; do
  [ -e "$STATE/$f" ] || [ ! -e "$HOME/.claude-extra-mem/$f" ] || cp -p "$HOME/.claude-extra-mem/$f" "$STATE/$f"
done

echo "stopping the old containers"
docker compose --project-directory "$OLD" -f "$OLD/compose.yml" --env-file "$OLD/.secrets.env" down
echo "starting the new ones"
if ! docker compose --env-file .secrets.env up -d --build --wait; then
  echo "the new containers did not start. To go back to the old ones:" >&2
  echo "  docker compose --env-file .secrets.env down" >&2
  echo "  cd \"$OLD\" && docker compose --env-file .secrets.env up -d" >&2
  exit 1
fi
for _ in $(seq 60); do curl -sf http://127.0.0.1:37791/health >/dev/null && break; sleep 2; done

agents="$HOME/Library/LaunchAgents"
if [ -f "$agents/com.del.claude-extra-mem-backup.plist" ]; then ./backup.sh --schedule; fi
for plist in "$agents"/com.del.claude-extra-mem-tunnel.*.plist; do
  [ -e "$plist" ] || continue
  host=$(basename "$plist" .plist); host=${host#com.del.claude-extra-mem-tunnel.}
  if ! launchctl print "gui/$(id -u)/com.del.claude-extra-mem-tunnel.$host" >/dev/null 2>&1; then
    echo "The tunnel to the box $host is not running, so it was left alone. To connect that box: ./box-connect.sh $host"
    continue
  fi
  echo "The box $host still works as before. To move it: clone extra-memory there at the same place, then run ./box-connect.sh $host"
done
echo "connecting the AI tools on this machine"
bun cli/main.ts install
bun cli/main.ts doctor
echo "Done. The old folder is no longer used: $OLD"
