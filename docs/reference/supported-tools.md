# Supported tools reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

`extra-memory install` knows these tools. Without a name it connects every one it finds.

| Name | Tool | What it changes |
|---|---|---|
| `claude-code` | Claude Code | Hooks in `~/.claude/settings.json`, and `claude mcp add` |
| `codex` | Codex CLI | Hooks in `~/.codex/hooks.json`, and `codex mcp add`, or `~/.codex/config.toml` where that command is missing |
| `interpreter` | Open Interpreter | Hooks in `~/.openinterpreter/hooks.json`, and MCP server in `~/.openinterpreter/config.toml` |
| `gemini` | Gemini CLI | Hooks and MCP server in `~/.gemini/settings.json` |
| `cline` | Cline | Plugin in `~/.cline/plugins/extra-memory.js`, and MCP server in `~/.cline/data/settings/cline_mcp_settings.json` |
| `codebuddy` | CodeBuddy Code | Hooks in `~/.codebuddy/settings.json`, and MCP server in `~/.codebuddy/.mcp.json` |
| `droid` | Factory droid | Hooks in `~/.factory/settings.json`, and MCP server in `~/.factory/mcp.json` |
| `aider` | Aider | Command in `~/.aider.conf.yml` that Aider runs when an answer is there |
| `crush` | Crush | Hook and MCP server in `~/.config/crush/crush.json` |
| `goose` | goose | Hooks in `~/.agents/plugins/extra-memory/`, and MCP server in `~/.config/goose/config.yaml` |
| `gptme` | gptme | Plugin in `~/.config/gptme/plugins/extra_memory/`, and its folder and the MCP server in `~/.config/gptme/config.toml` |
| `openhands` | OpenHands CLI | Hooks in `~/.openhands/hooks.json`, and MCP server in `~/.openhands/mcp.json` |
| `qwen` | Qwen Code | Hooks and MCP server in `~/.qwen/settings.json` |
| `kimi` | Kimi Code | Hooks in `~/.kimi-code/config.toml`, and MCP server in `~/.kimi-code/mcp.json` |
| `vibe` | Mistral Vibe | Hooks in `~/.vibe/hooks.toml`, and `vibe mcp add` |
| `openclaw` | OpenClaw | Plugin in `~/.extra-memory/openclaw-plugin`, which you approve in OpenClaw, and `openclaw mcp add` |
| `pi` | Pi | Extension in `~/.pi/agent/extensions/extra-memory.js`, and MCP server in `~/.pi/agent/mcp.json` |
| `omp` | Oh My Pi | Extension in `~/.omp/agent/extensions/extra-memory.js`, and MCP server in `~/.omp/agent/mcp.json` |
| `letta` | Letta Code | Mod in `~/.letta/mods/extra-memory.js`, which also offers the search tools |
| `grok-build` | Grok Build | Hooks in `~/.grok/hooks/extra-memory.json`, and MCP server in `~/.grok/config.toml` |
| `nanocoder` | Nanocoder | Hooks in `~/.config/nanocoder/agents.config.json`, and MCP server in `~/.config/nanocoder/.mcp.json`. On macOS in `~/Library/Preferences/nanocoder` |
| `llxprt` | LLxprt Code | Hooks, the switch for hooks and MCP server in `~/.config/llxprt-code/settings.json`, on macOS in `~/Library/Preferences/llxprt-code/settings.json` |
| `mastracode` | Mastra Code | Plugin in `~/.mastracode/plugins/extra-memory/`, its entry in `~/.mastracode/plugins/plugins.json`, and MCP server in `~/.mastracode/mcp.json` |
| `deepagents` | Deep Agents Code (`dcode`) | Hooks in `~/.deepagents/hooks.json`, and MCP server in `~/.deepagents/.mcp.json` |
| `nanobot` | nanobot | MCP server in `~/.nanobot/config.json`, and a skill in `~/.nanobot/workspace/skills/extra-memory/` |
| `hermes` | Hermes Agent | Hooks and MCP server in `~/.hermes/config.yaml` |
| `cursor` | Cursor | Hooks in `~/.cursor/hooks.json`, and MCP server in `~/.cursor/mcp.json` |
| `vscode` | VS Code | Hooks in `~/.copilot/hooks/extra-memory.json`, which its Copilot agent shares with Copilot CLI, and `code --add-mcp` |
| `copilot` | GitHub Copilot CLI | Hooks in `~/.copilot/hooks/extra-memory.json`, and MCP server in `~/.copilot/mcp-config.json` |
| `claude-desktop` | Claude Desktop | MCP server in `claude_desktop_config.json`, in `~/Library/Application Support/Claude` on macOS and `~/.config/Claude` on Linux |
| `xum` | Xum, called Mux before | MCP server in `~/.xum/mcp.jsonc`, which also stores its chats |
| `zed` | Zed | MCP server in `~/.config/zed/settings.json`, which also stores its threads |
| `opencode` | opencode | Plugin in `~/.config/opencode/plugins/extra-memory.js`, and MCP server in `~/.config/opencode/opencode.json` or `opencode.jsonc` |
| `kilo` | Kilo Code | Plugin in `~/.config/kilo/plugins/extra-memory.js`, and MCP server in `~/.config/kilo/kilo.json` or `kilo.jsonc` |

