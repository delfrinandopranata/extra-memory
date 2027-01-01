# How extra-memory works

[![Documentation type: explanation](https://img.shields.io/badge/docs-explanation-0b5fa5)](https://diataxis.fr/explanation/)

## The parts

One machine, the host, runs the memory: a database, and the memory API in front of it. Normally both are one process, with
Postgres built in. With Docker they are two containers. Every machine, the host included, runs the same small client: the
hooks and the MCP server. Other machines are called boxes, and the host is a Mac or a Linux machine.

```text
  Host                                            Linux box (any number)
 +------------------------------------+         +---------------------------+
 | AI tools                           |         | AI tools                  |
 |   hooks, MCP server                |         |   hooks, MCP server       |
 |        |                           |         |        |                  |
 |        v 127.0.0.1:37791           |  ssh -R |        v 127.0.0.1:37791  |
 | memory API  <--------------------------------------- |                  |
 |        |                           |         +---------------------------+
 |        v                           |
 | Postgres                           |
 +------------------------------------+
```

The diagram in words: on each machine, the hooks and the MCP server talk to port 37791 on that same machine. On the
host, that port is the memory API. On a box, it is the end of an SSH tunnel that leads to the memory API on the host.
Only the memory API talks to Postgres.

## Capture reads transcripts, not the conversation

Claude Code, Codex CLI, Open Interpreter, Copilot CLI, Qwen Code, Kimi Code, Mistral Vibe, Aider, Cline, CodeBuddy Code, Factory droid, OpenHands CLI, Letta Code, LLxprt Code, gptme, Grok Build, Nanocoder, Pi and Oh My Pi already write every session to files on your disk, and OpenClaw, Crush, goose, Hermes Agent, nanobot, Deep Agents Code and Mastra Code to a database. extra-memory reads those files instead of
watching the session. That has three effects:

- It needs no AI. Text is stored as it is, only shortened when it is very long.
- It cannot slow a session down. The Stop hook starts the reading in a separate process and returns.
- It can always catch up. Every line gets a fixed id, so reading a file twice, or reading a synced copy of it on another
  machine, stores nothing twice.

Tool results, thinking and text that the tool itself adds are left out. They are large and rarely worth finding again.

Each run also reads every transcript that changed since the last run without failures. This picks up subagents,
sessions without hooks, and whatever could not be sent while the host was asleep.

Gemini CLI and Cursor hand the prompt and the reply to their hooks (tool calls of Gemini CLI come from its session file), and opencode and Kilo Code hand their messages to a plugin, so they are taken from
there. They wait in a small folder until the
API has them. LLxprt Code keeps no file of a one-off run such as `llxprt "fix the test"`, so its hooks keep the prompt and the reply
in the same way, and send them when the run ends.

Zed has no hooks, but keeps its threads in a database on your disk. The MCP server that Zed starts reads them about 2
minutes after a thread stops changing. An answer that is still being written waits for the next look. Xum is read in the same way, from the files of its chats.

Other tools offer neither files that can be read safely nor hooks. For them, the MCP server asks the AI to store its
results with the `remember` tool. This depends on the AI doing so.

## Recall happens twice

When a session starts, it gets what you [pinned](../how-to/keep-something-in-view.md), the project's recent sessions and open lists. This answers "where were we?".

On each prompt, the hook looks for past sessions that share several of its distinctive words. This answers "have we seen
this before?". The search asks for all words first, then the best three, then the best two. Asking for any one word
would fill the results with recent but unrelated work, because results are ordered by time.

A tool without hooks gets neither. Its AI is told by the MCP server to search before it starts on something.

Both have a short time limit and stay silent on failure: missing memory is a smaller problem than a blocked session.

## Memory belongs to a project

The project is the first folder under the home folder, so `~/shop/api/x` belongs to `shop`. If you keep
your projects deeper, [say where](../how-to/name-project-folders.md). Machine,
account and AI tool are only labels. Work that starts in one can continue in another.

## Known limits

- **Boxes depend on the host.** They read and store memory only while the host is awake and the tunnel is up. What could
  not be sent is sent later.
- **File names match whole.** Any folder or file name of a path is a search word, but `ingest` does not find `ingest.ts`.

The [roadmap](../../ROADMAP.md) says what may change.
