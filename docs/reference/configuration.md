# Configuration and files reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

## Docker setup: `.secrets.env`

In the repository on the host only. Mode `600`, ignored by git.

| Key | Used for |
|---|---|
| `PG_PASSWORD` | Postgres user `cm` |
| `XM_TOKEN` | Token of the memory API |
| `XM_BACKUP_DIR` | Optional. Where `backup.sh` keeps backups |
| `XM_BACKUP_KEEP` | Optional. How many backups `backup.sh` keeps. Default 7 |
| `XM_BACKUP_PASSWORD_FILE` | Optional. Full path of the password file with which `backup.sh` encrypts |
| `XM_PG_VOLUME`, `XM_PG_VOLUME_EXTERNAL` | Written by the upgrade from claude-extra-mem: keep using its database volume |

## Client: `~/.extra-memory/`

| File | Content |
|---|---|
| `client.json` | `url` and `token` of the memory API. Mode `600` |
| `ingest-state.json` | How far each transcript has been read, in bytes. Starts again after a restore of the memory |
| `db/` | The built-in database, on the machine that runs it. Only one process can use it |
| `backups/` | Daily backups of the built-in database |
| `copies/` | Daily copies of the memory of another machine, made with `extra-memory copies on` |
| `copies.json` | Says that this machine makes these copies, and the full path of the password file, if any |
| `prices.json` | The prices of AI models, kept by `extra-memory tokens --save` |
| `llxprt/` | Turns of LLxprt Code whose session has not ended yet |
| `outbox/` | Turns of Gemini CLI, Cursor, opencode and Kilo Code that still have to be sent |
| `disconnected.json` | The AI tools whose sessions are not stored on this machine. Made by `uninstall` |
| `recall-off` | While it exists, prompts bring up nothing on this machine. Made by `recall --off` |
| `start` | How many recent sessions a new AI session on this machine gets, 0 for nothing at all. Made by `start <number>` and `start off` |
| `recent.ok` | Start of the last catch-up pass without failures |
| `recent.stamp` | Start of the last catch-up pass |
| `aider.json` | The chat histories of Aider that were found, one for each project. Aider keeps no list of its own |
| `serve-error.json` | The error that stopped the memory on this machine. Removed when it starts again |

If only `~/.claude-extra-mem/`, from before version 2.0.0, holds a `client.json`, that folder is used instead.

## Environment variables

