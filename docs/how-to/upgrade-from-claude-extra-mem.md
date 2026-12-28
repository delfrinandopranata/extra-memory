# Upgrade from claude-extra-mem

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Use this if you run claude-extra-mem 1.x, the earlier name of this project. Your stored memory, token and schedule are
kept. Memory is unreachable for a few minutes. If your version is older than 1.2.0, the search index is also rebuilt
once, which took about 2.5 minutes for 450,000 events.

## Before you start

The memory hub for the claude-mem plugin (port 37790) is not part of extra-memory. If a machine still syncs the
claude-mem plugin with it, stay on claude-extra-mem. Tables of the hub stay in the database, but nothing uses them.

## On the host

1. Get extra-memory next to the old folder. Leave the old folder where it is:

   ```bash
   git clone https://github.com/delfrinandopranata/extra-memory ~/extra-memory
   cd ~/extra-memory
   ```

2. Run the upgrade with the old folder's path:

   ```bash
   ./scripts/upgrade-from-claude-extra-mem.sh ~/claude-extra-mem
   ```

   It backs up the database to `~/.extra-memory/backups/before-upgrade.dump`, stops the old containers, starts the new
   ones on the same database volume, and connects your AI tools. It ends with `Done`.

3. Check that old work is found:

   ```bash
   bun cli/main.ts sessions --project '*'
   ```

## On each box

A box keeps working with the old version until you move it. Clone extra-memory there at the same place inside the home
folder as on the host. Then, on the host:

```bash
./box-connect.sh <ssh-host>
```

## Go back

The upgrade deletes nothing. To return to the old version:

```bash
cd ~/extra-memory && docker compose --env-file .secrets.env down
cd ~/claude-extra-mem && docker compose --env-file .secrets.env up -d && bun cli/main.ts install
```

## Clean up later

When all is well for a while, you can delete the old folder and `~/.claude-extra-mem`. **Do not delete the Docker volume
`claude-extra-mem-pg-data`: it holds your memory.** Old backups are in the folder that the old version used.
