#!/usr/bin/env bash
# Background services of this user: launchd on macOS, systemd on Linux. Sourced by backup.sh and box-connect.sh.

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
# One word of a systemd unit. Not for the command itself, where $ would also need care.
unit_word() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/[\\"]/\\&/g' -e 's/%/%%/g')"; }

# Prints launchd or systemd, or fails where a user has neither.
service_manager() {
  if command -v launchctl >/dev/null; then echo launchd
  elif systemctl --user show-environment >/dev/null 2>&1; then echo systemd
  else echo "this needs launchd (macOS) or systemd for users (Linux), and neither was found" >&2; return 1
  fi
}
AGENTS="$HOME/Library/LaunchAgents"
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

launchd_stop() { # <label>
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrapping too early fails with "5: Input/output error".
  for _ in $(seq 10); do launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || break; sleep 1; done
}
launchd_remove() { launchd_stop "$1"; rm -f "${AGENTS:?}/${1:?}.plist"; }
launchd_start() { launchd_stop "$1"; launchctl bootstrap "gui/$(id -u)" "$AGENTS/$1.plist"; }

systemd_remove() { # <unit> [file...]
  systemctl --user disable --now "$1" 2>/dev/null || true
  for unit in "$@"; do rm -f "${UNITS:?}/${unit:?}"; done
  systemctl --user daemon-reload
}
systemd_start() { # <unit>
  systemctl --user daemon-reload
  systemctl --user enable --quiet "$1"
  systemctl --user restart "$1"
  [ "$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null)" = yes ] \
    || echo "it runs while you are logged in. To keep it running after that: loginctl enable-linger"
}
