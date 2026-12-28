# Fix common problems

Start with `bun cli/main.ts doctor` on the machine that has the problem. On the host, `./status.sh` shows everything on
one screen.

| Problem | What to do |
|---|---|
| `doctor` cannot reach the API on the host | Start the containers: `docker compose --env-file .secrets.env up -d`. Then read `docker logs extra-memory-api`. |
| `doctor` cannot reach the API on a box | Check that the Mac is awake. Run `./status.sh` there and read its tunnels section. |
| `doctor` says the token is refused | Copy `XM_TOKEN` from the host's `.secrets.env` to `token` in `~/.extra-memory/client.json`. For a box, run `./box-connect.sh <ssh-host>` again. |
| A new session shows no context | Run `bun cli/main.ts context` in that folder. If it lists sessions, check the [hooks](../reference/hooks.md). |
| Prompts bring up no past work | Run `doctor`: it names missing hooks. Tools [without hooks](../reference/supported-tools.md) only search when asked. Prompts with fewer than two distinctive words never bring anything up. |
| Codex recalls nothing, and its sessions are missing | Start `codex`, type `/hooks` and trust the extra-memory hooks. |
| A session is missing | Run `bun client/ingest.ts --since-days 1` on the machine that ran it. A `FAIL` line names the file and the reason. |
| An AI tool shows the MCP server as failed | Run `doctor`. The server needs a valid `client.json` to start. |
| A tunnel is down | `launchctl print "gui/$(id -u)/com.extra-memory-tunnel.<host>"`, then read `~/Library/Logs/com.extra-memory-tunnel.<host>.log`. |

## Apply a change to the memory API

After a change in `server/`, rebuild that container:

```bash
docker compose --env-file .secrets.env up -d --build api
```
