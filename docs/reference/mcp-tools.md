# MCP tools reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

The MCP server `mcp/server.ts` gives an AI tool these tools. `project` defaults to the project of the folder
that the server was started in. Tools with a window, such as Cursor, may start it elsewhere: then the AI must name it, or the setting `XM_CWD` in
the `env` of the server names the folder. All tools except `remember`, `tag` and `work_state_write` are marked as read-only.

The server speaks MCP 2026-07-28, in which every request names its version, and the versions with a handshake: 2025-11-25,
2025-06-18, 2025-03-26 and 2024-11-05.

| Tool | Arguments | Result |
|---|---|---|
| `search` | `query`, `project` or `session`, `machine`, `client`, `only` (`prompt`, `reply` or `tool`, `tag`), `tool`, `since`, `until`, `sort`, `exact`, `per`, `limit` (1 to 50) | Matching prompts, replies and tool calls. With `per: "session"`, only the first of each session, with the number of its `matches`. `sort` is `recent` (default), `oldest` or `relevance`. Without a match, `try` can name a wider query that has some, or one in another spelling, whose words are in `respelled` |
| `session` | `id` or `around`, `limit` (up to 1000), `offset`, `only` | One session's events in order. The first characters of `id` are enough, each cut to 600 characters. If `next_offset` is not null, pass it as `offset` with `id` to read on. `around` is the `uuid` of a found event: it comes in full, with the events before and after it |
| `sessions` | `tag`, `untagged`, `unfinished`, `project`, `machine`, `client`, `since`, `until`, `limit` (1 to 100) | Sessions active in that time, newest first. With `unfinished`, only those that stopped before the last reply |
| `file` | `path`, `line`, `recover`, `changed`, `tag`, `project`, `machine`, `client`, `since`, `until`, `limit` (1 to 100) | Sessions that changed or named a file, newest first, with the first prompt. `event` opens with `session` as `around`. With `line`, the text of one line: the session that wrote it, with the prompt and the reply, as [`why`](cli.md#why) shows. With `recover`, the text of the file as the AI tools left it, up to 50,000 characters, as [`recover`](cli.md#recover) prints it: `until` gives an older one, and `notes` says what is missing |
| `files` | `query`, `tag`, `project` or `session`, `machine`, `client`, `since`, `until`, `sort`, `limit` (1 to 100) | Files that edit tools changed, latest first, or most changed first with `sort` as `often`, with the number of changes and sessions. `total` counts them all |
| `commands` | `query`, `tag`, `project` or `session`, `machine`, `client`, `since`, `until`, `sort`, `limit` (1 to 100) | Shell commands that were run, latest first, or most run first with `sort` as `often`, each once with its number of runs |
| `stats` | `tag`, `project` (default: every project), `machine`, `client`, `since` (default `7d`), `until`, `during` | Sessions and events per project, machine and AI tool, and the most used tool calls |
| `recap` | `tag`, `project` (default: every project), `machine`, `client`, `since` (default `7d`), `until`, `during`, `timezone` | What was done on each day, per project and session, with up to 10 of the files it changed |
| `hours` | `tag`, `project` (default: every project), `machine`, `client`, `since` (default `7d`), `until`, `during`, `per` (`week` or `month`), `rate`, `saved_rate`, `compare`, `pause`, `round`, `budget`, `by` | How long was worked on each day and project, as the text that [`hours`](cli.md#hours) prints. With `rate`, an amount for an hour, also what it costs. `saved_rate` takes the amount that is [saved for the tag](cli.md#tag). With `compare`, also how it differs from the time just before. `pause` is the longest pause that still counts, in minutes (default 15). `round` rounds each day up to steps of so many minutes. With `budget`, a number of agreed hours, also how much of them is used. `by` (`tag`, `client`, `machine` or `session`) gives one line for each in place of the days |
| `tokens` | `tag`, `project` (default: every project), `machine`, `client`, `since` (default `7d`), `until`, `during`, `per` (`week` or `month`) | How many tokens the AI tools used, in all and per day, on demand also per week or month, model, project, tag, AI tool and machine, and the sessions with most output, for the AI tools that [`tokens`](cli.md#tokens) counts |
| `context` | `project`, `limit` | Pinned sessions, recent sessions with the files they changed, and open lists |
| `remember` | `text`, `request`, `project`, `tags` | Stores a note as a session of its own, labelled with the AI tool, with these [tags](cli.md#tag). For tools without hooks |
| `tag` | `sessions` (1 to 100 ids), `add`, `remove` | Gives these sessions [tags](cli.md#tag), or takes them off. `sessions` has all tags of each one now, and `failed` the ids that could not be changed |
| `work_state_read` | `project`, `list`, `include_closed` | Open lists, one list, or closed items too |
| `work_state_write` | `project`, `list`, `fields` | Adds one entry to a list and returns what is still open. An item can have a day in `due`, such as `2027-01-31`, and come back after it is done with `every`, such as `1w` or `1m` (a month) |

In `search`, `sessions`, `file`, `files`, `commands`, `recap`, `hours`, `tokens`, `stats` and `work_state_read`, `project: "*"` means every project.

`during` names a whole [day, week, month or year](cli.md#a-day-week-month-or-year), such as `last-month`, in place of `since` and `until`.

## Prompts

The server also has prompts: texts that you choose in the AI tool, and that it then sends as if you had typed them. Claude Code
shows them as commands, such as `/mcp__extra-memory__continue`. Other tools name them in their own way, and some do not show
prompts of MCP servers.

| Prompt | Argument | What the AI is asked |
|---|---|---|
| `continue` | `session`: an id or its first characters. Default: the newest session of the project before this one | To go on with that session, of any AI tool and machine. The text holds its first prompt, its last prompts and its last reply, as with [`resume --in`](cli.md#resume) |
| `find` | `words` | To look for past work on this, and to say what came out of it |
| `recap` | `since`. Default: `yesterday` | To sum up what was done in every project |
| `standup` | None | To write what you say in a short meeting: the last day with work, today and what is next. The text holds what [`standup`](cli.md#standup) prints |
| `report` | `since`. Default: today and the 6 days before | To write a report for someone who does not know the code. The text holds what [`report`](cli.md#report) prints |
| `open` | None | To list what is still open in the to-do lists of the project |
| `remember` | `text` | To store this for later sessions |

## Resources

The 50 newest sessions of the project are also resources, which you attach to your prompt yourself. In Claude Code, type `@`
and a word of the first prompt, then choose the session. Other tools have their own way, and some do not show resources of MCP
servers.

| Address | Content |
|---|---|
| `extra-memory://session/<id>` | The prompts and replies of the session as Markdown, without its tool calls. Of more than 100,000 characters, only the newest part. The address also works for sessions that are not in the list, and with the first characters of an id |

## Times

`since` and `until` take `today` or `yesterday`, from midnight on the machine of the MCP server, a time ago (`30m`, `12h`, `7d`, `2w`) or an ISO date or time (`2026-12-01`, `2026-12-01T09:00`).
Times without a zone are UTC. `since` is included and `until` is not.

## Search syntax

- Several words must all match.
- `"a phrase"` matches the words in that order.
- `deploy*` matches every word that begins with `deploy`, such as `deployed` and `deployment`. Without the star only the word
  itself matches. It needs at least 2 characters before the star, and does not work inside quotes.
- Upper and lower case are the same. Accents count: `cafe` does not find `café`.
- Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces between words, so any part of a text in them matches. Such a
  search reads the texts instead of the index, and is slower on a large memory.
- `OR` between words matches either.
- `-word` leaves out events that contain it.
- A path matches by any of its parts in a row: `ingest.ts` and `client/ingest.ts` both find `/work/client/ingest.ts:42`.

## List rules

- An entry with a `task` field is a to-do item. Its `status` is `todo`, `doing`, `done` or `dropped`.
- Any other field is state of the list. The latest value of each key counts, and `null` clears the key.
- A list closes when its `status` is `done` or `dropped`, or when its last open item closes. A new open item reopens it.
