#!/usr/bin/env bash
# extra-memory health in one screen: containers, memory API, counts, tunnels. Prints no secrets.
set -uo pipefail
case "${1:-}" in
  "") ;;
  -h|--help) echo "Show the health of extra-memory on this host: containers, memory API, counts, tunnels.

Usage: ./status.sh"; exit 0 ;;
  *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
esac
cd "$(dirname "$0")" || exit 1
[ -f .secrets.env ] || { echo "This script is for the Docker setup. With the built-in database, run: bun cli/main.ts doctor" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.secrets.env; set +a
q() { docker exec -e PGPASSWORD="$PG_PASSWORD" extra-memory-pg psql -U cm -d claude_mem -AtF ' ' -c "$1" 2>&1; }

echo "== containers"; docker ps -a --filter name=extra-memory --format '{{.Names}}  {{.Status}}'
echo "== memory API"; curl -sf http://127.0.0.1:37791/health || echo "memory API DOWN"; echo
echo "== memory (xm): events / sessions / newest event / work_state entries"
q "select (select count(*) from xm.events), (select count(*) from xm.sessions), (select max(ts)::timestamp(0) from xm.events), (select count(*) from xm.work_state)"
echo "== memory by machine (last 24 h)"
q "select machine, count(*) from xm.events where ts > now() - interval '24 hours' group by 1 order by 2 desc"
echo "== memory by AI tool (last 7 days)"
q "select coalesce(client, 'not recorded'), count(*) from xm.events where ts > now() - interval '7 days' group by 1 order by 2 desc"
echo "== tunnels"
for p in "$HOME"/Library/LaunchAgents/com.extra-memory-tunnel.*.plist "$HOME"/Library/LaunchAgents/com.del.claude-extra-mem-tunnel.*.plist; do
  [ -e "$p" ] || continue
  label=$(basename "$p" .plist)
  state=$(launchctl print "gui/$(id -u)/$label" 2>/dev/null | awk '/^\tstate =/{print $3; exit}')
  echo "${label#*-tunnel.}: ${state:-not loaded}"
done
for unit in "${XDG_CONFIG_HOME:-$HOME/.config}"/systemd/user/extra-memory-tunnel-*.service; do
  [ -e "$unit" ] || continue
  name=$(basename "$unit" .service)
  echo "${name#extra-memory-tunnel-}: $(systemctl --user is-active "$name")"
done
