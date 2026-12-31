# Supported tools reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

`extra-memory install` knows these tools. Without a name it connects every one it finds.

| Name | Tool | What it changes |
|---|---|---|
| `claude-code` | Claude Code | Hooks in `~/.claude/settings.json`, and `claude mcp add` |
| `codex` | Codex CLI | Hooks in `~/.codex/hooks.json`, and `codex mcp add`, or `~/.codex/config.toml` where that command is missing |
| `gemini` | Gemini CLI | Hooks and MCP server in `~/.gemini/settings.json` |
| `qwen` | Qwen Code | Hooks and MCP server in `~/.qwen/settings.json` |
| `cursor` | Cursor | Hooks in `~/.cursor/hooks.json`, and MCP server in `~/.cursor/mcp.json` |
| `vscode` | VS Code | Hooks in `~/.copilot/hooks/extra-memory.json`, which its Copilot agent shares with Copilot CLI, and `code --add-mcp` |
| `copilot` | GitHub Copilot CLI | Hooks in `~/.copilot/hooks/extra-memory.json`, and MCP server in `~/.copilot/mcp-config.json` |
| `claude-desktop` | Claude Desktop | MCP server in `claude_desktop_config.json`, in `~/Library/Application Support/Claude` on macOS and `~/.config/Claude` on Linux |
| `zed` | Zed | MCP server in `~/.config/zed/settings.json`, which also stores its threads |
| `opencode` | opencode | Plugin in `~/.config/opencode/plugins/extra-memory.js`, and MCP server in `~/.config/opencode/opencode.json` or `opencode.jsonc` |

`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `QWEN_HOME` and `XDG_CONFIG_HOME` are respected. Before a file is changed, the old one is saved
beside it with `.bak-extra-memory` at the end.

## What was tested

Tested on Linux in December 2026. Claude Code, Codex CLI, Copilot CLI, Gemini CLI, opencode, Qwen Code and Zed
ran against a stand-in for their model.

| Tool | Version | Tested | Not tested |
|---|---|---|---|
| Claude Code | 2.1.358 | Install, sessions stored, recall in the model request, a call of the MCP search tool | The hooks in its desktop and editor versions |
| Copilot CLI | 1.0.129 | Install, sessions stored, recall in the model request, a call of the MCP search tool | Subagents: read as its event format describes them |
| Codex CLI | 0.180.0 | Install, sessions stored, recall in the model request, MCP tools offered to the model | The `/hooks` trust screen: the test skipped it |
| Gemini CLI | 0.74.1 | Install, sessions stored, recall in the model request, MCP server connects | A model that calls the MCP tools |
| opencode | 1.19.6 | Install, sessions stored, recall in the model request, a call of the MCP search tool | Its desktop app, and version 2 |
| Qwen Code | 0.35.1 | Install, sessions stored, recall in the model request, a call of the MCP search tool, a session continued by its id | Its editor extensions and its server mode |
| Zed | 1.33.0 | Install, MCP server connects, threads with tool calls stored | Its macOS version, subagents, and a model that calls the MCP tools |
| Claude Desktop | None | The file that `install` writes, against its documentation | The app itself |
| Cursor | None | The files that `install` writes and the hook input, against Cursor's documentation | Cursor itself |
| VS Code | None | The command that `install` runs and the hooks, against VS Code's documentation. The same hooks ran in Copilot CLI | VS Code itself |

If a tool works or fails for you, please open an issue with its version.

## Limits per tool

- **Codex CLI** runs a new or changed hook only after you trust it with `/hooks`. Until then nothing is recalled, and
  sessions are stored only when another tool's hook or `client/ingest.ts` runs.
- **Gemini CLI**: sessions from before the hooks were installed are not stored.
- **VS Code**: its sessions are listed as `copilot`. Sessions of its Claude and Codex agents need the hooks of `claude-code`
  and `codex`. Its older "Local" agent keeps its sessions elsewhere, so they are not stored.
- **Cursor**: tool calls are not stored, and neither are sessions from before the hooks were installed. In some versions
  Cursor drops what a `sessionStart` hook returns, a
  [known bug](https://forum.cursor.com/t/sessionstart-hook-additional-context-is-never-injected-into-agents-initial-system-context/158452).
  The AI can still search through MCP then.
- **opencode** downloads its own plugin package when it first finds a plugin, so its next start can take a minute or two.
  It also reads the recalled text when it makes up the title of a session. Sessions from before the plugin was installed
  are stored when you continue them.
- **Qwen Code**: what its subagents say between their start and their answer is not stored.
- **Zed**: a thread is stored about 2 minutes after its last change, or the next time you open Zed. Zed keeps no time per
  message, so later prompts of a thread get the time of its last change. Threads from before are stored by
  `bun client/ingest.ts --all`. Claude, Codex and other agents that run inside Zed keep their own sessions, so
  they need their own hooks.
- **Other tools without hooks** store only what the AI passes to `remember`.
