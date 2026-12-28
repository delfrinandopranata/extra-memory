# Set up your first machine

In this tutorial you start extra-memory on a Mac, let it capture one AI session, and find that session
again. At the end, every new session on this Mac is remembered.

You need Docker Desktop (running), [Bun](https://bun.sh) 1.4 or later, and Claude Code. Codex CLI and Gemini CLI work the
same way, with the differences named in step 5.

## 1. Get the code

Clone it to the place where it should stay, because your AI tools will run it from there:

```bash
git clone https://github.com/delfrinandopranata/extra-memory ~/extra-memory
cd ~/extra-memory
```

## 2. Create the secrets

This writes two random values to `.secrets.env`, which only you can read and which git ignores:

```bash
(
  umask 077
  {
    echo "PG_PASSWORD=$(openssl rand -hex 32)"
    echo "XM_TOKEN=$(openssl rand -hex 32)"
  } > .secrets.env
)
```

## 3. Start the memory

```bash
docker compose --env-file .secrets.env up -d --build
curl -s http://127.0.0.1:37791/health
```

The last command prints `{"ok":true}`. If it prints nothing, wait a few seconds and repeat it.

## 4. Give this Mac access

```bash
(
  umask 077
  mkdir -p ~/.extra-memory
  . ./.secrets.env
  printf '{ "url": "http://127.0.0.1:37791", "token": "%s" }\n' "$XM_TOKEN" > ~/.extra-memory/client.json
)
bun cli/main.ts doctor
```

`doctor` answers with a line that starts with `OK`.

## 5. Connect your AI tools

Hooks make Claude Code save and recall sessions. An MCP server lets the AI search the memory itself. This adds both to
every [supported tool](../reference/supported-tools.md) on this Mac:

```bash
bun cli/main.ts install
```

It names each tool and the files that it changed. If Codex CLI is one of them, start `codex`, type `/hooks` and trust the
extra-memory hooks.

## 6. See it remember

Start Claude Code in any folder, ask it something with an unusual word, such as "Explain the word petrichor", and wait
for the answer. A few seconds later, search for that word:

```bash
bun cli/main.ts search petrichor --project '*'
```

Your prompt and the reply are in the results. Start a new session in the same folder, in the same tool or in another
one, and it begins with a short list of recent work that includes this one.

## 7. Bring in your past sessions

```bash
bun client/ingest.ts --all
```

This stores every Claude Code and Codex CLI session that is still on this Mac. You can run it again at any time without storing anything twice.

## Next steps

- [Connect another AI tool](../how-to/connect-an-ai-tool.md).
- [Connect a Linux box](../how-to/connect-a-box.md) to the same memory.
- [Schedule a backup](../how-to/back-up-and-restore.md).
- Read [how it works](../explanation/how-it-works.md).
