# Connect a Linux box

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Use this to let the AI tools on a Linux machine read and write the memory on another machine, the host. The
host is a Mac or a Linux machine with systemd. The memory can run there with or without Docker.

## Before you start

The box needs:

- the repository at the same place inside the home folder as on the host;
- Bun at `~/.bun/bin/bun`, `jq`, `curl` and at least one [supported AI tool](../reference/supported-tools.md);
- an entry in the host's `~/.ssh/config` that connects without a password prompt. On a Linux host the key must also work
  without an SSH agent that only your desktop session has.

## Connect it

On the host, in the repository:

```bash
./box-connect.sh <ssh-host>
```

The script keeps an SSH tunnel to the box open, writes the box's `client.json` and connects the AI tools it
finds there. It ends with `tunnel up`.

On a Linux host the tunnel stops when you log out, unless you run `loginctl enable-linger` once.

If Codex CLI is among them, start `codex` on the box once and trust the hooks with `/hooks`.

## Check it

On the box, in the repository:

```bash
bun cli/main.ts doctor
```

## Disconnect it

```bash
./box-connect.sh --remove <ssh-host>
```

This removes the tunnel. The config on the box stays, and so does the memory it already stored.