| Variable | Effect |
|---|---|
| `XM_URL` and `XM_TOKEN` | Used instead of `client.json` when both are set. Codex CLI and Gemini CLI do not pass them on to the MCP server |
| `XM_BACKUP_DIR` | Where backups go. Read by `setup`, `serve` and `backup.sh`. For `backup.sh` it can also be set in `.secrets.env`. Default `~/.extra-memory/backups` |
| `XM_BACKUP_KEEP` | How many backups to keep, from 1 to 9999. Read in the same places. Default 7 |
| `XM_BACKUP_PASSWORD_FILE` | Full path of a file with a password of at least 12 characters. Encrypts backups, and files of `export`. Read in the same places, and by `export` and `import` |
| `XM_PORT` | The port of a memory that `setup` creates. Default 37791. The first run writes it to `client.json` |
| `CLAUDE_CONFIG_DIR` | Where the account label is read from (`.claude.json` in that folder), and which Claude Code `install` connects |
| `CODEX_HOME` | Where Codex CLI keeps its hooks and sessions. Default `~/.codex` |
| `INTERPRETER_HOME` | Where Open Interpreter keeps its hooks, settings and sessions. Default `~/.openinterpreter` |
| `COPILOT_HOME` | Where Copilot CLI keeps its hooks and sessions. Default `~/.copilot` |
| `CLINE_DIR`, `CLINE_DATA_DIR`, `CLINE_SESSION_DATA_DIR`, `CLINE_MCP_SETTINGS_PATH` | Where Cline keeps its plugins, and its data, sessions and MCP servers when those are elsewhere. Default `~/.cline` |
| `CODEBUDDY_CONFIG_DIR` | Where CodeBuddy Code keeps its settings and sessions. Default `~/.codebuddy` |
| `CRUSH_GLOBAL_CONFIG`, `CRUSH_GLOBAL_DATA` | Where Crush keeps its settings, and its list of projects. Default `~/.config/crush` and `~/.local/share/crush` |
| `GOOSE_PATH_ROOT` | The folder that holds the `config` and `data` folders of goose. Default: `~/.config/goose` and `~/.local/share/goose` |
| `GPTME_LOGS_HOME` | Where gptme keeps its chats. Default `~/.local/share/gptme/logs`, and on macOS, when that is not there, `~/Library/Application Support/gptme/logs` |
| `OPENHANDS_PERSISTENCE_DIR`, `OPENHANDS_CONVERSATIONS_DIR` | Where the OpenHands CLI keeps its MCP servers and conversations, and its conversations when that is another folder. Default `~/.openhands`. Its hooks are always in `~/.openhands/hooks.json` |
| `FACTORY_HOME_OVERRIDE` | The folder that holds the `.factory` folder of Factory's droid, with its settings and sessions. Default: your home folder |
| `QWEN_HOME`, `QWEN_RUNTIME_DIR` | Where Qwen Code keeps its settings, and its sessions when that is another folder. Default `~/.qwen` |
| `KIMI_CODE_HOME` | Where Kimi Code keeps its settings and sessions. Default `~/.kimi-code` |
| `VIBE_HOME` | Where Mistral Vibe keeps its settings and sessions. Default `~/.vibe` |
| `OPENCLAW_STATE_DIR` | Where OpenClaw keeps its settings and sessions. Default `~/.openclaw`, or `.openclaw` in `OPENCLAW_HOME` |
| `OPENCLAW_CONFIG_PATH` | OpenClaw's settings file, read to see if its plugin was approved. Default `openclaw.json` in that folder |
| `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR` | Where Pi keeps its settings, and its sessions when that is another folder. Default `~/.pi/agent` |
| `PI_CONFIG_DIR` | The name of the folder in your home folder where Oh My Pi keeps its settings and sessions. Default `.omp` |
| `NANOCODER_CONFIG_DIR`, `NANOCODER_DATA_DIR` | Where Nanocoder keeps its settings, and its sessions. Default `~/.config/nanocoder` and `~/.local/share/nanocoder`, and on macOS `~/Library/Preferences/nanocoder` and `~/Library/Application Support/nanocoder`. `sessions.directory` in its settings names another folder for sessions |
| `XUM_ROOT`, `MUX_ROOT` | Where Xum keeps its settings and chats. Default `~/.xum`, or `~/.mux` when only that is there |
| `HERMES_HOME` | Where Hermes Agent keeps its settings and sessions. Default `~/.hermes` |
| `LLXPRT_CONFIG_HOME`, `LLXPRT_LOG_HOME` | Where LLxprt Code keeps its settings, and its sessions when that is another folder. Default `~/.config/llxprt-code` and `~/.local/state/llxprt-code`, and on macOS `~/Library/Preferences/llxprt-code` and `~/Library/Logs/llxprt-code` |
| `MASTRA_APP_DATA_DIR`, `MASTRA_DB_PATH` | Where Mastra Code keeps its chats, and the file itself when it is elsewhere. Default `~/.local/share/mastracode/mastra.db`, and on macOS `~/Library/Application Support/mastracode/mastra.db` |
| `DEEPAGENTS_HOME` | Where Deep Agents Code keeps its settings and chats. Default `~/.deepagents` |
| `GROK_HOME` | Where Grok Build keeps its settings, hooks and sessions. Default `~/.grok` |
| `LETTA_CONFIG_DIR`, `LETTA_MODS_DIR`, `LETTA_LOCAL_BACKEND_DIR` | Where Letta Code keeps its settings, and its mods and conversations when those are in other folders. Default `~/.letta` |
| `XDG_DATA_HOME` | Where Zed and Mastra Code keep their chats on Linux, and gptme on every system. Default `~/.local/share` |

## Ports

All of them are open on `127.0.0.1` only.

| Port | Service |
|---|---|
| 37791 | Memory API |
| 5442 | Postgres, only with Docker |

## Limits on stored text

| Kind | Stored up to |
|---|---|
| Prompt | 20,000 characters |
| Reply | 8,000 characters |
| Input of a tool that changes files | 20,000 characters |
| Input of any other tool | 1,500 characters |
| Subagent text | 8,000 characters |
