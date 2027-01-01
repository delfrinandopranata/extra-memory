# Roadmap

[![Roadmap: in the style of GitHub's public roadmap](https://img.shields.io/badge/roadmap-GitHub_style-0b5fa5)](https://github.com/github/roadmap)
[![Latest release](https://img.shields.io/github/v/release/delfrinandopranata/extra-memory?label=release&color=0b5fa5)](https://github.com/delfrinandopranata/extra-memory/releases/latest)

What may come next for extra-memory, in the style of [GitHub's public roadmap](https://github.com/github/roadmap).
It is not a promise: items can change or go away. Released work is in the [changelog](CHANGELOG.md).

Each item has a phase, an area and a time.

| Phase | Meaning |
|---|---|
| Exploring | An idea. Nobody has decided to build it |
| In design | Decided. How it works is being worked out |
| In progress | Being built |
| Shipped | Released |

## 2027: every tool

| Item | Phase | Area | Time |
|---|---|---|---|
| Tested support for Cursor, VS Code and Claude Desktop, next to Claude Code, Aider, Cline, CodeBuddy Code, Codex, Copilot CLI, Crush, Deep Agents Code, Factory droid, Gemini CLI, goose, gptme, Grok Build, Hermes Agent, Kilo Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Mistral Vibe, nanobot, Nanocoder, Oh My Pi, Open Interpreter, OpenClaw, opencode, OpenHands CLI, Pi, Qwen Code, Xum and Zed | In progress | Clients | Q1 2027 |
| A first-run demo with made-up text, which leaves nothing behind | Shipped | Setup | 2.12.0 |
| Sessions of tools without hooks are stored without asking the AI. Zed is done in 2.15.0, and Xum in 2.89.0 | In progress | Clients | Q2 2027 |
| The MCP release planned for 30 March 2027 | Exploring | MCP | Q2 2027 |
| Connect other machines from a Linux host | Shipped | Setup | 2.8.0 |
| [Draft of a public memory file format](docs/reference/memory-file.md), starting from the export file | Shipped | Data | 2.19.0 |

## 2028 to 2036

| Year | Theme | Goal | Phase |
|---|---|---|---|
| 2028 | Portable memory | Export, import and export again gives the same lines | Shipped in 2.11.1 |
| 2029 | No single host | Any one machine can be lost without losing memory. Another machine can keep a daily copy since 2.38.0 | In progress |
| 2030 | Shared memory | People share one project and keep the others private | Exploring |
| 2031 | Proof | An outside security review has no open serious finding | Exploring |
| 2032 | Ten times the size | 10 million events are searched in under 200 ms on a laptop | Exploring |
| 2033 | Beyond code | Three AI tools that are not for coding are supported. The exports of ChatGPT and Claude are read since 2.36.0, and those of the Gemini app, Grok and DeepSeek since 2.53.0 | Shipped in 2.53.0 |
| 2034 | Stable format | A second, independent program reads and writes the format | Exploring |
| 2035 | Bigger than one person | Someone other than the owner ships a release alone | Exploring |
| 2036 | The next ten years | A session from 2026 is found on a 2036 install | Exploring |

## What does not change

- Your data stays on your machines.
- Capture, recall and search never require an AI model.
- Everything stored can be exported and deleted.
- Every release upgrades the data of every earlier release.

## Suggest something

Open an issue that says what you want to do and why. How it should work can come later.
