# Set up your first machine

[![Documentation type: tutorial](https://img.shields.io/badge/docs-tutorial-0b5fa5)](https://diataxis.fr/tutorials/)

In this tutorial you start extra-memory on a Mac or a Linux machine, let it capture one AI session, and find that session
again. At the end, every new session on this machine is remembered.

You need [Bun](https://bun.sh) 1.4 or later and Claude Code. Codex CLI and Gemini CLI work the same way, with the
difference named in step 2.

## 1. Get the code

Clone it to the place where it should stay, because your AI tools will run it from there:

```bash
git clone https://github.com/delfrinandopranata/extra-memory ~/extra-memory
cd ~/extra-memory
```

## 2. Start the memory

```bash
bun cli/main.ts setup
```

This creates the memory in `~/.extra-memory`, starts it now and at every login, and connects every
[supported tool](../reference/supported-tools.md) on this machine. It names each file that it changed.

If Codex CLI is one of the tools, start `codex`, type `/hooks` and trust the extra-memory hooks.

## 3. Check it

```bash
bun cli/main.ts doctor
```

It answers with a line that starts with `OK`.

## 4. See it remember

Start Claude Code in any folder, ask it something with an unusual word, such as "Explain the word petrichor", and wait
for the answer. A few seconds later, search for that word:

```bash
bun cli/main.ts search petrichor --project '*'
```

Your prompt and the reply are in the results. Start a new session in the same folder, in the same tool or in another
one, and it begins with a short list of recent work that includes this one.

## 5. Bring in your past sessions

```bash
bun client/ingest.ts --all
```

This stores every Claude Code, Codex CLI, Copilot CLI, Aider, Cline, CodeBuddy Code, Deep Agents Code, Factory droid, Crush, goose, gptme, Grok Build, Hermes Agent, Qwen Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Mistral Vibe, nanobot, Nanocoder, Oh My Pi, Open Interpreter, OpenClaw, OpenHands CLI, Pi, Xum and Zed session that is still on this machine. You can run it again at any time without storing anything twice.

## Next steps

- [Say which folders hold your projects](../how-to/name-project-folders.md), if they are not directly in your home folder.
- [Connect another AI tool](../how-to/connect-an-ai-tool.md).
- [Connect a Linux box](../how-to/connect-a-box.md) to the same memory.
- [Back up and restore](../how-to/back-up-and-restore.md).
- Read [how it works](../explanation/how-it-works.md).
