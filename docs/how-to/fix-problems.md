# Fix common problems

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Start with `bun cli/main.ts doctor` on the machine that has the problem. `doctor --fix` repairs missing hooks and waiting sessions. With Docker, `./status.sh` on the host shows
everything on one screen.

| Problem | What to do |
|---|---|
| `doctor` cannot reach the API on the host | It names the error that stopped the memory, if there was one. Run `bun cli/main.ts setup` again. Then read the log: `~/Library/Logs/com.extra-memory.server.log` on a Mac, `journalctl --user -u extra-memory` on Linux. |
| `doctor` or that log says the database can't be opened | [Restore the newest backup](back-up-and-restore.md#restore-a-damaged-database). |
| `doctor` cannot reach the API, with Docker | Start the containers: `docker compose --env-file .secrets.env up -d`. Then read `docker logs extra-memory-api`. |
| `doctor` cannot reach the API on a box | Check that the host is awake. Run `./box-connect.sh <ssh-host>` there again. |
| `doctor` says the token is refused | With Docker, copy `XM_TOKEN` from the host's `.secrets.env` to `token` in `~/.extra-memory/client.json`. For a box, run `./box-connect.sh <ssh-host>` again. |
| A prompt brings up nothing, or the wrong sessions | Run `bun cli/main.ts recall <prompt>` in that folder. It shows the words that are searched for, and says when this is off. |
| A new session shows no context | Run `bun cli/main.ts context` in that folder. If it lists sessions, check the [hooks](../reference/hooks.md). |
| Prompts bring up no past work | Run `doctor`: it names missing hooks. Tools [without hooks](../reference/supported-tools.md) only search when asked. Prompts with fewer than two distinctive words never bring anything up. |
| Codex recalls nothing, and its sessions are missing or come late | Start `codex`, type `/hooks` and trust the extra-memory hooks. Without them, its sessions are only stored when another tool, such as Claude Code, finishes a turn on that machine. |
| A session is missing | Run `doctor`: it says whether sessions wait to be stored. Then run `bun client/ingest.ts --since-days 1` on the machine that ran it. A `FAIL` line names the file and the reason. |
| An AI tool shows the MCP server as failed | Run `doctor`. The server needs a valid `client.json` to start. |
| `update` hangs at the Docker build | From 2.27.0 on, `update` goes on by itself when Docker's password helper hangs. For an older version, or another cause: stop it with Control+C, restart Docker, and run `bun cli/main.ts update` again. |
| A tunnel is down | `launchctl print "gui/$(id -u)/com.extra-memory-tunnel.<host>"`, then read `~/Library/Logs/com.extra-memory-tunnel.<host>.log`. |

## Apply a change to the memory API

After a change in `server/`, run `bun cli/main.ts setup` again. With Docker, rebuild that container:

```bash
docker compose --env-file .secrets.env up -d --build api
```
