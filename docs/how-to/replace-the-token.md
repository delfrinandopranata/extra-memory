# Replace the token

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Whoever has the token can read the whole memory. Use this when someone may know it, or when you lost a machine that was connected.

1. On the host, in the repository:

   ```bash
   bun cli/main.ts setup --new-token
   ```

   The memory restarts with a new token, and the old one stops working at once. If it does not start, the old token comes back.

2. Connect every other machine again: `./box-connect.sh <ssh-host>`. Until then its new sessions wait there. Nothing is lost.
3. Restart the AI tools that are open. Their MCP server still uses the old token.
4. Check each machine: `bun cli/main.ts doctor`.

A lost machine still has what is on its own disk: the session files of its AI tools, and
[daily copies](survive-the-loss-of-the-host.md) if it kept them.

## With Docker

1. Put a new value in `XM_TOKEN` in the host's `.secrets.env`. `openssl rand -hex 32` prints one.
2. Restart the memory: `docker compose --env-file .secrets.env up -d`.
3. Put the same value in `token` in the host's `~/.extra-memory/client.json`.
4. Go on with steps 2 to 4 above.
