# extra-memory

[![Checks on main](https://img.shields.io/github/actions/workflow/status/delfrinandopranata/extra-memory/check.yml?branch=main&label=checks)](https://github.com/delfrinandopranata/extra-memory/actions/workflows/check.yml?query=branch%3Amain)
[![Latest release](https://img.shields.io/github/v/release/delfrinandopranata/extra-memory?label=release&color=0b5fa5)](https://github.com/delfrinandopranata/extra-memory/releases/latest)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-0b5fa5)](LICENSE)
[![Needs Bun 1.4 or later](https://img.shields.io/badge/Bun-1.4_or_later-0b5fa5)](https://bun.sh)
[![Runs on macOS and Linux](https://img.shields.io/badge/runs_on-macOS_and_Linux-0b5fa5)](docs/tutorials/first-machine.md)
[![Works as an MCP server](https://img.shields.io/badge/MCP-server-0b5fa5)](docs/reference/mcp-tools.md)
[![Documentation: Diátaxis](https://img.shields.io/badge/docs-Di%C3%A1taxis-0b5fa5)](docs/README.md)
[![Roadmap: public](https://img.shields.io/badge/roadmap-public-0b5fa5)](ROADMAP.md)
[![Conduct: Contributor Covenant 3.0](https://img.shields.io/badge/conduct-Contributor_Covenant_3.0-0b5fa5)](CODE_OF_CONDUCT.md)

One memory for all your AI coding tools, on your own machine.

extra-memory stores your AI sessions in one database that you run. A later session can search them, in any
connected tool and on any connected machine. What you worked out in Codex yesterday, Claude Code knows today. It never
calls a model, so it costs no tokens to store or search, and it sends nothing to third-party services.

- **Capture:** prompts, replies and tool calls are stored as they are. Nothing is stored twice.
- **Recall:** a new session starts with the project's recent work, and each prompt brings up matching past sessions.
- **Search:** from your AI tool through [MCP](https://modelcontextprotocol.io), from a terminal with the
  `extra-memory` command, or in your browser with `extra-memory browse`.
- **To-do lists:** lists that outlive a session and are shared by every tool and machine.

## Which AI tools work

| Tool | Search and lists (MCP) | Recall without asking | Sessions stored without asking |
|---|---|---|---|
| Claude Code | Yes | Yes | Yes, with tool calls |
| Codex CLI | Yes | Yes, after you trust the hooks | Yes, with tool calls |
| Open Interpreter | Yes | Yes, after you trust the hooks | Yes, with tool calls |
| GitHub Copilot CLI | Yes | Yes | Yes, with tool calls |
| opencode | Yes | Yes | Yes, with tool calls |
| Kilo Code | Yes | Yes | Yes, with tool calls |
| Gemini CLI | Yes | Yes | Yes, with tool calls |
| Cline | Yes | Yes | Yes, with tool calls |
| Qwen Code | Yes | Yes | Yes, with tool calls |
| CodeBuddy Code | Yes | Yes | Yes, with tool calls |
| Factory droid | Yes | Yes | Yes, with tool calls |
| Kimi Code | Yes | Yes | Yes, with tool calls |
| Mistral Vibe | Yes | Yes | Yes, with tool calls |
| OpenClaw | Yes | In its terminal and Control UI | What you typed, with the answers and tool calls |
| Pi | Yes | Yes | Yes, with tool calls |
| Oh My Pi | Yes | Yes | Yes, with tool calls |
| Letta Code | Yes | Yes | Yes, with tool calls |
| Nanocoder | Yes | Yes | Yes, with tool calls |
| LLxprt Code | Yes | Yes | Yes, with tool calls |
| Mastra Code | Yes | Yes | Yes, with tool calls |
| Deep Agents Code | Yes | Yes | Yes, with tool calls |
| gptme | Yes | Yes | Yes, with tool calls |
| Hermes Agent | Yes | Yes | Yes, with tool calls |
| Grok Build | Yes | With the first tool call of an answer | Yes, with tool calls |
| Cursor | Yes | At the start of a session | Yes, prompts and replies |
| VS Code, with its Copilot agent | Yes | Yes, not tried in VS Code yet | Yes, not tried in VS Code yet |
| OpenHands CLI | Yes | Yes | Yes, with tool calls |
| Aider | Yes | No: it has no hook for it | No: it cannot use MCP servers, but `/run extra-memory search` works |
| Crush | Yes | No: its hooks cannot add text to a prompt | Yes, with tool calls |
| nanobot | Yes | No: a skill tells the AI to search first | Yes, with tool calls |
| goose | Yes | No: the AI is told to search first | Yes, with tool calls |
| Xum (Mux before) | Yes | No: the AI is told to search | Yes, when it looks for the tools |
| Zed | Yes | No: the AI is told to search first | Yes, with tool calls |
| Claude Desktop | Yes | No | No: the AI is asked to store results with the `remember` tool |
| Any other tool that runs local MCP servers | Yes, [added by hand](docs/how-to/connect-an-ai-tool.md#connect-another-tool) | No | No: as above |

[What was tested](docs/reference/supported-tools.md) lists the versions, and what has not been tried yet.

## Start here

To look first, [try the demo](docs/tutorials/try-the-demo.md): it uses made-up text, sets nothing up and cleans up after itself.

You need macOS or Linux, and [Bun](https://bun.sh) 1.4 or later. This starts the memory and connects your AI tools:

```bash
git clone https://github.com/delfrinandopranata/extra-memory ~/extra-memory
cd ~/extra-memory
bun cli/main.ts setup
```

[Set up your first machine](docs/tutorials/first-machine.md) goes through it step by step. Other machines can then
[connect to it](docs/how-to/connect-a-box.md).

```bash
bun cli/main.ts doctor                 # is memory reachable?
bun cli/main.ts search tunnel timeout  # search past work
bun cli/main.ts update                 # get the newest version
```

If you use claude-extra-mem, the earlier name of this project, [upgrade](docs/how-to/upgrade-from-claude-extra-mem.md)
and keep your memory.

## Documentation

| If you want to | Read |
|---|---|
| Learn by setting it up once | [Tutorial: set up your first machine](docs/tutorials/first-machine.md) |
| Get one job done | [How-to guides](docs/README.md#how-to-guides) |
| Look up a command, tool, setting or table | [Reference](docs/README.md#reference) |
| Understand how and why it works | [Explanation](docs/README.md#explanation) |

## Project

- [Roadmap](ROADMAP.md) and [changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md)
- [Policies](policies/README.md): privacy, security and accessibility

## License

extra-memory has the [Apache License 2.0](LICENSE). Two parts are adapted from others and keep their own license:
the [policies](policies/README.md) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and the
[code of conduct](CODE_OF_CONDUCT.md) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).
