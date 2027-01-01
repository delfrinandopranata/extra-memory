# Delete stored memory

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Use this when a session holds something that should not be kept, such as a pasted password.

1. Find the session's id:

   ```bash
   bun cli/main.ts search <words> --project '*'
   ```

2. Delete it from memory. Only a [backup](#bring-a-session-back) can bring it back. The command shows the session and asks first:

   ```bash
   bun cli/main.ts delete <session-id>
   ```

   The session is not stored again, even if its transcript is read again or the session goes on.

3. The AI tool's own files still hold the text. On every machine that has a copy, list them:

   ```bash
   find ~/.claude/projects ~/.codex/sessions ~/.openinterpreter/sessions ~/.copilot/session-state ~/.cline/data/sessions ~/.codebuddy/projects ~/.factory/sessions ~/.gemini/tmp ~/.qwen/projects ~/.kimi-code/sessions ~/.pi/agent/sessions ~/.omp/agent/sessions ~/.vibe/logs/session -name '*<session-id>*'
   ```

   Check the list, then delete those files and folders. Gemini CLI shortens the id in its file names, so search there
   for the first 8 characters of the id. Zed keeps its threads in one database: delete the thread in its thread history. OpenClaw keeps its
   sessions in a database for each agent: delete the session in its Control UI. Crush keeps its sessions in `.crush/crush.db` in
   each project: delete the session with `crush session delete <session-id>`. goose keeps its sessions in
   one database too: delete the session with `goose session remove --session-id <session-id>`, without the last 9 characters
   of the id, such as `20261231_1`. The OpenHands CLI keeps each session in a folder of `~/.openhands/conversations`, named by
   the id without its dashes: delete that folder.
   Nanocoder keeps each session in `~/.local/share/nanocoder/sessions/<session-id>.json`, on macOS in
   `~/Library/Application Support/nanocoder/sessions`: delete it with `/resume delete <session-id>`.
   Aider keeps the chats of a project in its `.aider.chat.history.md`: delete the chat there, from its line `# aider chat started at`.
   LLxprt Code keeps each session in `~/.local/state/llxprt-code/tmp/<project>/chats`, on macOS in
   `~/Library/Logs/llxprt-code/tmp/<project>/chats`: delete the file whose name ends with the first 12 characters of the id.
   Mastra Code keeps its chats in one database, `~/.local/share/mastracode/mastra.db`, on macOS in `~/Library/Application Support/mastracode`, and
   has no command to delete one chat. Close Mastra Code, then run there: `sqlite3 mastra.db "DELETE FROM mastra_messages WHERE thread_id = '<session-id>'; DELETE FROM mastra_threads WHERE id = '<session-id>'"`.
   Deep Agents Code keeps its chats in one database: delete the chat with `dcode threads delete <session-id>`.
   gptme keeps each chat in a folder of `~/.local/share/gptme/logs`, named by the id: delete that folder.
   nanobot keeps its chats in one database for each workspace: delete the chat in its web interface (`nanobot webui`).
   Hermes Agent keeps its sessions in one database: delete the session with `hermes sessions delete <session-id>`.
   Xum keeps each chat in a folder of `~/.xum/sessions`: delete the chat in Xum.
   Grok Build keeps each session in a folder of `~/.grok/sessions/<project folder>`, named by the id: delete that folder.
   Letta Code names its folders by a code: `grep -l '"id":"local-conv-3"' ~/.letta/lc-local-backend/conversations/*/messages.jsonl` finds
   the file of `local-conv-3-764b7c29`. Delete its folder. A conversation in Letta Cloud is deleted there.

4. A folder that you made with `export --markdown` still holds the session as a file. Delete that file too.
5. Backups still hold the session until 7 newer ones exist, or the number in `XM_BACKUP_KEEP`. Delete the older files, and files you exported yourself, in
   `~/.extra-memory/backups/` if it must be gone sooner.

## Delete a list or a whole project

Look first at what would go, then delete it. Only a backup can bring sessions back, and **a list cannot come back.** Without `--dry-run` the command asks first:

```bash
bun cli/main.ts delete --project <name> --dry-run
bun cli/main.ts delete --project <name>
bun cli/main.ts delete --project <name> --list <list>
```

The first two are about all sessions and lists of the project, the last one about a single list. Steps 3 to 5 above
apply here too. New sessions in the project are stored again.

## Delete old sessions

See how many sessions had no work in the last year, then delete them. Only a backup can bring them back. Without `--dry-run` the
command asks first:

```bash
bun cli/main.ts delete --before 365d --project '*' --dry-run
bun cli/main.ts delete --before 365d --project '*'
```

[Pinned](keep-something-in-view.md) sessions, your own notes and to-do lists stay. Steps 3 to 5 above apply here too.

To let this happen by itself from now on, choose for how long sessions are kept: `bun cli/main.ts keep 365d`. See
[`keep`](../reference/cli.md#keep).

## Delete the work for one client

When its sessions have a [tag](../reference/cli.md#tag), such as `acme`, you can save them to a file first, and then delete them together.
Only a backup, or that file, can bring them back. Without `--dry-run` the command asks first:

```bash
bun cli/main.ts export --tag acme acme.jsonl.gz
bun cli/main.ts delete --tag acme --dry-run
bun cli/main.ts delete --tag acme
```

To-do lists have no tag, so they stay. Steps 3 to 5 above apply here too.

## Delete a text, and keep the sessions

See how often a name or a password is stored, then remove it. **This cannot be undone.** `[removed]` takes its place:

```bash
bun cli/main.ts redact - --dry-run < <file>
bun cli/main.ts redact - --force < <file>
```

`<file>` holds only that text, exactly as it is stored. Steps 3 to 5 above apply here too.

## Passwords and tokens

If the session held a password or a token, change that password or token too.

## Bring a session back

You deleted the wrong one? A daily backup holds it for about a week. On the machine that runs the memory, see what can come back,
then name the session:

```bash
bun cli/main.ts undelete
bun cli/main.ts undelete <session-id>
```

[`undelete`](../reference/cli.md#undelete) says what comes back and what does not.
