#!/usr/bin/env bash
# Connect one box to extra-memory on this machine, the host.
#   1. launchd agent com.extra-memory-tunnel.<box>, or systemd user service extra-memory-tunnel-<box>:
#      ssh -R 37791 (memory API), box loopback -> host, own ssh connection (no multiplexing), kept alive
#   2. box ~/.extra-memory/client.json {url, token} (mode 600) for the hooks and the MCP server
#   3. box "cli/main.ts install": connects the AI tools found there
# Usage: ./box-connect.sh <ssh-host> | --remove <ssh-host>
set -euo pipefail
cd "$(dirname "$0")"

API_PORT=37791
usage() {
  cat <<'EOF'
Connect a Linux box to the memory on this machine, or remove its tunnel.

Usage:
  ./box-connect.sh <ssh-host>
  ./box-connect.sh --remove <ssh-host>

Example:
  ./box-connect.sh my-box
EOF
}
fail_usage() { echo "$1 (see --help)" >&2; exit 2; }

remove=false
HOST=""
for arg in "$@"; do
  case "$arg" in
    -h|--help) usage; exit 0 ;;
    --remove) remove=true ;;
    -*) fail_usage "unknown flag: $arg" ;;
    *) [ -z "$HOST" ] || fail_usage "only one ssh host at a time"; HOST="$arg" ;;
  esac
done
[ -n "$HOST" ] || fail_usage "an ssh host is required"
# The name goes into a file name, a launchd label and XML, so only plain host names and ssh aliases.
[[ "$HOST" =~ ^[A-Za-z0-9_@.-]+$ ]] || fail_usage "not a valid ssh host: $HOST"
LABEL="com.extra-memory-tunnel.${HOST}"
# The tunnel of versions before 2.0.0. It uses the same port, so only one of the two can run.
OLD_LABEL="com.del.claude-extra-mem-tunnel.${HOST}"
UNIT="extra-memory-tunnel-${HOST}.service"
# shellcheck source=scripts/user-service.sh
. scripts/user-service.sh
MANAGER=$(service_manager)

if $remove; then
  if [ "$MANAGER" = systemd ]; then systemd_remove "$UNIT"
  else launchd_remove "$LABEL"; launchd_remove "$OLD_LABEL"; fi
  echo "tunnel to ${HOST} removed (box config left as it is)"
  exit 0
fi

if [ -f .secrets.env ]; then   # Docker
  # shellcheck disable=SC1091
  set -a; . ./.secrets.env; set +a
else                           # built-in database
  XM_TOKEN=$(sed -n 's/.*"token": *"\([^"]*\)".*/\1/p' "$HOME/.extra-memory/client.json")
fi
[ -n "${XM_TOKEN:-}" ] || { echo "no token found: run extra-memory setup first" >&2; exit 1; }

SSH_ARGS=(-N -o BatchMode=yes -o ControlMaster=no -o ControlPath=none -o ExitOnForwardFailure=yes
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -R "127.0.0.1:${API_PORT}:127.0.0.1:${API_PORT}" "$HOST")
if [ "$MANAGER" = systemd ]; then
  LOG="journalctl --user -u $UNIT"
  mkdir -p "$UNITS"
  cat > "$UNITS/$UNIT" <<EOF
[Unit]
Description=extra-memory: tunnel to ${HOST}

[Service]
ExecStart=$(command -v ssh) ${SSH_ARGS[*]}
Restart=always
RestartSec=15

[Install]
WantedBy=default.target
EOF
  systemd_start "$UNIT"
else
  LOG="$HOME/Library/Logs/${LABEL}.log"
  mkdir -p "$AGENTS" "$HOME/Library/Logs"
  cat > "$AGENTS/$LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/usr/bin/ssh</string>$(printf '<string>%s</string>' "${SSH_ARGS[@]}")</array>
  <key>KeepAlive</key><true/>
  <key>RunAtLoad</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict></plist>
EOF
  launchd_remove "$OLD_LABEL"
  launchd_start "$LABEL"
fi

# The home folder differs between macOS and Linux, so the repository path is sent relative to it.
XM_REL="${PWD#"$HOME"/}"
[ "$XM_REL" != "$PWD" ] || { echo "the repository must be inside your home folder, not $PWD" >&2; exit 1; }

# The token travels on stdin, never on a command line; the script travels as an argument.
read -r -d '' REMOTE_SCRIPT <<'REMOTE' || true
set -euo pipefail
read -r TOKEN
umask 077
mkdir -p "$HOME/.extra-memory"
printf '%s\n' "$TOKEN" | jq -Rn --arg url "http://127.0.0.1:${API_PORT}" '{url: $url, token: input}' > "$HOME/.extra-memory/client.json"
for f in ingest-state.json recent.ok; do   # how far a version before 2.0.0 had read
  [ -e "$HOME/.extra-memory/$f" ] || [ ! -e "$HOME/.claude-extra-mem/$f" ] || cp -p "$HOME/.claude-extra-mem/$f" "$HOME/.extra-memory/$f"
done
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
cd "$HOME/$XM_REL"
bun cli/main.ts install
REMOTE
printf '%s\n' "$XM_TOKEN" \
  | ssh -o BatchMode=yes "$HOST" "API_PORT=${API_PORT} XM_REL=$(printf %q "$XM_REL") bash -c $(printf %q "$REMOTE_SCRIPT")"

for _ in $(seq 20); do
  ssh -o BatchMode=yes "$HOST" "curl -sf http://127.0.0.1:${API_PORT}/health" >/dev/null 2>&1 && { echo "tunnel up: ${HOST} -> memory API on this machine"; exit 0; }
  sleep 2
done
echo "tunnel NOT up after 40 s: see ${LOG}" >&2
exit 1
