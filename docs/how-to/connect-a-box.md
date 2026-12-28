# Connect a Linux box

Use this to let the AI tools on a Linux machine read and write the memory on your Mac. The memory can run there with or without Docker.

## Before you start

The box needs:

- the repository at the same place inside the home folder as on the Mac;
- Bun at `~/.bun/bin/bun`, `jq`, `curl` and at least one [supported AI tool](../reference/supported-tools.md);
- an entry in the Mac's `~/.ssh/config` that connects without a password prompt.

## Connect it

On the Mac, in the repository:

```bash
./box-connect.sh <ssh-host>
```

The script keeps an SSH tunnel to the box open, writes the box's `client.json` and connects the AI tools it
finds there. It ends with `tunnel up`.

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