`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `INTERPRETER_HOME`, `COPILOT_HOME`, `CLINE_DIR`, `CODEBUDDY_CONFIG_DIR`, `CRUSH_GLOBAL_CONFIG`, `FACTORY_HOME_OVERRIDE`, `GOOSE_PATH_ROOT`, `OPENHANDS_PERSISTENCE_DIR`, `QWEN_HOME`, `KIMI_CODE_HOME`, `VIBE_HOME`, `OPENCLAW_STATE_DIR`, `PI_CODING_AGENT_DIR`, `PI_CONFIG_DIR`, `LETTA_CONFIG_DIR`, `LETTA_MODS_DIR`, `GROK_HOME`, `HERMES_HOME`, `LLXPRT_CONFIG_HOME`, `NANOCODER_CONFIG_DIR`, `XUM_ROOT`, `MUX_ROOT` and `XDG_CONFIG_HOME` are respected. Before a file is changed, the old one is saved
beside it with `.bak-extra-memory` at the end.

## What was tested

Tested on Linux in December 2026. Aider, Claude Code, Cline, CodeBuddy Code, Codex CLI, Copilot CLI, Crush, Deep Agents Code, Factory droid, Gemini CLI, goose, gptme, Grok Build, Hermes Agent, Kilo Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Mistral Vibe, nanobot, Nanocoder, Oh My Pi, OpenClaw, opencode, OpenHands CLI, Pi,
Qwen Code, Xum and Zed ran against a stand-in for their model. Open Interpreter was not run itself: Codex CLI ran in its folder.

| Tool | Version | Tested | Not tested |
|---|---|---|---|
| Claude Code | 2.1.358 | Install, sessions stored, recall in the model request, a call of the MCP search tool | The hooks in its desktop and editor versions |
| Copilot CLI | 1.0.129 | Install, sessions stored, recall in the model request, a call of the MCP search tool | Subagents: read as its event format describes them |
| Codex CLI | 0.180.0 | Install, sessions stored, recall in the model request, MCP tools offered to the model | The `/hooks` trust screen: the test skipped it |
| Open Interpreter | Source of 14 December 2026 | With Codex CLI 0.180.0 in the folder of Open Interpreter: install, sessions stored, recall in the model request, a call of the MCP search tool | The program itself, its harnesses other than the one of Codex, and its desktop app |
| Gemini CLI | 0.74.1 | Install, sessions stored, recall in the model request, MCP server connects | A model that calls the MCP tools |
| opencode | 1.19.6 | Install, sessions stored, recall in the model request, a call of the MCP search tool | Its desktop app, and version 2 |
| Kilo Code | 7.11.3 | Install, also into a settings file with comments, sessions stored, recall in the model request, a call of the MCP search tool, subagents, a session continued with `--session` | Its extensions for VS Code and JetBrains |
| Cline | 3.0.77 | Install, sessions stored, with and without `--act`, also from before the install, recall in the model request, a call of the MCP search tool, subagents, a session continued with `--id` | Its extensions for VS Code and JetBrains, its messenger chats and scheduled runs |
| CodeBuddy Code | 2.192.0 | Install, sessions stored, also from before the install, recall in the model request, a call of the MCP search tool, subagents, a session continued with `--resume` | Its editor extensions, its web interface and its connected chats |
| Factory droid | 1.44.1 | Install, sessions stored from `droid exec`, also from before the install, recall in the model request, a call of the MCP search tool, a session continued with `--session-id` | Its terminal interface and desktop app, shared sessions, and real subagents, which need a Factory login: only a session started with the same mark |
| Aider | 0.86.2 | Install, chats stored from its terminal interface, also from a folder inside the repository, questions with `/ask` and `/architect`, an edit, commands with `/run`, a search with `/run extra-memory search`, uninstall. A run with `--message`, stored by hand | macOS, a real model, its browser interface, and use from scripts |
| Crush | 1.2.1 | Install, sessions stored from `crush run`, also from before the install, a call of the MCP search tool, subagents, a session continued with `--session` | Its terminal interface, its server mode, and sessions that a webhook starts |
| goose | 1.64.0 | Install, sessions stored from `goose run`, also from before the install, a call of the MCP search tool, subagents, a session continued with `--resume` | Its interactive terminal session and its desktop app |
| gptme | 0.41.3 | With a stand-in model: install, chats stored from its terminal interface and from `gptme -n`, also from before the install, a copied chat (`/fork`), a subagent, recall in the model request, a call of the MCP search tool, a chat continued with `gptme --name`, uninstall | macOS, a real model, its web interface, and subagents that run in a process of their own |
| OpenHands CLI | 1.16.0 | Install, conversations stored from `openhands --headless`, recall in the model request, a call of the MCP search tool, subagents, a conversation continued with `--resume` | Its terminal and web interfaces, and the OpenHands app |
| Qwen Code | 0.35.1 | Install, sessions stored, recall in the model request, a call of the MCP search tool, subagents, a session continued with `resume` | Its editor extensions and its server mode |
| Kimi Code | 2.12.0 | Install, sessions stored, recall in the model request, a call of the MCP search tool, subagents, a session continued with `resume` | Its editor and web versions, forks, and skills typed as commands: read as its source writes them |
| Mistral Vibe | 3.2.10 | Install, sessions stored, also of `vibe -p` and from before the install, recall in the model request, a call of the MCP search tool, subagents, skills, commands typed with `!`, a session continued with `vibe --resume` | Its editor versions and forks |
| OpenClaw | 2026.12.25 | Install, approval of the plugin, sessions stored from `openclaw agent`, with and without the Gateway, and from the Gateway's `chat.send`, also from before the install, recall in the model request, none in a group or a scheduled run, a call of the MCP search tool | Real chat channels, its apps, and a Gateway with several people |
| Pi | 1.12.0 | Install, sessions stored, also of `pi -p`, recall in the model request, a call of the MCP search tool, forks, a session continued with `resume` | Programs that build on its SDK |
| Oh My Pi | 19.9.1 | Install, sessions stored from `omp -p`, also from before the install, recall in the model request, a call of the MCP search tool, subagents, a session continued with `--resume` | Its terminal interface, its desktop and editor versions |
| Letta Code | 0.34.135 | With agents on this machine: install, conversations stored from `letta -p`, also from before the install, recall in the model request, a call of the search tool, a conversation continued with `--conv` | Agents in Letta Cloud, its terminal interface, its desktop app |
| Grok Build | 1.0.122 | With a stand-in model: install, sessions stored from `grok -p`, with subagents, recall in the model request, a call of the search tool, a session continued with `-c` | Its terminal interface, a real model, a login |
| Nanocoder | 1.33.0 | With a stand-in model: install, sessions stored from its terminal interface and from `nanocoder run --save-session`, one that `/compact` shortened, recall in the model request, a call of the search tool, a session continued with `--resume` | macOS, a real model, its editor extensions, forks: read as its source writes them |
| LLxprt Code | 0.11.0 | With a stand-in model: install, sessions stored from its terminal interface, also from before the install, one-off runs, one that went on with a session, recall in the model request, a call of the MCP search tool, uninstall | macOS, a real model, its subagents, versions before 0.11, which keep their files in `~/.llxprt` |
| Mastra Code | 0.52.3 | With a stand-in model: install, chats stored from its terminal interface and from `mastracode --prompt`, also from before the install, a copied chat, a subagent that gets a copy of the chat, recall in the model request, a call of the MCP search tool, a chat continued with `mastracode resume`, uninstall | macOS, a real model, its use in editors, branched chats, and chats that it keeps in Turso or PostgreSQL |
| Deep Agents Code | 0.1.88 | With a stand-in model: install, chats stored from its terminal interface and from `dcode -n`, also from before the install, a subagent, recall in the model request, a call of the MCP search tool, a chat continued with `dcode -r`, uninstall | macOS, a real model, its use in editors, and its sandboxes |
| nanobot | 0.5.1 | With a stand-in model: install, chats stored from its terminal interface and from `nanobot agent -m`, also from before the install, a subagent, the skill in the model request, a call of the MCP search tool, a chat continued with `nanobot agent -s`, uninstall | macOS, a real model, its web interface, its gateway and messengers, and copied chats |
| Hermes Agent | 0.19.0 | With a stand-in model: install, the question whether its hooks may run, sessions stored from its terminal interface and from `hermes -z`, also from before the install, one that `/compress` shortened, one that `/branch` split, recall in the model request, a call of the search tool, subagents, a session continued with `hermes chat --resume` | macOS, a real model, its desktop app, its editor version, profiles and messengers: read as its source writes them |
| Xum | 0.32.5 | Its server on Linux: install, chats stored, with tool calls and a subagent, a call of the search tool | Its windows, a real model, chats on other machines, a chat that Xum shortened |
| Zed | 1.33.0 | Install, MCP server connects, threads with tool calls stored | Its macOS version, subagents, and a model that calls the MCP tools |
| Claude Desktop | None | The file that `install` writes, against its documentation | The app itself |
| Cursor | None | The files that `install` writes and the hook input, against Cursor's documentation | Cursor itself |
| VS Code | None | The command that `install` runs and the hooks, against VS Code's documentation. The same hooks ran in Copilot CLI | VS Code itself |

If a tool works or fails for you, please open an issue with its version.

## Limits per tool

- **Codex CLI** runs a new or changed hook only after you trust it with `/hooks`. Until then nothing is recalled, and
  sessions are stored only when another tool's hook or `client/ingest.ts` runs.
- **Gemini CLI**: sessions from before the hooks were installed are not stored.
- **Cline**: chats that it answers in a messenger such as Telegram, and scheduled runs, are not stored and get no past work. The
  AI can still search through MCP there. Tasks that older versions of its VS Code extension keep in VS Code's own folder are not
  stored.
- **CodeBuddy Code**: a message that comes in from a connected chat such as WeCom or WeChat is not stored and brings up no past
  work, but the answer is stored. A new session gets the project's recent work also when its first message comes from such a
  chat, so do not connect a chat with other people to a project whose past work they should not see.
- **Aider** gets no past work by itself: it has no hook for that and cannot use MCP servers. To bring some up, type
  `/run extra-memory search "words"` in Aider and add the output to the chat. A chat is stored after each answer, when Aider waits
  for you again. A run with `--message` ends before that, so it is stored at the next hook of any tool, if Aider was used in that
  project before in its terminal interface. Otherwise run `bun client/ingest.ts --own <project>/.aider.chat.history.md` once. This
  also brings in a project's chats from before the install. Aider writes no time for answers, so they get that of the prompt. A history file with another
  name, set with `chat-history-file`, is not read. `install` stops when you have notifications of your own, and says how to keep both.
- **Crush** gets no past work by itself: its hooks cannot add text to a prompt, and it does not pass on what the MCP server says
  about when to search. To have the AI search first, write that in `~/.config/crush/CRUSH.md`. Sessions that a webhook or a chat
  starts are not stored.
- **goose** gets no past work by itself: its hooks cannot add text to a prompt. The MCP server tells the AI to search first.
  Chats that goose answers through a gateway, such as Telegram, and runs with `--no-session` are not stored. When goose runs
  Claude Code, Codex or another agent as its provider, that agent can store the same work a second time through its own hooks.
- **nanobot** gets no past work by itself: it has no hook for it. A skill that is always on tells the AI to search first. While nanobot runs,
  the MCP server stores its chats about once a minute, so what you end with `/new` within that minute can be lost. A run of
  `nanobot agent -m` is stored at the next finished turn of any tool with hooks. Only your chats on this machine are stored, not those in Telegram
  or another messenger. nanobot also answers other people there, and the AI can search the memory in every chat: the skill asks it not to do
  that with other people, but nothing enforces this.
- **gptme** starts no MCP server until `enabled = true` stands under `[mcp]` in its settings, so `install` adds that. Other servers that
  you listed there without it start from then on too. When you have set it to `false`, it stays so, and the AI gets no search tools. Of a
  branch of a chat, only the main one is stored.
- **OpenHands CLI**: a project with its own `.openhands/hooks.json` replaces your hooks there, so nothing is recalled in it, and
  its conversations are stored at the next finished turn of any tool with hooks. A conversation in OpenHands Cloud is not stored.
- **Factory droid**: a subagent's work is stored at the next finished turn of any tool with hooks. In a session that you share
  with other people, their messages are stored as yours, and past work that is recalled there can reach them.
- **Kimi Code** runs no `Stop` hook for a one-off prompt (`kimi -p`), so such a session is stored at the start of the next Kimi
  Code session, or at the next finished turn of any tool with hooks. The older kimi-cli, which keeps its files in `~/.kimi`, is
  not supported. Commands that you run yourself with `!` are not stored.
- **Mistral Vibe** shows the past work that it gets as a notice below your prompt. Sessions of older versions, in folders named
  `session_*`, are not stored, and neither is a folder that `session_logging.save_dir` names, except while the hooks run.
- **OpenClaw** stores nothing and recalls nothing until you approve its plugin with the command that `install` shows. A message
  counts as yours when OpenClaw marks you as its owner. Messages of other people, scheduled runs and subagents are not stored,
  nor are messages from before OpenClaw kept that mark or those that it moved to its archive. In a chat channel nothing is
  recalled by itself, but the AI can still search through MCP there: OpenClaw's own settings decide who may use its tools. On a
  Gateway where several people sign in, recall reaches everyone who uses the Control UI, so do not connect one that you share.
- **Pi** keeps no session file with `--no-session`, so nothing is stored then. A session folder that is set in its `settings.json`
  is read only while the extension runs: for older sessions there, set `PI_CODING_AGENT_SESSION_DIR` for `bun client/ingest.ts --all`.
  Commands that you run yourself with `!` are not stored.
- **Oh My Pi**: `install` connects the default profile only. Sessions of other profiles, and sessions in folders of `XDG_DATA_HOME`,
  are not stored. When `PI_CODING_AGENT_DIR` is set, `install` still uses `~/.omp`, so unset it for Oh My Pi. With `--no-session`
  nothing is stored.
- **Grok Build** passes on what a hook says only with a tool call. So the project's recent work and what your prompt brings up
  reach the AI with the first tool call of its answer, and an answer without one gets neither. The MCP server tells the AI to
  search first. Grok Build runs hooks only in folders that you trust. It also runs the hooks of Claude Code, and those of
  extra-memory do nothing there, so add its own with `install grok-build`. Chats of the Grok app are
  [imported](../how-to/add-chatgpt-and-claude-chats.md), with the name `grok`.
- **LLxprt Code** needs version 0.11 or later. Of a one-off run only the prompt and the reply are stored, without tool calls,
  because LLxprt keeps no file of it. A one-off run that is killed is not stored.
- **Mastra Code**: only chats in its own database on this machine are stored. When you set it to Turso or PostgreSQL, nothing is
  stored, but past work is still recalled. Of a subagent that does not get a copy of the chat, its task and its type are stored.
- **Deep Agents Code** goes on with a chat only in the way in which it began: one from its terminal interface there, and one from
  `dcode -n` only with `dcode -r <session-id> -n`, so the command of `resume` does not open the second kind.
- **Hermes Agent** runs the hooks only after you allow them, which it asks when you start it in a terminal. Until then nothing is
  recalled, and sessions are stored only when another tool's hook or `client/ingest.ts` runs. Chats in Telegram, Slack and other
  messengers, scheduled runs and those of other programs are not stored and get no past work, but the AI can still search through
  MCP there. `install` connects the default profile. To connect another one, set `HERMES_HOME` to its folder. Sessions of every
  profile are stored.
- **Letta Code** keeps MCP servers for each agent apart, so the mod offers the search tools itself, as `extra_memory_search` and so on.
  Letta asks you before an agent uses the two that change something. Conversations with agents in Letta Cloud are stored from the
  install on, because this machine has no file of them. What a subagent does is not stored, only its task and the answer to you.
  A message from Slack, Telegram or another channel gets no past work, because the answer could reach someone else. After
  `letta --no-mods` nothing is recalled.
- **Open Interpreter** is a fork of Codex CLI, so the same goes for its hooks: trust them with `/hooks`. The first Python version of
  Open Interpreter is another program and is not supported.
- **VS Code**: its sessions are listed as `copilot`. Sessions of its Claude and Codex agents need the hooks of `claude-code`
  and `codex`. Its older "Local" agent keeps its sessions elsewhere, so they are not stored.
- **Cursor**: tool calls are not stored, and neither are sessions from before the hooks were installed. In some versions
  Cursor drops what a `sessionStart` hook returns, a
  [known bug](https://forum.cursor.com/t/sessionstart-hook-additional-context-is-never-injected-into-agents-initial-system-context/158452).
  The AI can still search through MCP then.
- **opencode** and **Kilo Code**, which is built on it, download a plugin package when they first find a plugin, so their next
  start can take a minute or two. They also read the recalled text when they make up the title of a session. Sessions from
  before the plugin was installed are stored when you continue them.
- **Nanocoder**: a session is stored every minute while Nanocoder is open, and when it closes. Its messages have no time, so they get
  that of the save in which they are first seen. `nanocoder run` keeps a session only with `--save-session`, `--continue` or
  `--resume`. Nanocoder takes the title of a session from the first line of its first message, so a session that began with
  recalled text is called `<hook-context>` in its own list: `/rename` gives it a name. A project that has hooks in an
  `agents.config.json` of its own uses only those. Nanocoder deletes sessions after 30 days and keeps at most 100. What is stored
  here stays.
- **Xum**: a chat is stored about a minute after each answer, or the next time you send a message in Xum. Its MCP server runs
  only while a chat is in use. A chat belongs to the project itself, and not to the copy of it that Xum works in. Xum offers the
  tools of MCP servers only after the AI looks for them, and passes on nothing at the start of a chat. To have the AI search
  first, say so in `~/.xum/AGENTS.md`. A one-off `xum run` keeps no chat, so it is not stored. Chats from before are stored by
  `bun client/ingest.ts --all`.
- **Zed**: a thread is stored about 2 minutes after its last change, or the next time you open Zed. Zed keeps no time per
  message, so later prompts of a thread get the time of its last change. Threads from before are stored by
  `bun client/ingest.ts --all`. Claude, Codex and other agents that run inside Zed keep their own sessions, so
  they need their own hooks.
- **Other tools without hooks** store only what the AI passes to `remember`.
