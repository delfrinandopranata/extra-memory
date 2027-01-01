# Repository layout reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

| Path | Purpose |
|---|---|
| `cli/` | The `extra-memory` command |
| `client/ingest.ts` | Reads session files and sends them to the API |
| `client/codex.ts` | Reads the session files of Codex CLI and Open Interpreter |
| `client/tokens.ts` | Reads the token counts in session files |
| `client/copilot.ts` | Reads the session files of Copilot CLI |
| `client/cline.ts` | Reads the session files of Cline |
| `client/cline-plugin.ts` | Plugin of Cline, which calls `client/hook.ts` |
| `client/codebuddy.ts` | Reads the session files of CodeBuddy Code |
| `client/aider.ts` | Reads the chat histories of Aider |
| `client/crush.ts` | Reads the session databases of Crush |
| `client/droid.ts` | Reads the session files of Factory's droid |
| `client/goose.ts` | Reads the session database of goose |
| `client/gptme.ts` | Reads the chats of gptme |
| `client/gptme-plugin.py` | Plugin of gptme, in Python |
| `client/openhands.ts` | Reads the conversation files of the OpenHands CLI |
| `client/qwen.ts` | Reads the session files of Qwen Code |
| `client/kimi.ts` | Reads the session files of Kimi Code |
| `client/vibe.ts` | Reads the session folders of Mistral Vibe |
| `client/openclaw.ts` | Reads the session databases of OpenClaw |
| `client/openclaw-plugin.ts` | Plugin of OpenClaw, which calls `client/hook.ts` |
| `client/pi.ts` | Reads the session files of Pi and Oh My Pi |
| `client/nanocoder.ts` | Reads the sessions of Nanocoder |
| `client/xum.ts` | Reads the chats of Xum |
| `client/zed.ts` | Reads the threads of Zed |
| `client/opencode.ts` | Plugin of opencode and Kilo Code |
| `client/pi-extension.ts` | Extension of Pi and Oh My Pi |
| `client/handover.ts` | The text with which another AI tool goes on with a session |
| `client/hermes.ts` | Reads the session database of Hermes Agent |
| `client/grok.ts` | Reads the sessions of Grok Build, and keeps what its hooks find until a tool call |
| `client/letta.ts` | Reads the conversations of Letta Code |
| `client/llxprt.ts` | Reads the sessions of LLxprt Code, and keeps the turns of its one-off runs until they end |
| `client/deepagents.ts` | Reads the chats of Deep Agents Code |
| `client/mastracode.ts` | Reads the chats of Mastra Code |
| `client/mastracode-plugin.ts` | Plugin of Mastra Code |
| `client/nanobot.ts` | Reads the chats of nanobot |
| `client/letta-mod.ts` | Mod of Letta Code |
| `client/plugin.ts` | What both of them share: calling `hook.ts` |
| `cli/backups.ts` | Finds the newest backup, for `doctor` |
| `cli/restore.ts` | Replaces a damaged database with a backup |
| `cli/doctor.ts` | Checks the connection, the hooks and what waits, and repairs it |
| `cli/waiting.ts` | Finds sessions that are not stored yet, for `doctor` |
| `cli/recall.ts` | What a prompt brings up, and the switch for it |
| `cli/space.ts` | What takes the disk space |
| `cli/start.ts` | Shows what a new session gets, and sets how much |
| `cli/tag.ts` | Tags of sessions |
| `cli/markdown.ts` | Import of Markdown files as notes |
| `cli/brief.ts` | Past work about a subject as one text, for an AI chat |
| `cli/browse.ts` | The memory as pages for a browser on this machine |
| `cli/folder.ts` | Every session as a Markdown file in a folder |
| `cli/page.ts` | A session as a web page |
| `cli/name.ts` | Names a session |
| `cli/move.ts` | Puts a session in another project |
| `cli/keep.ts` | For how long sessions are kept |
| `cli/calendar.ts` | To-do items with a due day as a calendar file |
| `cli/changes.ts` | What a session changed in the files, as a diff |
| `cli/undelete.ts` | Deleted sessions back from a backup |
| `cli/why.ts` | Which session wrote a line of a file, and what was asked there |
| `cli/recover.ts` | The text of a file, put together from its stored changes |
| `cli/compact.ts` | The disk space of deleted sessions, given back |
| `cli/machines.ts` | The machines whose work is stored, and a new name for one |
| `cli/recap.ts` | What was done on each day, as Markdown |
| `cli/follow.ts` | New work as it is stored |
| `cli/history.ts` | Which past sessions changed or read a file, which files changed, which shell commands ran, which web addresses were there, what was asked more than once, and which sessions changed the same files |
| `cli/around.ts` | What came before and after each search result |
| `cli/rates.ts` | What an hour of work with each tag costs |
| `cli/overview.ts` | Where every project stands |
| `cli/report.ts` | The work of a time as one text to send |
| `cli/script.ts` | The commands of a session as a shell script |
| `cli/standup.ts` | The last day with work, and what is next |
| `cli/when.ts` | In which days, weeks or months something came up |
| `cli/tokens.ts` | How many tokens were used per model, day and project |
| `cli/sessions.ts` | The list of sessions as a table for a spreadsheet |
| `cli/hours.ts` | How long was worked per day and project |
| `cli/completion.ts` | Scripts that complete commands and flags in bash, zsh and fish |
| `cli/docker.ts` | Lets `update` build when Docker's password helper hangs |
| `cli/demo.ts` | The demo, in a temporary database |
| `client/outbox.ts` | Keeps turns of Gemini CLI, Cursor, opencode and Kilo Code until they are sent |
| `client/due.ts` | Days by which to-do items are due |
| `client/hook.ts` | Hooks of Claude Code, Codex CLI, Open Interpreter, Copilot CLI, Gemini CLI, Qwen Code, Kimi Code, Mistral Vibe and Cursor |
| `client/recall.ts` | Picks a prompt's words, builds the queries and ranks the matches |
| `client/start.ts` | How much a new session gets |
| `client/common.ts` | Client config, project names and API calls |
| `mcp/client.ts` | Which AI tool runs the MCP server, and whether its sessions are stored already |
| `mcp/server.ts` | MCP server, without dependencies |
| `server/main.ts` | API server and its token check |
| `server/xm.ts` | Memory API and the `xm` tables |
| `server/event.ts` | What one stored event must look like |
| `server/project.ts` | Which project a folder belongs to |
| `server/command.ts` | How the shell command of a tool call is recognized |
| `server/file.ts` | How a tool call that changes a file is recognized |
| `server/db.ts` | Opens the built-in database or a Postgres server |
| `server/tokens.ts` | How many tokens the models used |
| `server/transfer.ts` | Export, import and the daily backup |
| `server/encrypt.ts` | Encrypts exports and backups with a password |
| `server/code.ts` | Blocks of code in a reply, and one name for each language |
| `server/link.ts` | How a web address in a text is recognized |
| `server/redact.ts` | Removes known secrets before text is stored |
| `server/repeat.ts` | To-do items that come back |
| `server/spelling.ts` | Words that are close to a mistyped one |
| `compose.yml` | Postgres and memory API containers, for the Docker setup |
| `box-connect.sh`, `backup.sh`, `status.sh` | Scripts for the host |
| `scripts/` | Checks that run on every pull request, the release, and the upgrade from claude-extra-mem |
| `scripts/user-service.sh` | Starts and removes services of launchd and systemd, for the scripts of the host |
| `test/` | API tests and a test of the whole chain |
| `LICENSE` | The Apache License 2.0 |
| `policies/` | Privacy, security and accessibility policies |
