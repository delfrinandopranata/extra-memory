# HTTP API reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

The memory API listens on `127.0.0.1:37791`. Every route except `/health` needs `Authorization: Bearer <XM_TOKEN>`.
Bodies and answers are JSON. An error is `{"error": "<reason>"}`.

| Route | Input | Answer |
|---|---|---|
| `GET /health` | None | `{"ok": true}` |
| `POST /x/ingest` | `events` (at most 2,000), `own`, `cwd`: the folder where they were made, for events without one | `inserted`: how many events were new. `private`: how many were left out, if any, because their folder is private |
| `POST /x/search` | `query` (its first 2000 characters count), `project` or `session` (an id or its first characters), `machine`, `client`, `kind`, `tool`, `tag` (its name), `since`, `until`, `sort` (`recent`, `oldest` or `relevance`), `exact` (true: `query` is one text, with its punctuation and capitals; not with `relevance`), `per` (`session`: one result for each session), `limit` (1 to 50, default 20) | `results`, each with the 400 characters of text that match best, and with `per` the number of `matches` in its session, among the first 2,000. Without any, `try` is a wider query that has some, if there is one: with `*` after its words, with fewer words, or with `OR` between them. Or else a word that the memory does not know is in the spelling of a close one from the newest 10,000 events, and `respelled` has both, as `{"serach": "search"}`. `suggest` false leaves `try` out, which answers faster |
| `GET /x/session` | `id`, or its first 4 or more characters when only one session fits, `limit` (1 to 1,000, default 200), `offset`, `kind`, `changed`, `full=true` | `session`, with its `tags`, and whose `tokens` has the sums and the `models`, or is null where they are not known, `total`, `offset`, `next_offset` (null on the last page) and `events`. Text is clipped to 600 characters, and `length` is its full length. With `full=true` it is clipped to 50,000, and `limit` is at most 200. `changed` gives only the calls of edit tools: those that change the file with this name or path, or with `*` all of them |
| `GET /x/session` | `around`: the `uuid` of an event, `limit` (1 to 1,000, default 21) | The same, with that event in the middle and its text in full, up to 50,000 characters |
| `DELETE /x/session` | `id` | `deleted` and `events`: how many were removed. The session is never stored again |
| `DELETE /x/tag` | `tag`, `project`: only its sessions, `dry_run=true` | `sessions` and `events` removed, or that would be: every session with the tag, also pinned ones and notes. `projects` names theirs |
| `POST /x/undelete` | `sessions`: up to 100,000 ids | `sessions`: how many of them were deleted. They can be stored again, for example with `POST /x/ingest` from a backup |
| `DELETE /x/sessions` | `before`, `project`, or `*` for every one, `machine`, `client`, `dry_run=true` | `sessions` and `events` removed, or that would be: those whose last event is older than `before`. `pinned` counts the pinned ones and `notes` the notes, which stay. With `client=note` notes go too |
| `DELETE /x/work-state` | `project`, `list`, `dry_run=true` | `entries`: how many were removed, or would be |
| `DELETE /x/project` | `project`, `dry_run=true` | `sessions`, `events` and `list_entries` removed, or that would be, and `other_sessions`: ids of sessions that ran partly in this project and stay |
| `POST /x/redact` | `dry_run` (default true), `after`, `text`: remove this text, not known secrets | `scanned`, `events` and `list_entries` that hold some, `chosen`: whether `text` was used, and `next`: pass it as `after` until it is null |
| `POST /x/session/name` | `id`, or its first 4 or more characters when only one session fits, `name` (up to 200 characters, or null to take it off) | `session_id`, `project`, `name` and `before`. Every route then gives the name as the `first_prompt` of the session |
| `POST /x/session/tag` | `id`, and `add` or `remove`, a list of tags. `remove: true` takes off every one | `session_id`, `project` and `tags`, all that the session has now |
| `POST /x/session/move` | `id`, or its first 4 or more characters when only one session fits, `to` | `session_id`, `project` (where it was), `to`, `events`, and `new_project`: true when `to` had nothing yet. Later events of the session go to `to` as well |
| `GET /x/sessions` | `query`, words that must all be in the name or first prompt of the session, `tag`, `untagged=true`, only those without any tag, `unfinished=true`, only those quiet for 10 minutes whose last event is no reply, `project`, `machine`, `client`, `since`, `until`, `limit` (1 to 100, default 20), `offset` | `sessions`, newest first, and `next_offset` (null on the last page) |
| `GET /x/files` | `query`, `project` or `session`, `tag`, `machine`, `client`, `since`, `until`, `sort` (`recent` or `often`, default `recent`), `limit` (1 to 100, default 20) | `files` that an edit tool changed, the latest or the most often changed first: `path` from the folder of the project, `project`, `changes`, `sessions`, `last_ts`, and `machine`, `session_id` and `event` of the latest change. Each word of `query` must be in the path. `total` counts all of them. `sort` is the order. `truncated` says that only the newest 5,000 changes were counted |
| `GET /x/related` | `id`, as for `/x/session`, `limit` (1 to 50, default 10) | `sessions` of the same project that changed the same files, the closest first: `session_id`, `machine`, `client`, `first_ts`, `last_ts`, `first_prompt`, `files_shared` and up to 10 `files`. `files_changed` counts the files of the session itself, `total` all related sessions. `truncated` says that only the newest 5,000 changes were compared |
| `GET /x/events` | `tag`, `project`, `kind`, `machine`, `client`, `since`, `until`, `limit` (1 to 500, default 20), `full=true` | `events`: the newest ones, the oldest of them first, each with `uuid`, `session_id`, `ts`, `kind`, `tool`, `project`, `machine`, `client` and the first 600 characters of its `text`, or with `full` up to 50,000. `until` and `full` are repeated in the answer |
| `GET /x/commands` | `query`, `project` or `session`, `tag`, `machine`, `client`, `since`, `until`, `sort` (`recent` or `often`, default `recent`), `limit` (1 to 100, default 20) | `commands` that a shell tool ran, the latest or the most often run first: `command` (at most 2,000 characters), `project`, `runs`, `sessions`, `last_ts`, and `machine`, `session_id` and `event` of the latest run. Each word of `query` must be in the command. `total` counts all of them. `truncated` says that only the newest 5,000 runs were read |
| `GET /x/code` | As for `GET /x/commands`, and `language` | `blocks`, the code in the replies, the latest or the most frequent first: `language` (or null), `code`, `project`, `times`, `sessions`, `last_ts`, and `machine`, `session_id` and `event` of the latest reply. `total` and `truncated` as above |
| `GET /x/tags` | `project` | `tags`, the most used first: `tag`, `sessions`, `last_ts` |
| `GET /x/tags/rates` | None | `rates`: what an hour of work costs, as `tag` and `rate` |
| `POST /x/tags/rates` | `tag`, and `rate`: an amount such as 90 or 90.5, or null to take it off | `tag` and `rate` |
| `GET /x/project/tags` | `project` | `project_tags`: the `tag` that new sessions of a `project` get by themselves |
| `POST /x/project/tags` | `project`, and `add` or `remove`, a list of tags. `remove: true` takes off every one | `project` and `tags`, all that its new sessions get now. Stored sessions do not change |
| `GET /x/links` | As for `GET /x/commands` | `links`, the web addresses in every kind of text, the latest or the most frequent first: `url`, `project`, `times`, `sessions`, `last_ts`, and `machine`, `session_id` and `event` of the latest text. `total` and `truncated` as above |
| `GET /x/prompts` | `query`, `project`, `tag`, `machine`, `client`, `since`, `until`, `limit` (1 to 100, default 20) | `prompts` that were given more than once, the most often first: `prompt` (the first 600 characters of the latest one), `times`, `sessions`, `projects`, `last_ts`, and `project`, `machine`, `session_id` and `event` of the latest one. `total` counts all of them |
| `GET /x/space` | `limit` (1 to 100, default 10) | `database_bytes`, `text_bytes`, and the bytes of the stored texts per `projects`, `clients` and `kinds`, and of the `largest` sessions |
| `GET /x/stats` | `project`, `tag`, `machine`, `client`, `since` (default `7d`), `until`, `timezone` | `totals`, `projects`, `machines`, `clients` and `tools`, and `database_bytes`, the size of the whole database. With `timezone`, also `days`, the newest 31 with work, and `day_count` |
| `GET /x/file` | `path`, `changed=true`, `project`, `tag`, `machine`, `client`, `since`, `until`, `limit` (1 to 100, default 20) | `sessions` with a tool call that names the file, the latest first: `calls`, `changes`, `first_ts`, `last_ts`, `first_prompt`, and `event`, the latest change or else the latest call. `truncated` says that only the newest 2,000 calls were counted |
| `GET /x/when` | `query`, `project`, `machine`, `client`, `kind`, `tag`, `since`, `until`, `timezone` (default `UTC`) | The number of `matches` and `sessions`, the `first` and the `last` match, `periods` with the `start` of each `unit` (`day`, `week` or `month`) that has matches, and up to 10 `projects` |
| `GET /x/hours` | `tag`, `project`, `machine`, `client`, `since` (default `7d`), `until`, `timezone` (default `UTC`), `pause`: minutes from 1 to 240 (default 15), `by`: `tag`, `client`, `machine` or `session` | `seconds` worked, without pauses of more than `pause_minutes`, in all, per day in `days`, per project in `projects`, and per day and project in `entries`, which have `sessions` and `prompts` too. With `by`, `groups` has the `seconds`, `sessions` and `prompts` of each `name`, which is null for work without one. For `session`, these are the 100 longest, each with its id in `name`, its `project` and its `title` |
| `GET /x/recap` | `tag`, `project`, `machine`, `client`, `since` (default `7d`), `until`, `timezone` (default `UTC`) | `entries`, one per day and session, newest day first, at most 1,000. `truncated` says if there were more. `files` holds the paths of up to 10 files that the session changed that day, and `files_changed` counts them all. `files_truncated` says that only the newest 5,000 changes were read |
| `GET /x/export` | `part` (`deleted`, `lists` or `events`), `after`, `project`: only this one, `tag`: only the events of sessions with it, `since` and `until`: only the events of sessions with work in that time. With one of these three, `deleted` and `lists` are empty | `project`, `tag`, `since`, `until`, `rows`, and `next`: pass it as `after` until it is null |
| `GET /x/tokens` | `tag`, `project`, `machine`, `client`, `since` (default `7d`), `until`, `timezone` (default `UTC`), `per` (`week` or `month`) | The tokens that the models used: `totals`, and the same per day in `days`, the newest 31 with work, and per `models`, `projects` and `tags` (the 20 with most of each, each also with its `models`), `clients` and `machines`. Each has `sessions`, `input`, `output`, `cache_read` and `cache_write`. `day_count` counts all days. `sessions` has the 10 with most output, each with `session_id`, `project`, `client`, `last_ts` and `first_prompt`. With `per`, `periods` has all weeks or months, each with its `start`, such as `2026-12-28` or `2026-12` |
| `POST /x/tokens` | `counts` (at most 2,000), each with the fields of a [token count](#token-counts) and `session_id` | `stored`: how many were new or higher. Those of a session that is not stored are left out, so send its events first |
| `POST /x/import` | `part` (`deleted` or `lists`), `rows` | `inserted`. Events go to `/x/ingest` |
| `GET /x/projects` | None | `folders` that hold projects, and `projects` |
| `POST /x/projects` | `folders`: all of them, relative to the home folder, such as `work/clients` | The same as `GET` |
| `GET /x/private` | None | `folders` whose work is never stored, and `stored_sessions`: ids of sessions that were stored from them before |
| `POST /x/private` | `folders`: all of them, relative to the home folder, such as `work/secret`, or full paths outside it | The same as `GET` |
| `GET /x/pins` | `project`. Without it: every project | `pinned`: the pinned sessions, newest pin first. `until` is when a pin ends, or null |
| `POST /x/pins` | `id`, or its first 4 or more characters when only one session fits, `pinned` (default true): false takes the pin off | `session_id`, `project` and `pinned` |
| `POST /x/pins/until` | `id` as above, `until`: a time in the future | The same with `until`. The session is pinned until then |
| `POST /x/note` | `id` of a note, `text` (up to 20,000 characters) | `session_id` and `project`. The new text takes the place of the old one |
| `GET /x/restored` | None | `restored`: null, or the `id` of the last restore and `since`, from when on clients send their sessions again |
| `POST /x/projects/sort` | `after` | Moves stored work to the project of its folder: `scanned`, `events` and `sessions` moved, and `next` |
| `GET /x/keep` | | `days`: how long after its last work a session is deleted, or null when everything is kept |
| `POST /x/keep` | `days` (1 to 36,500, or null) | `days`, and `deleted`: what was deleted at once, as for `DELETE /x/sessions`. From then on it happens every hour |
| `POST /x/compact` | | `bytes_before` and `bytes_after`, the size of the database. Other requests wait until it is done |
| `GET /x/machines` | | `machines`, the latest work first: `machine`, `sessions` and `last_ts` |
| `POST /x/machines/rename` | `machine`, `to`, `dry_run` (default false) | `sessions`, `events` and `list_entries` that got the name `to`, or would. `merged` says if that name had work already |
| `POST /x/projects/rename` | `project`, `to`, `dry_run` (default false) | `sessions`, `events` and `list_entries` that got the name `to`, or would. `merged` says if that name had work already |
| `GET /x/context` | `project`, `limit` (1 to 30, default 8) | `pinned`, `sessions` and `work_state`. Each of `sessions` has up to 10 `files` that it changed, the latest first, and their number in `files_changed`. Notes from imported files (`note:file:…`) are only in `pinned` |
| `GET /x/work-state` | `project`, or `*` for every one, `list`, `include_closed=true` | `lists`. With `*`, each has its `project` |
| `POST /x/work-state` | `project`, `list`, `fields`, `machine`, `account`, `from`: the folder where it was made, refused when that is private, `today`: the day where you are (default: that of UTC). An item with `every` in its fields (`1d`, `2w`, `1m` for a month, `1y`) gets its next day in `due` when its `status` becomes `done`, and is open again | `lists`: the changed list, if still open. `every` when the entry has one. `comes_back`: the next day of an item that was done |
| `POST /x/work-state/rename` | `project`, `list`, `task`: the exact text of an item, `to`: its new text, which no other item of the list may have | `task`, `to` and `lists`: the changed list, if still open |
| `POST /x/work-state/move` | `project`, `list`, `to`: another list, `task`: the exact text of an item, which `to` may not have yet. Without `task` the whole list gets the name `to`, which no list may have yet | `to`, `task`, `entries`: how many were moved, and `lists`: the list `to`, if open |

Every route that takes `project`, except `DELETE /x/project` and `POST /x/projects/rename`, also takes `cwd`, a full folder path. The project is then that of the folder, and
`project` is ignored.

Times and search syntax are the same as in the [MCP tools](mcp-tools.md), without `today` and `yesterday`. Relevance ranks the newest 2,000 matches.

| Status | Meaning |
|---|---|
| 400 | The request is not valid |
| 401 | The token is missing or wrong |
| 404 | Unknown route, session, event, list or project |
| 503 | The API could not do it now, for example because the database is down |

## Events

| Field | Type | Notes |
|---|---|---|
| `uuid` | Text, 1 to 100 characters | Key. An event with a known key is ignored |
| `session_id`, `project`, `machine` | Text | Required |
| `ts` | ISO 8601 time | Required |
| `kind` | `prompt`, `reply` or `tool` | Required |
| `text` | Text | Required |
| `tool`, `cwd`, `account` | Text or null | Optional |
| `client` | Text or null, at most 100 characters | Optional. The AI tool, such as `aider`, `claude-code`, `cline`, `codebuddy`, `codex`, `copilot`, `crush`, `cursor`, `deepagents`, `droid`, `gemini`, `goose`, `gptme`, `grok-build`, `hermes`, `interpreter`, `kilo`, `kimi`, `letta`, `llxprt`, `mastracode`, `nanobot`, `nanocoder`, `omp`, `openclaw`, `opencode`, `openhands`, `pi`, `qwen`, `vibe`, `xum` or `zed`, `note` for a note of the user, or `chatgpt`, `claude-ai`, `gemini-app`, `grok` or `deepseek` for an imported chat |
| `tokens` | A list of [token counts](#token-counts) | Optional. In an export, the first event of a session has those of the session |

Known kinds of [secrets](../explanation/security-model.md) in `text` and in list `fields` are replaced before storing.

`own: true` means that the events ran on the sending machine, so its label replaces that of a synced copy.

## Token counts

One for each answer of a model.

| Field | Type | Notes |
|---|---|---|
| `uuid` | Text, 1 to 300 characters | Key. A known key only raises `output`, when it is higher now |
| `ts` | ISO 8601 time | Required |
| `model` | Text of at most 200 characters, or null | Required |
| `input`, `output`, `cache_read`, `cache_write` | Whole numbers, 0 or more | Required. `input` is what was read anew, without the two parts of the cache |
