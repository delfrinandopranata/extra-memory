# Changelog

[![Latest release](https://img.shields.io/github/v/release/delfrinandopranata/extra-memory?label=release&color=0b5fa5)](https://github.com/delfrinandopranata/extra-memory/releases/latest)
[![Versions: Semantic Versioning](https://img.shields.io/badge/versions-SemVer-0b5fa5)](https://semver.org/)

Notable changes to extra-memory. Versions follow [Semantic Versioning](https://semver.org/). The public interface
is the command line, the MCP tools, the HTTP API, the hooks and the configuration files.

## 2.207.0

### Added

- [`extra-memory session`](docs/reference/cli.md#session) and the page of a session in `extra-memory browse` say what the session cost at your [saved prices](docs/reference/cli.md#tokens). `extra-memory tokens` says it for the sessions with most output. `GET /x/session` and `GET /x/tokens` have the tokens per model of each.

## 2.206.0

### Added

- A [search](docs/reference/cli.md#search) for a mistyped word, such as `serach`, asks "Did you mean: search", when the memory knows no such word but a close one. `browse` offers it as a link, `brief` names it, and AI tools get it too.

## 2.205.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also shows the tokens of each tag, for example of each client, and with your prices what they cost. So do "Numbers" in `extra-memory browse`, the MCP tool `tokens` and `GET /x/tokens`.

## 2.204.0

### Added

- [`extra-memory lists add ops Check the backups --every month`](docs/reference/cli.md#lists) adds a to-do item that comes back: once it is done, it is open again with its next day. AI tools give `every` in the fields of `work_state_write`, and calendar files have such items as repeating events.

## 2.203.0

### Added

- [`extra-memory tokens --during this-month --budget 50`](docs/reference/cli.md#tokens) shows how much of an amount the AI models used at your prices, what is left, and what it comes to at the end of the month if it goes on like this.

## 2.202.0

### Added

- `extra-memory hours --round 15` [rounds each day up](docs/reference/cli.md#hours) to whole quarters of an hour, or to another step, as many bills do. `report` has it too, and AI tools give `round` to `hours`.

## 2.201.0

### Added

- [`extra-memory tokens --prices prices.json --save`](docs/reference/cli.md#tokens) keeps your prices on this machine. From then on `tokens` shows the cost by itself, [`browse`](docs/reference/cli.md#browse) shows it under "Numbers" and, if you tick it, under "Report", and `extra-memory report --prices saved` has it too.

## 2.200.0

### Added

- `extra-memory tag acme --rate 90` saves [what an hour of work for a client costs](docs/reference/cli.md#tag). `hours` and `report` take it with `--tag acme --rate saved`, and `hours --by tag --rate saved` shows every client at its own rate. AI tools give `saved_rate` to `hours`. Exports and backups keep the rates.

## 2.199.0

### Added

- [`extra-memory tokens --prices`](docs/reference/cli.md#tokens) and [`extra-memory report --prices`](docs/reference/cli.md#report) also show what the AI models cost for each project. `GET /x/tokens` has the `models` of each project.

## 2.198.0

### Added

- `extra-memory hours --by session` shows [the sessions that took the most time](docs/reference/cli.md#hours), also with `--rate` and `--csv`. AI tools give `by: "session"` to `hours`.

## 2.197.0

### Added

- [`extra-memory browse`](docs/reference/cli.md#browse) has a page "Report": the work of a week, a month or a year for a client or a colleague, with the price and the tokens if you want. It can be saved as a web page or as Markdown.

## 2.196.0

### Added

- `extra-memory lists --finished --during last-week` shows [the to-do items that were finished](docs/reference/cli.md#lists) in a time, by day.

## 2.195.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Letta Code and the OpenHands CLI. Run `bun client/ingest.ts --all` once on each machine to count the earlier sessions too.

## 2.194.0

### Added

- `extra-memory search --around 2 redis` also shows [what came before and after each result](docs/reference/cli.md#search).

## 2.193.0

### Added

- [`extra-memory tokens --per week` or `--per month`](docs/reference/cli.md#tokens) shows weeks or months in place of days, all of them. The MCP tool `tokens` and `GET /x/tokens` take `per` too.
- `extra-memory tokens --compare` also shows how the tokens, and with `--prices` their cost, differ from the time just before.

## 2.192.0

### Added

- `extra-memory overview --idle 2w --open` shows [the projects that you left unfinished](docs/reference/cli.md#overview): with open to-do items, and without work for that long.

## 2.191.0

### Added

- [`extra-memory report --tokens`](docs/reference/cli.md#report) also shows how many tokens the AI models read and wrote, in total and for each project. `--prices <file>` adds their cost.

## 2.190.0

### Added

- `extra-memory hours --by tag` shows [the hours of every tag at once](docs/reference/cli.md#hours), for example of all clients, also with `--rate` and `--csv`. `--by client` and `--by machine` do it for the AI tools and machines. AI tools give `by` to `hours`, and `GET /x/hours` takes it too.

## 2.189.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Mastra Code, with its earlier sessions. It keeps only the sum of a session, so it counts on the day of its last change.

## 2.188.0

### Added

- `extra-memory hours --tag acme --during this-month --budget 40` shows [how much of an agreed time is used](docs/reference/cli.md#hours), and how much is left or over. AI tools give `budget` to `hours`.

## 2.187.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Deep Agents Code and gptme. Run `bun client/ingest.ts --all` once on each machine to count the earlier sessions of gptme too.

## 2.186.0

### Added

- `extra-memory notes --during last-month` lists [the notes of a time](docs/reference/cli.md#notes), also with `--since`, `--until` and `--machine`.
- `extra-memory notes --markdown > notes.md` saves your notes as one Markdown file, each in full.
- `GET /x/events` takes `until` and `full`.

### Changed

- `extra-memory notes` says when a note goes on, and how to see all of it.

## 2.185.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Hermes Agent, with its earlier sessions. It keeps only the sum of a session, so it counts on the day of its last change.

## 2.184.0

### Added

- `--during last-month` names [a whole day, week, month or year](docs/reference/cli.md#a-day-week-month-or-year) in place of `--since` and `--until`, by the clock of your machine, in every command that takes these two. AI tools give `during` to `hours`, `recap`, `stats` and `tokens`.
- `hours --compare` also compares whole months of your own time zone with whole months.

## 2.183.0

### Added

- The page of a session in `extra-memory browse` shows its [tags](docs/reference/cli.md#tag), with links to the other sessions that have them, and no longer lists them as tool calls.
- `GET /x/session` gives the `tags` of the session, so `extra-memory session --offset` shows them too.

## 2.182.0

### Added

- `extra-memory hours --pause 30` and `report --pause 30` set [the longest pause that still counts as work](docs/reference/cli.md#hours), from 1 to 240 minutes. AI tools give `pause` to `hours`, and `GET /x/hours` takes it too.

## 2.181.0

### Added

- [`extra-memory tokens --prices prices.json`](docs/reference/cli.md#tokens) shows what each model cost, at the prices in your own file.

## 2.180.0

### Added

- `extra-memory hours --compare` also shows [how much more or less you worked](docs/reference/cli.md#hours) than in the time just before, in all and per project. AI tools give `compare` to `hours`.

## 2.179.0

### Added

- [`extra-memory session`](docs/reference/cli.md#session), the page of a session in `extra-memory browse` and the MCP tool `session` show how many tokens the session took.

## 2.178.0

### Added

- `extra-memory export --since 2026-12-01 --until 2027-01-01` saves only [the sessions with work in that time](docs/reference/cli.md#export), also with `--project`, `--tag` and `--markdown`.

## 2.177.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Factory droid and Mistral Vibe. They keep only the sum of a session, so it counts on the day of its last change.

## 2.176.0

### Added

- `extra-memory sessions --csv` prints every session that fits as [a table for a spreadsheet](docs/reference/cli.md#sessions), with its time, project, tags and title.

### Fixed

- A name of a project that begins with a sign such as `=` is no formula any more in the table of `hours --csv`.

## 2.175.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Copilot CLI, Grok Build and Kimi Code. Run `bun client/ingest.ts --all` once on each machine to count their earlier sessions too.

## 2.174.0

### Changed

- `extra-memory session` shows the tags of a session in its first lines, also with `--markdown` and `--html`.

### Fixed

- The name and the tags of a session showed as tool calls in `session` and `follow`, and `stats` counted them as work.

## 2.173.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens), "Numbers" in `extra-memory browse` and the MCP tool `tokens` show the 10 sessions with the most output.

## 2.172.0

### Added

- `extra-memory note --tag acme <text>` gives a note a [tag](docs/reference/cli.md#tag) at once, and `extra-memory notes --tag acme` lists the notes with it. AI tools give `tags` to `remember`.
- `GET /x/events` takes `tag`.

### Fixed

- `extra-memory notes` and the notes in the browser listed each tag and name of a note as a note of its own.

## 2.171.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts Cline, Gemini CLI, Kilo Code, OpenClaw and opencode. Run `bun client/ingest.ts --all` once on each machine to count the earlier sessions of Cline and OpenClaw too.

## 2.170.0

### Added

- AI tools can ask for the work of one [tag](docs/reference/cli.md#tag) in `file`, `files`, `commands` and `stats` too. `stats` also takes `machine`, `client` and `until`. See [the MCP tools](docs/reference/mcp-tools.md).
- `extra-memory standup --tag acme` sums up only the sessions with that tag.

### Fixed

- `recover`, `changes` and `file --diff` took more than a second for each stored change to a file of one long line, such as minified code. They now take milliseconds.

## 2.169.0

### Added

- "Numbers" in `extra-memory browse` shows the tokens that the AI tools used.
- AI tools can look up how many tokens were used, with the new MCP tool [`tokens`](docs/reference/mcp-tools.md).

## 2.168.0

### Added

- `--tag` in `commands`, `files`, `file`, `code`, `links`, `prompts` and `stats` shows only the work of [sessions with that tag](docs/reference/cli.md#tag), such as `extra-memory files --tag acme --project '*'`.

## 2.167.0

### Added

- [`extra-memory tokens`](docs/reference/cli.md#tokens) also counts CodeBuddy Code, Oh My Pi, Pi and Qwen Code. Run `bun client/ingest.ts --all` once on each machine to count their earlier sessions too.

## 2.166.0

### Added

- The Tab key completes the names of your projects, tags, machines and AI tools after `--project`, `--tag`, `--machine` and `--client`, in zsh, bash and fish. In fish, [write the script again](docs/reference/cli.md#completion).

## 2.165.0

### Added

- `extra-memory tokens` shows [how many tokens the AI tools used](docs/reference/cli.md#tokens), per model, day, project, AI tool and machine. It counts Claude Code, Codex CLI and Open Interpreter. Run `bun client/ingest.ts --all` once on each machine to count earlier sessions too. Backups and exports hold the counts.

## 2.164.0

### Added

- `extra-memory delete --tag acme` deletes every session [with one tag](docs/reference/cli.md#delete), for example all work for a client when the contract ends. It shows what would go, and asks first.

## 2.163.0

### Changed

- On a Postgres server, `extra-memory search --exact` and a search for Chinese, Japanese or Thai words take about 0.3 instead of 1.3 to 2.4 seconds with 1,000,000 events when they have to read everything. They no longer write up to 1.5 GB to the disk of the database for it.

## 2.162.0

### Added

- `extra-memory export --tag acme` saves only the sessions [with one tag](docs/reference/cli.md#export), for example all work for one client, also with `--markdown`.

## 2.161.0

### Added

- `extra-memory resume --pick` lists the newest sessions, or those with the words that you give, and [asks which one to go on with](docs/reference/cli.md#resume).

## 2.160.0

### Added

- AI tools can give sessions tags when you ask for it, with the new MCP tool [`tag`](docs/reference/mcp-tools.md).
- The MCP tool `sessions` takes `untagged`, to find the sessions without a tag.

## 2.159.0

### Added

- `extra-memory search --per session` shows [each session once](docs/reference/cli.md#search), with the number of its matches. The MCP tool `search` and the search in `browse` can do it too.

## 2.158.0

### Added

- AI tools can look up how long you worked, for a project or a tag, with the new MCP tool [`hours`](docs/reference/mcp-tools.md).
- The MCP tool `recap` takes a `tag`.

## 2.157.0

### Changed

- `extra-memory when` is about 5 times as fast for Chinese, Japanese and Thai words: 0.8 instead of 4.4 seconds with 1,000,000 events on a Postgres server.
- `extra-memory prompts <word>` takes 0.9 instead of 2.4 seconds there.

## 2.156.0

### Added

- `extra-memory sessions --untagged` lists the sessions [without a tag](docs/reference/cli.md#sessions), to find what is missing in a report.

## 2.155.0

### Added

- `extra-memory browse` shows how much was done per day, project, AI tool and machine, and what takes the disk space.
- A search there leads to the days, weeks or months in which the words came up.

## 2.154.0

### Added

- `extra-memory tag acme --project shop --new` gives every new session of a project [the tag](docs/reference/cli.md#tag) from now on. Exports and backups keep that.

## 2.153.0

### Added

- `extra-memory browse` puts past work about a subject into one text, to copy into an AI chat that cannot read the memory.
- A session can be saved from there as a web page or as Markdown.

## 2.152.0

### Added

- `extra-memory report --rate 90` has [what the time costs](docs/reference/cli.md#report), in total and for each project.

## 2.151.0

### Added

- `extra-memory browse` shows your notes and what is pinned.
- It also shows what was asked more than once, with a link to the last time.

### Fixed

- The memory closed the connection when an answer took more than 10 seconds, such as for `compact`, `machines rename` or a first look at
  a large memory. It now waits for the answer.

## 2.150.0

### Added

- `extra-memory hours --rate 90` shows what the hours cost, also [in the table for a spreadsheet](docs/reference/cli.md#hours).

## 2.149.0

### Added

- `extra-memory browse` shows where every project stands: its last work and what is open.
- It also shows the web addresses in the memory, of every project, of one or of one session.

## 2.148.0

### Added

- `extra-memory tag acme --project shop` gives every session of a project [a tag](docs/reference/cli.md#tag), or only those of a time.
- The guide [Report your work and hours](docs/how-to/report-work.md) makes a time sheet and a report for a client.

## 2.147.0

### Added

- The search in `extra-memory browse` can keep to a tag or to the exact text, and show the oldest or the best matches first. Without a match, it offers a
  wider search. Sessions show their tags, and a tag leads to its sessions.

## 2.146.0

### Added

- `extra-memory report --tag acme` makes a [report](docs/reference/cli.md#report) of the sessions with one tag, for example for one client over several projects.

## 2.145.0

### Added

- `extra-memory browse` shows the code that the AI tools gave in their replies. Find it by its words and language.
- "Days" in `extra-memory browse` says how long was worked on each day and in the whole week.

## 2.144.0

### Added

- `extra-memory tag <tag> --to <new tag>` gives [a tag](docs/reference/cli.md#tag) another name in every session, or makes two tags one.

## 2.143.0

### Changed

- `hours` and `report` answer faster with a large memory. With a million events, the hours of a whole year take 1.3 seconds instead of 3.5, and those
  of one project 0.06 instead of 0.18.

### Fixed

- The hours of a day with several projects could be a second or two off, because the time of each project was rounded before it was added up.

## 2.142.0

### Added

- The MCP server has the [prompts](docs/reference/mcp-tools.md#prompts) `standup` and `report`: the AI tool writes what you say in a meeting, or a report to
  send, from the stored work.

## 2.141.0

### Added

- In `extra-memory browse`, a session shows the command that goes on with it in its AI tool, and leads to the other sessions that changed the same
  files.

## 2.140.0

### Added

- `extra-memory lists move <list> <task> --to <other list>` puts a to-do item into [another list](docs/reference/cli.md#lists), and `lists rename <list> --to <name>`
  gives a list another name.

## 2.139.0

### Added

- `extra-memory browse` shows the shell commands that the AI tools ran, of every project, of one or of one session. Find them by their words, with the
  latest or the most often run first. Each one leads to its last run.

## 2.138.0

### Added

- `extra-memory report --html` writes the [report](docs/reference/cli.md#report) as a web page, to print or to save as PDF.

## 2.137.0

### Added

- `extra-memory browse` finds the session that wrote a line of a file, with what was asked there and what the AI answered. Paste the line in the
  history of the file.

## 2.136.0

### Added

- [`extra-memory report`](docs/reference/cli.md#report) sums up the work of a week, a month or any time as one text to send: hours, finished to-do items,
  what was worked on and what is open, per project.

## 2.135.0

### Added

- HTTP API: [`GET /x/session`](docs/reference/http-api.md) takes `changed`, and then gives only the calls that changed a file.

### Changed

- `extra-memory recover`, `changes` and `file --diff` are faster in long sessions: the memory sends only the calls that changed the file.

## 2.134.0

### Added

- `extra-memory lists edit <list> <task> --to <text>` [corrects the text of a to-do item](docs/reference/cli.md#lists), which keeps its status, its day and its place.

## 2.133.0

### Added

- [`extra-memory recover --in <folder>`](docs/reference/cli.md#recover) writes every file that an AI changed and that is gone into a new folder, or one
  file with its path.

## 2.132.0

### Added

- `extra-memory hours --per week` and `--per month` [add the days up](docs/reference/cli.md#hours), also as a table with `--csv`.

## 2.131.0

### Added

- [`extra-memory recover`](docs/reference/cli.md#recover) without a path lists the files that an AI changed in this project and that are gone now.

## 2.130.0

### Added

- [`extra-memory overview`](docs/reference/cli.md#overview) shows where every project stands: the last work, and the to-do items that are open or overdue.

## 2.129.0

### Added

- `extra-memory browse` shows the text of a file as the AI tools left it, also when the file is gone. Open it from the history of the file.
- `extra-memory browse` shows the day by which a to-do item is due, with what is due first at the top.

### Fixed

- The MCP tool `file` with `line` or `recover` found nothing when the AI tool ran in a folder below the root of the repository.

## 2.128.0

### Added

- `extra-memory lists --calendar` writes the to-do items that have a due day as a [calendar file](docs/reference/cli.md#lists), for any calendar app.

## 2.127.0

### Added

- The MCP tool [`file`](docs/reference/mcp-tools.md) has `recover`, so you can ask the AI to bring back a file that was deleted, overwritten or never
  committed. It gets the text that [`extra-memory recover`](docs/reference/cli.md#recover) prints, and what is missing in it.

## 2.126.0

### Added

- `extra-memory commands --script` writes the [commands of a session](docs/reference/cli.md#commands) as a shell script, in the order they ran.

## 2.125.0

### Added

- [`extra-memory recover <path>`](docs/reference/cli.md#recover) prints a file as the AI tools left it, from their stored changes: for a file
  that was deleted, overwritten or never committed. `--until` gives it as it was before a time.

## 2.124.0

### Added

- `extra-memory lists import <list> TODO.md` takes over the [check boxes of a Markdown file](docs/reference/cli.md#lists) as a to-do list, and
  `lists --markdown` writes them.

### Fixed

- A new session with only pinned work no longer gets an empty heading "Recent sessions".

## 2.123.0

### Added

- `extra-memory browse` shows what a session changed in the files, with the added and removed lines in colour. Open it from a session or from the
  history of a file.

## 2.122.0

### Added

- [`extra-memory standup`](docs/reference/cli.md#standup) sums up the last day with work and today, and names what is overdue, due today or in
  progress, as short Markdown for a meeting or a message.

## 2.121.0

### Added

- `extra-memory why --commit HEAD` shows which sessions made a commit, in any AI tool and on any machine, and which of its files each changed.

## 2.120.0

### Added

- To-do items can have a day by which they are due: `extra-memory lists add release Test on a Mac --due 2027-01-31`. New AI sessions see it, with what
  is due first on top, and an AI can set it too. `extra-memory lists --due 7d --project '*'` shows what is due in the next 7 days, or
  overdue, in every project.

## 2.119.0

### Changed

- What an AI writes into files is stored up to 20,000 characters for each change, instead of 1,500. So `changes`, `file --diff`, `why` and
  `search` know the rest of a new file too. This is for new sessions: what is stored already stays as it is, and the
  database grows faster.

## 2.118.0

### Added

- A pin can end by itself: `extra-memory pin <id> --until 2027-01-31`, or `3d` for three days from now. So can that of a
  [new note](docs/how-to/keep-something-in-view.md), with `note --pin --until`.

## 2.117.0

### Added

- `extra-memory why src/main.ts:42` shows which session wrote a line of a file, in any AI tool and on any machine, with what was asked
  there and what the AI answered.
- An AI can ask which session wrote a line of a file, and why: the [`file`](docs/reference/mcp-tools.md) tool takes `line`, the text of the line.

## 2.116.0

### Added

- [`extra-memory when`](docs/reference/cli.md#when) shows in which days, weeks or months something came up, with the first and the last
  session about it.

## 2.115.0

### Added

- Past sessions can be attached to a prompt: the MCP server offers the newest ones of the project as
  [resources](docs/reference/mcp-tools.md#resources). In Claude Code, type `@` and a word of the first prompt.

## 2.114.0

### Added

- `extra-memory search --oldest` shows the oldest matches first, to see when something first came up. So does `sort: "oldest"` in the
  [`search` tool](docs/reference/mcp-tools.md).

## 2.113.0

### Changed

- A large memory answers faster. With one million events on a Postgres server, a new session gets its recent work in 2 ms instead of 190, and a prompt
  that brings up nothing waits 5 ms instead of 800. `links` and `code` take 1 ms instead of 900 when there are few of them.
- The first start after the update adds two small indexes, which takes about a second for a million events.

### Fixed

- After a few searches of the same kind, a Postgres server could take up to 2 seconds for each, longer than the hook before a prompt waits. So past
  work was missing there.

## 2.112.1

### Security

- `extra-memory redact <text>` also removes a text with a quote, a backslash or a line break from tool calls, and one with
  letters such as ö from tools that write them as a code. These stayed stored before, while the command said that the text
  was removed. If you removed such a text, run the command again.

### Fixed

- `extra-memory keep <time>` and `delete --before` no longer delete your own notes. `delete --before <time> --client note` does.

## 2.112.0

### Added

- `extra-memory import <folder>` adds the [Markdown files](docs/how-to/add-markdown-files.md) of a folder as notes, such as
  decisions, runbooks or an Obsidian vault. Another import brings the notes up to date.

## 2.111.0

### Added

- [Deep Agents Code](docs/reference/supported-tools.md) is supported: `extra-memory install deepagents` adds its hooks and the MCP server.
  Its chats are stored with their tool calls and subagents, past work is recalled, and `resume` opens a chat again.
- The MCP tools that only read say so, so an AI tool that asks before each call can run them without a question.

## 2.110.0

### Changed

- `extra-memory --help` groups the commands by what you want to do, and so does the [reference](docs/reference/cli.md).

### Added

- `extra-memory help <word>` lists the commands that have to do with a word, such as `extra-memory help password`.

## 2.109.0

### Added

- [nanobot](docs/reference/supported-tools.md) is supported: `extra-memory install nanobot` adds the MCP server, and a skill that tells the AI
  to search first. Your chats on this machine are stored with their tool calls and subagents, and `resume` opens a chat again.

## 2.108.0

### Added

- [`extra-memory brief`](docs/reference/cli.md#brief) collects past work about a subject as one Markdown text, to paste into an AI chat
  that cannot read the memory.

## 2.107.0

### Added

- [gptme](docs/reference/supported-tools.md) is supported: `extra-memory install gptme` adds a plugin and the MCP server.
  Its chats are stored with their tool calls and subagents, past work is recalled, and `resume` opens a chat again.

## 2.106.0

### Added

- [`extra-memory space`](docs/reference/cli.md#space) shows what takes the disk space of the memory: projects, AI tools and the largest sessions.

## 2.105.0

### Added

- [Mastra Code](docs/reference/supported-tools.md) is supported: `extra-memory install mastracode` adds a plugin and the MCP server.
  Its chats are stored with their tool calls and subagents, past work is recalled, and `resume` opens a chat again.

## 2.104.0

### Added

- `search`, `recap` and `hours` take `--tag`, for only the sessions with a [tag](docs/reference/cli.md#tag), in the terminal. The `search`
  tool takes `tag` too.

## 2.103.0

### Added

- [LLxprt Code](docs/reference/supported-tools.md) 0.11 is supported: `extra-memory install llxprt` adds hooks and the MCP server.
  Its sessions are stored with their tool calls, one-off runs with prompt and reply, past work is recalled, and `resume` opens a session again.

## 2.102.0

### Added

- [`extra-memory tag`](docs/reference/cli.md#tag) gives a session tags of your own, and `sessions --tag` lists the sessions with one,
  in every project. The `sessions` tool takes `tag` too.

## 2.101.0

### Added

- [Aider](docs/reference/supported-tools.md) is supported: `extra-memory install aider` stores its chats with their edits and
  commands. Aider cannot use MCP servers, so past work is brought up with `/run extra-memory search "words"`.

## 2.100.0

### Added

- [`extra-memory code`](docs/reference/cli.md#code) lists the code that an AI gave in its replies, by words and language.
  `--raw` prints only the first match, to save it in a file.

## 2.99.0

### Added

- [Hermes Agent](docs/reference/supported-tools.md) is supported: `extra-memory install hermes` adds hooks and the MCP server.
  Its sessions are stored with their tool calls and subagents, past work is recalled, and `resume` opens a session again.

## 2.98.0

### Added

- [`extra-memory hours`](docs/reference/cli.md#hours) shows how long was worked on each day and project, without the pauses.
  `--csv` prints it for a spreadsheet.

## 2.97.0

### Added

- [`extra-memory uninstall <tool>`](docs/reference/cli.md#uninstall) disconnects an AI tool: it takes out the hooks, the plugin and
  the MCP server, and leaves your other settings and comments as they are. New sessions of that tool are no longer stored.

## 2.96.0

### Added

- [`extra-memory file <path> --diff`](docs/reference/cli.md#file) shows how a file changed over the sessions that changed it, as a diff.

## 2.95.0

### Added

- [Nanocoder](docs/reference/supported-tools.md) is supported: `extra-memory install nanocoder` adds hooks and the MCP server.
  Its sessions are stored with their tool calls, past work is recalled, and `resume` opens a session again.
- `files`, `file` and `changes` know the files that Nanocoder changed, and `commands` the commands it ran.

## 2.94.0

### Added

- [`extra-memory changes`](docs/reference/cli.md#changes) shows what a session changed in the files, as a diff. It reads the edit tools
  of every supported AI tool.

## 2.93.0

### Added

- The MCP server has [prompts](docs/reference/mcp-tools.md#prompts), which AI tools show as commands. In Claude Code,
  `/mcp__extra-memory__continue` goes on with the last session of the project, also when it ran in another tool or on another
  machine. `find`, `recap`, `open` and `remember` are the others.

## 2.92.0

### Added

- [`extra-memory sessions --unfinished`](docs/reference/cli.md#sessions) lists the work that was cut off before the AI gave its last
  reply, by a crash, a limit or Ctrl+C. The `sessions` tool and `GET /x/sessions` take `unfinished` too.

## 2.91.0

### Added

- [`extra-memory resume --in codex`](docs/reference/cli.md#resume) goes on with a session in another AI tool, also when it ran on
  another machine. The tool gets the last prompts and the last reply, and can read the rest. 16 tools can be started this way.

## 2.90.0

### Added

- [`extra-memory start`](docs/reference/cli.md#start) shows what a new AI session gets from the memory, and its length.
  `start 3` gives it fewer recent sessions, `start off` nothing.

## 2.89.0

### Added

- [Xum](docs/reference/supported-tools.md), called Mux before, is supported: `extra-memory install xum` adds the MCP server, which
  also stores its chats, with those of subagents. A chat belongs to the project, and not to the copy of it that Xum works in.
- `files` and `file` know the files that Xum changed, and `commands` the commands it ran.

## 2.88.0

### Added

- [`extra-memory doctor --backups`](docs/reference/cli.md#doctor) reads the newest backup on the machine from the first line to the
  last, as a restore would, so you know that it works before you need it.

## 2.87.0

### Added

- [Grok Build](docs/reference/supported-tools.md), the command-line tool of xAI, is supported: `extra-memory install grok-build` adds
  the hooks and the MCP server. Its sessions and subagents are stored, past work comes with the first tool call of an answer, and
  `resume` opens a session again.
- `commands` knows the commands that Grok Build ran.

## 2.86.0

### Added

- [`extra-memory sessions payment retries`](docs/reference/cli.md#sessions) lists only the sessions with these words in their name or
  first prompt.

## 2.85.0

### Added

- `--often` for [`commands`](docs/reference/cli.md#commands), [`files`](docs/reference/cli.md#files) and
  [`links`](docs/reference/cli.md#links) lists what was run, changed or named most, and not what was last. The MCP tools `commands`
  and `files` have it as `sort`.
- `extra-memory files <words>` lists only the changed files with those words in their path.

## 2.84.0

### Added

- [`extra-memory session <id> --html`](docs/reference/cli.md#session) prints a whole session as one web page, to share or print. It
  works without a network and has no scripts.

## 2.83.0

### Added

- [Letta Code](docs/reference/supported-tools.md) is supported: `extra-memory install letta` adds a mod. Its conversations are stored, past
  work comes with your prompts, its agents can search the memory, and `resume` opens a conversation again.

## 2.82.0

### Added

- [`extra-memory notes`](docs/reference/cli.md#notes) lists your notes, and `extra-memory note --edit <id> <text>` changes one. It keeps
  its id, time and pin.

## 2.81.0

### Added

- [Open Interpreter](docs/reference/supported-tools.md), a fork of Codex CLI, is supported: `extra-memory install interpreter` adds
  the hooks and the MCP server. Its sessions are stored, past work comes with your prompts, and `resume` opens a session again.
  It was tested with Codex CLI in its place, not with the program itself.

## 2.80.0

### Added

- [`extra-memory prompts`](docs/reference/cli.md#prompts) lists what you asked more than once, the most often first: a sign that it
  belongs in the instructions of your AI tool, or in a command of its own.

## 2.79.0

### Added

- [Oh My Pi](docs/reference/supported-tools.md) is supported: `extra-memory install omp` adds an extension and the MCP server. Its
  sessions and subagents are stored, past work comes with your prompts, and `resume` opens a session again.
- `files`, `file` and `related` know the files that Oh My Pi's edit tool changed.

## 2.78.0

### Added

- [`extra-memory doctor`](docs/reference/cli.md#doctor) shows the newest stored session of each AI tool on this machine, so a tool that
  stopped storing stands out.

## 2.77.0

### Added

- The [OpenHands CLI](docs/reference/supported-tools.md) is supported: `extra-memory install openhands` adds its hooks and the MCP
  server. Its conversations are stored, past work comes with your prompts, and `resume` opens a conversation again.

### Changed

- The [MCP tools](docs/reference/mcp-tools.md) `search` and `session` name their filter for prompts, replies or tool calls `only`
  instead of `kind`. The old name still works.

### Fixed

- The MCP server no longer stops the OpenHands CLI, which fails at every prompt when a tool has an argument named `kind`.

## 2.76.0

### Added

- [`extra-memory follow`](docs/reference/cli.md#follow) shows new work of every machine and AI tool as it is stored, until Ctrl+C.
  `GET /x/events` gives the newest events to other programs.

## 2.75.0

### Added

- The [MCP server](docs/reference/mcp-tools.md) supports MCP 2026-07-28, the version without a handshake. AI tools with the
  older versions connect as before.

### Changed

- A tool that asks for an MCP version that the server does not know gets 2025-11-25 as the answer, instead of its own question
  back.

### Fixed

- `setup` waits up to 3 minutes for the first start of the memory, instead of one, so that it does not fail on a slow machine.

## 2.74.0

### Added

- [`extra-memory name <id> <words>`](docs/reference/cli.md#name) gives a session a name. Every list shows it in place of the first
  prompt, search finds it, and exports keep it.

## 2.73.0

### Added

- [goose](docs/reference/supported-tools.md) is supported: `extra-memory install goose` adds its hooks and the MCP server. Its
  sessions, with their tool calls and subagents, are stored, also from before the install, and `extra-memory resume` opens a
  session again. Its hooks cannot add text to a prompt, so the AI is told to search past work first.

## 2.72.0

### Added

- [`extra-memory move <id> <project>`](docs/reference/cli.md#move) puts a session in another project, such as one that began in the
  wrong folder. What the session still does goes there too.

## 2.71.0

### Fixed

- Cline, CodeBuddy Code, Factory droid, Kilo Code, Kimi Code, Mistral Vibe, OpenClaw, Pi and Qwen Code are no longer asked to
  store a session with `remember` when extra-memory already stores it, which left a second copy in memory.
- A note stored with `remember` carries the name that the tool's sessions have, such as `codex` instead of
  `codex-mcp-client`, so `--client` finds both.

## 2.70.0

### Added

- [`extra-memory keep 365d`](docs/reference/cli.md#keep) deletes sessions by themselves a year after their last work. Nothing is
  deleted until you choose a time. Pinned sessions stay.

## 2.69.0

### Added

- [Crush](docs/reference/supported-tools.md) is supported: `extra-memory install crush` adds its hook and the MCP server. Its
  sessions, with their tool calls and subagents, are stored, also from before the install, and `extra-memory resume` opens a
  session again. Its hooks cannot add text to a prompt, so past work comes only when the AI searches for it.

## 2.68.0

### Added

- [`extra-memory export <folder> --markdown`](docs/reference/cli.md#export) writes every session as a Markdown file, in a folder
  per project, to read or search in an editor or a notes app. A second run writes only the sessions that went on.

### Fixed

- When a memory does not start with a new token, `setup --new-token` waits until it answers with the old one again.

## 2.67.0

### Added

- [Factory droid](docs/reference/supported-tools.md) is supported: `extra-memory install droid` adds its hooks and the MCP
  server. Its sessions, with their tool calls, are stored, also from before the install, its prompts get past work, and
  `extra-memory resume` opens a session again.

## 2.66.0

### Added

- [`extra-memory setup --new-token`](docs/how-to/replace-the-token.md) replaces the token of the memory, for when someone may
  know the old one or a machine was lost. The old one stops working at once.

## 2.65.0

### Added

- [CodeBuddy Code](docs/reference/supported-tools.md) is supported: `extra-memory install codebuddy` adds its hooks and the MCP
  server. Its sessions, with their tool calls and subagents, are stored, also from before the install, its prompts get past
  work, and `extra-memory resume` opens a session again.

## 2.64.0

### Added

- [`extra-memory links`](docs/reference/cli.md#links) lists the web addresses in past prompts, replies and tool calls: "which
  page was that?" `extra-memory links github issues` finds one by its words.

## 2.63.0

### Added

- [Cline](docs/reference/supported-tools.md) is supported: `extra-memory install cline` adds a plugin and the MCP server. Its
  sessions, with their tool calls and subagents, are stored, also from before the install, its prompts get past work, and
  `extra-memory resume` opens a session again. Chats that Cline answers in a messenger and scheduled runs are left out.

## 2.62.0

### Added

- [`extra-memory search --tool WebFetch`](docs/reference/cli.md#search) looks only at the calls of one tool. The MCP tool
  `search` has `tool` too.
- [`extra-memory stats`](docs/reference/cli.md#stats) ends with the size of the database.

## 2.61.0

### Added

- [Kilo Code](docs/reference/supported-tools.md) is supported: `extra-memory install kilo` adds its plugin and the MCP server.
  Its sessions, with their tool calls, are stored, its prompts get past work, and `extra-memory resume` opens a session again.

## 2.60.0

### Added

- [`extra-memory search --exact`](docs/reference/cli.md#search) finds a text as it stands, with its punctuation and capitals:
  for code, error messages and ids. The MCP tool `search` has `exact` too.

## 2.59.0

### Added

- [OpenClaw](docs/reference/supported-tools.md) is supported: `extra-memory install openclaw` adds the MCP server and writes a
  plugin, which you approve once in OpenClaw. What you typed is stored, with the answers and tool calls, also from before the
  install. Messages of other people and scheduled runs are left out. Past work is added only to prompts from OpenClaw's
  terminal and Control UI, never in a chat channel.

## 2.58.0

### Added

- [`extra-memory related`](docs/reference/cli.md#related) shows the earlier and later sessions that changed the same files as a
  session, so you find the work that belongs together.

## 2.57.0

### Added

- [Mistral Vibe](docs/reference/supported-tools.md) is supported: `extra-memory install vibe` adds its hooks and the MCP server.
  Its sessions, with their tool calls, are stored, also those from before the install, its prompts get past work, and
  `extra-memory resume` opens a session again.

## 2.56.0

### Added

- [`extra-memory commands`](docs/reference/cli.md#commands) and the MCP tool `commands` list the shell commands that were run,
  each once: "how did we deploy this?" `extra-memory commands docker build` finds one by its words.

## 2.55.0

### Added

- [Pi](docs/reference/supported-tools.md) is supported: `extra-memory install pi` adds an extension and the MCP server. Its
  sessions, with their tool calls, are stored, its prompts get past work, and `extra-memory resume` opens a session again.

## 2.54.0

### Added

- [`extra-memory compact`](docs/reference/cli.md#compact) gives the disk space of deleted sessions back.

### Fixed

- The built-in database never used the space of deleted and replaced rows again, so it only grew. New work now takes that space.

## 2.53.0

### Added

- `extra-memory import` also reads your [chats of the Gemini app, Grok and DeepSeek](docs/how-to/add-chatgpt-and-claude-chats.md),
  from the zip file that Google Takeout, xAI or DeepSeek gives you.

### Fixed

- `import` took an export of DeepSeek for one of ChatGPT, and found nothing in it.

## 2.52.0

### Added

- A new session of an AI tool gets the names of [the files that each recent session changed](docs/reference/hooks.md), in one
  short line. `extra-memory context` and the MCP tool `context` show them too.

## 2.51.0

### Added

- [Kimi Code](docs/reference/supported-tools.md) is supported: `extra-memory install kimi` adds its hooks and the MCP server.
  Its sessions, with their tool calls and subagents, are stored, new sessions get the recent work of their project, and
  `extra-memory resume` opens a session again.

## 2.50.0

### Added

- `extra-memory machines` lists the machines whose work is stored, and `machines rename <name> <new name>`
  [renames one](docs/reference/cli.md#machines), for when its host name changed.

## 2.49.0

### Added

- What subagents of [Qwen Code](docs/reference/supported-tools.md) say and change is stored too, as part of the session that
  started them. Subagents that finished while 2.47.0 or 2.48.0 ran stay left out.

## 2.48.0

### Added

- `extra-memory delete --before <time> --project <name>` [deletes old sessions](docs/how-to/delete-memory.md#delete-old-sessions),
  of one project or of all, one machine or one AI tool. Pinned sessions stay. `--dry-run` says how many would go.

## 2.47.0

### Added

- [Qwen Code](docs/reference/supported-tools.md) is supported: `extra-memory install qwen` adds its hooks and MCP server. Its
  sessions are stored with their tool calls, past work is recalled, and `resume` opens its sessions again.

## 2.46.0

### Added

- `extra-memory stats` counts [the work of each day](docs/reference/cli.md#stats), and takes `--machine`, `--client` and `--until`.

## 2.45.0

### Added

- The pages of [`extra-memory browse`](docs/reference/cli.md#browse) show what was done on each day, one week at a time, and the
  open to-do lists of every project.

## 2.44.0

### Changed

- When no text has all the words of a [search](docs/reference/cli.md#search), the answer names one with fewer of them that
  has matches, such as `cart bug` for `cart bug friday`. The AI tools get it too, as `try`.

## 2.43.0

### Added

- The pages of [`extra-memory browse`](docs/reference/cli.md#browse) show the changed files, of a project, a time or one session.
  Each file leads to the sessions that changed or read it, and each of those to the change itself.

## 2.42.0

### Added

- `extra-memory recap` names [the files that each session changed](docs/reference/cli.md#recap) on that day. The MCP tool
  `recap` and `GET /x/recap` give them too.
- `extra-memory lists --project '*'` shows [the open to-do lists of every project](docs/reference/cli.md#lists). The AI tools
  can do so too, with `project: "*"` in the MCP tool `work_state_read`.

## 2.41.0

### Added

- `extra-memory browse` opens your memory [in the browser](docs/reference/cli.md#browse): search it, and read whole sessions and
  open to-do lists. The pages only read, are open to one browser on this machine, and end with the command. They hold no
  scripts, and work with a keyboard, a screen reader, large text and dark mode.

## 2.40.0

### Added

- `extra-memory redact <text>` [removes a text you name](docs/reference/cli.md#redact), such as a name or a password, from
  everything that is stored. `redact -` reads it from standard input, so that it is not in your shell's history.
- Searches find words by their beginning: `extra-memory search 'deploy*'` also finds `deployed` and `deployment`. It works for
  the AI tools too. See the [search syntax](docs/reference/mcp-tools.md#search-syntax).
- `extra-memory search <words> --session <id>` searches [one session](docs/reference/cli.md#search), however long it is. The AI
  tools can do so too, with `session` in the MCP tool `search`.
- `extra-memory files` [lists the files that were changed](docs/reference/cli.md#files), latest first, by project, session, day,
  machine or AI tool. The AI tools can do so too, with the MCP tool `files`.
- `extra-memory export --project <name>` saves [one project](docs/reference/cli.md#export) to a file, to give to someone or to
  move to another memory. Your other projects, folder settings and ids of deleted sessions are not in it.
- Tokens of Cloudflare, Vercel, Databricks, Atlassian, Doppler, HashiCorp Vault, Grafana, Postman, PlanetScale, Figma,
  Replicate, Perplexity and RubyGems, Slack app tokens and all kinds of GitLab tokens are removed before text is stored. To
  remove them from older text, run `extra-memory redact`.
- When a search finds nothing, it says whether longer words match, such as `deploy*` for `deploy`. The AI tools get the same
  hint, as `try`.

### Changed

- A search on one machine or in one AI tool no longer slows down when that has little work: with 1 million events, the slowest
  such search took 1.4 seconds and now takes under 10 ms. The first start after the update adds two indexes. That takes about a
  second for 150,000 events.

## 2.39.0

### Added

- `extra-memory doctor --fix` [repairs what it finds](docs/reference/cli.md#doctor): it adds missing hooks and stores sessions
  that wait, then checks again. With `--dry-run` it only says what it would do.

## 2.38.0

### Added

- `extra-memory copies on` makes a machine that uses the memory of another one keep a daily copy of all of it. If the host
  is lost, [the memory goes on from that copy](docs/how-to/survive-the-loss-of-the-host.md). `doctor` reports copies that are too old.

## 2.37.0

### Added

- `extra-memory recall <prompt>` shows [what a prompt brings up](docs/reference/cli.md#recall): the words that are searched
  for, and the past sessions that the AI tool gets to see. `recall --off` turns this off for the AI tools of a machine, and
  `recall --on` turns it on again.

## 2.36.0

### Added

- `extra-memory resume` goes on with the newest session of the folder you are in: it
  [starts the AI tool](docs/reference/cli.md#resume) where that session ran. `extra-memory resume <id>` opens one that you found.
- `extra-memory pin <id>` shows a session or note to every new session of its project, also when newer work would push it
  out of the recent sessions. `note --pin <text>` stores a note and pins it at once.
  See [Keep something in view](docs/how-to/keep-something-in-view.md).
- Exports and backups hold the pins.
- `extra-memory import` reads the data export of ChatGPT and of Claude, as a zip file or an unpacked folder, so that
  searches find those chats too. See [Add your ChatGPT and Claude chats](docs/how-to/add-chatgpt-and-claude-chats.md).

### Fixed

- Search finds a part of a Chinese, Japanese, Thai, Lao, Khmer or Burmese text. These have no spaces between words, so
  before only a whole run of characters matched. Such a search reads the texts instead of the index, so it is slower on a
  large memory. Nothing has to be rebuilt.
- Prompts in these languages bring up past work.

## 2.33.0

### Added

- `extra-memory file <path>` shows [which past sessions changed or read a file](docs/reference/cli.md#file), on every machine
  and in every AI tool, with what was asked then. `--changed` leaves out sessions that only read or named it. AI tools have
  it as the MCP tool `file`, to learn why a file is as it is before they change it.
- `extra-memory session` ends with the command that [goes on with the session](docs/reference/cli.md#session) in its own AI
  tool: Claude Code, Codex CLI, Copilot CLI, Gemini CLI or opencode. With `--json` it is in `resume`.
- More kinds of secrets are removed before text is stored: tokens of Discord, Docker, DigitalOcean, Groq, Hugging Face,
  Linear, Notion, PyPI, SendGrid, Shopify, Supabase, Tailscale, Telegram and xAI, Slack webhooks, Google client secrets,
  age keys and the header `X-Api-Key`. To remove them from text that is already stored, run `extra-memory redact`.

### Security

- Stored text can no longer control your terminal. Commands such as `show` and `session` printed control codes as they were
  stored, so text from a page or file that an AI tool once read could change the window title, clear the screen or hide
  other text. Now colors are left out, and any other control character is shown as a symbol, such as ␛. With `--json` they
  are escaped, so a script still reads the same text.

## 2.29.0

### Added

- `extra-memory session` without an id shows the newest session of the project, and `session --markdown` saves it.
- The first characters of a session id are enough, when only one session fits: `extra-memory session 0b9c2f6e`. The MCP
  tool `session` and the API take them too.

## 2.28.0

### Added

- `extra-memory completion <bash|zsh|fish>` prints a script that completes commands and flags
  [with the Tab key](docs/reference/cli.md#completion).

## 2.27.0

### Added

- `extra-memory update` no longer hangs at the Docker build when Docker's password helper gives no answer. It builds
  without the helper, because it only needs public images. This counts from the update after this one.

### Changed

- `install` and the guides say what Codex CLI does before you trust its hooks: it recalls nothing, and its sessions are
  stored only when another tool finishes a turn on that machine.

## 2.26.1

### Added

- extra-memory has a license: the [Apache License 2.0](LICENSE). You may use, change and share it under its terms.

## 2.26.0

### Added

- `extra-memory note <text>` stores a note of your own, so that later sessions and searches find it.
  `extra-memory note - < decision.md` takes it from a file.

## 2.25.0

### Added

- `extra-memory projects rename <name> <new name>` brings stored work along
  [after you rename a folder](docs/how-to/name-project-folders.md#after-you-rename-a-folder), with its to-do lists. It can
  also make two projects one.

## 2.24.0

### Added

- `--since` and `--until`, and the MCP tools, take `today` and `yesterday`. These are the days of your own time zone:
  `extra-memory sessions --since yesterday --until today`.

## 2.23.1

### Fixed

- Prompts brought up no past work in languages such as Russian or Korean, and little in languages with accents such as
  French or German: only the letters a to z counted, so "réservation" became "servation".

## 2.23.0

### Added

- `extra-memory private add <folder>` keeps [a folder out of memory](docs/how-to/keep-a-folder-private.md): work there is
  not stored, on any machine and with any AI tool. Exports and daily backups hold this choice too.

## 2.22.0

### Added

- `extra-memory session <id> --markdown` prints a whole session as a document, with every prompt, reply and tool call as it
  is stored, to keep or to share. `--kind` shows only the prompts, replies or tool calls.

## 2.21.0

### Added

- To-do lists can be changed from the terminal: `extra-memory lists add release Test on a Mac`, and `start`, `done` and
  `drop`. Before, only an AI tool could change them.

## 2.20.0

### Added

- A found prompt, reply or tool call can be read in full, with what came before and after it: `extra-memory show <event>`,
  and `around` in the MCP tool `session`. Before, at most 600 characters of it could be seen. `search` prints the event ids.
- What a prompt recalls names the event as well as the session, so an AI tool can open exactly that part.
- `extra-memory delete --list <name>` deletes a to-do list, which was not possible before, and
  `extra-memory delete --project <name>` everything of a project. Both ask first, and `--dry-run` only says what would go.

## 2.19.1

### Fixed

- `update` waited without end and without a word when Docker did not answer during the build. It now says after 2 minutes
  what may be wrong, and gives up after 20.
- After an update that failed or was stopped halfway, `update` said that the version was the newest, while the memory still
  ran the old one. It now repeats the missing steps, and `doctor` says that the update is not finished.

## 2.19.0

### Added

- The format of exports and daily backups is a [documented draft](docs/reference/memory-file.md), so other programs can
  write and read it. `import` also takes such a file without compression.
- `import --dry-run` checks a file and imports nothing.

### Changed

- `import` reads the whole file before it stores anything. For a mistake it names the line and the field. Before, it stored
  what came before the mistake, and the message did not say where it was.

## 2.18.0

### Added

- After `restore`, every connected machine sends the sessions that the backup misses again by itself. Before, that took a
  command on each machine. Machines need this version for it.

## 2.17.0

### Added

- When the memory on this machine stopped with an error, `doctor` and every other command say which one and when. Before,
  they only said that the memory cannot be reached, and the reason was in a log.

## 2.16.0

### Added

- `extra-memory restore` replaces a damaged built-in database with the newest backup, for example after a power cut. It
  keeps the damaged one, and stores again what this machine's session files hold since the backup.

### Changed

- When the built-in database can't be opened, the memory says so and names `restore`, instead of an unclear message.

## 2.15.1

### Fixed

- The built-in database kept a log of every write while the service ran, so its folder kept growing. The log is now
  brought back to at most about 130 MB. One that is already larger shrinks by about 1 GB per hour after the update.
- `stats` over a long time is up to 8 times faster: half a second instead of 4 seconds with a million events.

## 2.15.0

### Added

- Sessions of Zed's own agent are stored without asking, with tool calls. Tested with Zed 1.33.0. Restart Zed after the
  update. `bun client/ingest.ts --all` adds its older threads.

## 2.14.0

### Added

- Sessions of the Copilot agent in VS Code are recalled and stored without asking. VS Code runs the same hooks as Copilot
  CLI, and `install vscode` now adds them. It follows VS Code's documentation and was not tried in VS Code itself yet.
- VS Code is also found on a machine without the `code` command.

## 2.13.0

### Added

- `doctor` reports sessions of this machine that wait to be stored for more than 10 minutes, and the command that sends
  them or says what is wrong. The hooks send in the background, so an error there was not visible.

## 2.12.1

### Fixed

- A session of opencode with more than 2000 messages and tool calls could not be stored, and kept later sessions of
  Gemini CLI, Cursor and opencode waiting for good. What waits is stored after the update.
- One event with a wrong date, or a line of more than 32 MB, stopped the rest of its session from being stored.

## 2.12.0

### Added

- `extra-memory demo` shows saving, finding and removing with made-up text, in a temporary folder that it removes.

### Fixed

- A search for a very long text, such as a pasted file, failed with an error. Now its first 2000 characters are searched.
- Removing secrets from a long text that repeats words such as `TOKEN=` or `sk-` could keep the memory busy for minutes.

## 2.11.1

### Fixed

- An export or a daily backup of the built-in database could not be imported when a stored text held the character
  U+2028 or U+2029, which text copied from a web page can have. The import stopped there with "JSON Parse error".
  Files made by earlier versions are fine: update, then import them again.
- After an import, a session that went on in another project could be listed under the wrong one of the two.
- Exporting, importing into an empty memory and exporting again gives the same lines. Only the time in the first line
  differs. List entries no longer carry the id that they had in the old database, which an import never used.

## 2.11.0

### Added

- `doctor` shows the newest backup on the machine that runs the memory, and reports a problem when there is none or it is
  2 days old or more. Until now a backup that failed every day could only be seen in a log.

## 2.10.1

**Upgrade note:** update the memory itself, with `extra-memory update` on the host. Its first start adds an index.

### Fixed

- Searching for common words is fast in a large memory: 2 ms instead of 2 seconds with a million events. Recall gives up
  after 1.5 seconds, so with common words in the prompt it could find nothing.

## 2.10.0

### Added

- Tool calls of Gemini CLI are stored, such as commands and the files it read. Its prompts get the time at which they were
  sent, not the end of the turn.

## 2.9.0

**Upgrade note:** update the memory itself too, with `extra-memory update` on the host. An older one does not know `recap`.

### Added

- `extra-memory recap` shows what was done on each day, per project and session, as Markdown. AI tools have it as the MCP
  tool `recap`, and the HTTP API as `GET /x/recap`.

## 2.8.0

### Added

- The host can be a Linux machine: `./box-connect.sh` connects other machines to it, and `./backup.sh --schedule` backs
  up its Docker database every day. Both use systemd there. On a Mac nothing changes.
- `./status.sh` shows the tunnels of a Linux host.
- Every release is checked on macOS: setup, search, export, the scheduled backup and the tunnel service.

## 2.7.0

**Upgrade note:** nothing changes until you choose a password. With Docker, update the memory with `extra-memory update`
before you encrypt backups.

### Added

- Exports can be encrypted: `extra-memory export --password-file <file>`. `import` takes the same flag.
- Daily backups can be encrypted, with and without Docker: set `XM_BACKUP_PASSWORD_FILE` to the full path of a file with a
  password. See [back up and restore](docs/how-to/back-up-and-restore.md#encrypt-backups).
- Every release is checked to keep the data of a 2.0.0 memory in Docker, and to restore an encrypted backup.

## 2.6.0

**Upgrade note:** update the memory itself too, with `extra-memory update` on the host. An older one ignores the new filter.

### Added

- `--client codex` in `search` and `sessions` shows only what one AI tool did. The MCP tools and the HTTP API take
  `client` for the same.
- `stats` counts sessions and events per AI tool.

## 2.5.1

### Fixed

- The Docker image can be built again. Its `Dockerfile` was empty in 2.2.0 to 2.5.0, so `docker compose up --build` and
  `extra-memory update` failed with Docker.

## 2.5.0

**Known problem:** the Docker image of this version cannot be built, because its `Dockerfile` is empty. With Docker, use
2.5.1 or later. The setup without Docker is not affected.

**Upgrade note:** run `extra-memory install` once, so that Cursor gets its hooks.

### Added

- Cursor: prompts and replies are stored, and a new session starts with the project's recent work. Built from Cursor's
  documentation, and not yet run in Cursor itself.

## 2.4.0

**Known problem:** the Docker image of this version cannot be built, because its `Dockerfile` is empty. With Docker, use
2.5.1 or later. The setup without Docker is not affected.

**Upgrade note:** run `extra-memory install` once, so that opencode gets its plugin.

### Added

- opencode: sessions are stored with their tool calls, and past work is recalled. It used to depend on the AI storing its
  results.
- `XM_BACKUP_KEEP` sets how many daily backups are kept, with and without Docker. The default stays 7.

### Fixed

- `setup` and `update` keep the backup folder that was chosen before. Without `XM_BACKUP_DIR` in the shell they used to go
  back to the default folder.

## 2.3.0

**Known problem:** the Docker image of this version cannot be built, because its `Dockerfile` is empty. With Docker, use
2.5.1 or later. The setup without Docker is not affected.

### Added

- GitHub Copilot CLI: sessions are stored with their tool calls, and past work is recalled.
- `install` connects Copilot CLI, Claude Desktop and Zed.
- `extra-memory update` gets the newest version, and restarts the memory if it runs on this machine.

### Changed

- A command that needs a newer memory now says to run `extra-memory update` on the host.

## 2.2.0

**Known problem:** the Docker image of this version cannot be built, because its `Dockerfile` is empty. With Docker, use
2.5.1 or later. The setup without Docker is not affected.

**Upgrade note:** update the memory itself too, not only the command: run `extra-memory setup` again, or with Docker
`docker compose --env-file .secrets.env up -d --build api`.

### Added

- `extra-memory projects add <folder>`: each folder inside it becomes a project of its own, on every machine. Work that is
  already stored is moved to the right project. Without this, everything in `~/Code` is one project named `Code`.
- `extra-memory projects` lists the projects. `/x/projects` and `/x/projects/sort` do the same over HTTP.
- `cwd` in the HTTP API: ask for the project of a folder without knowing its name.

## 2.1.1

### Fixed

- `install`, `setup` and the upgrade from claude-extra-mem say which AI tool they are connecting. They used to be silent
  while a tool's own command took its time.
- `install` gives up on a tool's command after 30 seconds, and goes on with the next tool.
- `install` connects opencode when its settings are in `opencode.jsonc`, and keeps the comments.
- `install` connects Codex when only its app or editor extension is installed, by adding the MCP server to `config.toml`.
- The upgrade from claude-extra-mem no longer says that a box works when its tunnel is switched off.

## 2.1.0

### Added

- `extra-memory setup` starts a memory without Docker, on macOS and Linux, now and at every login. It uses a built-in
  database, creates the token and connects the AI tools. `setup --remove` stops it and keeps the data.
- `extra-memory serve` runs that memory in a terminal, for machines without launchd or systemd.
- The memory without Docker backs itself up every day and keeps the newest 7 backups.
- `extra-memory export` and `import`, and `/x/export` and `/x/import`: move a memory to another machine or database.

### Changed

- The tutorial sets up the memory without Docker. The Docker setup has its own guide and works as before.

## 2.0.0

claude-extra-mem is now extra-memory, and works with more AI tools than Claude Code.

**Upgrade note:** follow [Upgrade from claude-extra-mem](docs/how-to/upgrade-from-claude-extra-mem.md). Stored memory is
kept.

### Added

- Codex CLI: sessions are stored with their tool calls, and past work is recalled.
- Gemini CLI: prompts and replies are stored, and past work is recalled.
- Cursor, VS Code and opencode: search, lists and `remember` through MCP. Other tools that run local MCP servers can be
  connected by hand.
- `extra-memory install` connects every supported tool it finds, or the ones you name.
- `remember` tool: an AI tool without hooks can store its work.
- The MCP server tells the AI when to search and when to store.
- Search results and sessions show which AI tool they came from.
- `extra-memory doctor` checks the hooks of every tool on the machine.
- `scripts/upgrade-from-claude-extra-mem.sh` moves an installation of 1.x.

### Changed

- The command, the MCP server, the containers, the launchd jobs and the folder `~/.extra-memory` have the new name.
- `box-connect.sh` runs `install` on the box, so hooks are set up there too.
- `install` exits with 1 when a tool could not be connected, and still connects the others.

### Removed

- The sync hub for the claude-mem plugin, its importers and its four secrets. Its tables in the database are not touched.

## Earlier versions

Versions up to 1.3.0 had the name claude-extra-mem and were not published in this repository.

## 1.3.0

**Upgrade note:** backups now go to `~/.claude-extra-mem/backups` by default. To keep the folder you use today, set
`XM_BACKUP_DIR` to it in `.secrets.env` before the next backup.

### Added

- `claude-extra-mem redact` and `POST /x/redact` remove known secrets from text that is already stored. `--dry-run` counts
  them first.
- `claude-extra-mem doctor` also reports missing hooks, a memory API that is older than the command, and the newest
  session stored from this machine.

## 1.2.0

**Upgrade note:** the first start rebuilds the search index once. The memory API is down meanwhile, for about 2.5 minutes
with 450,000 events. Hooks stay silent, and what they could not store is stored by the next catch-up.

### Added

- Search finds any part of a file path: `ingest.ts`, `client/ingest.ts` and `xm.ts:42` all match.
- Search filters `machine`, `since` and `until`, and `sort: "relevance"`.
- `sessions` tool and `GET /x/sessions`: past sessions in a time range.
- `stats` tool and `GET /x/stats`: sessions, events and most used tools since a time.
- `session` reads long sessions in pages with `offset` and `next_offset`, and can return one `kind` of event.
- Known kinds of tokens, keys and passwords are replaced with `[secret removed: <kind>]` before storing. Text that is
  already stored is unchanged.
- `claude-extra-mem sessions` and `stats`, and the new filters as flags of `search` and `session`.
- `claude-extra-mem install` registers the hooks and the MCP server, wherever the repository is.
- `backup.sh --schedule` sets up the daily backup, and `XM_BACKUP_DIR` chooses the folder.
- `claude-extra-mem delete` and `DELETE /x/session` remove a session for good and keep it from being stored again.

### Changed

- A search result shows the part of the text that matches, not always its first 400 characters.
- An unknown `kind` is an error. It used to return no results.

### Fixed

- Malformed requests to the memory API are answered with 400 and the reason. They used to be 503.
- Events of a session that share a time are always returned in the same order.

## 1.1.0

### Added

- `claude-extra-mem` command: `search`, `session`, `context`, `lists` and `doctor`.
- `--help` for `client/ingest.ts`, `backup.sh`, `status.sh` and `box-connect.sh`.
- Tests for the ingester, the memory API and the command, and checks on every pull request.
- Documentation in four parts, a roadmap, policies, a contributing guide and a code of conduct.

### Changed

- `client/ingest.ts` stops with exit code 2 on an unknown flag or when there is nothing to do. It used to ignore both.

### Fixed

- Setup instructions left out the `UserPromptSubmit` hook, so recall on each prompt was never registered.
- Recall on each prompt dropped sessions whose matching words came after the first 400 characters.
- A transcript with invalid UTF-8 could lose the lines after it.
- `box-connect.sh` registered the MCP server under the host's home folder instead of the box's.

## 1.0.0

First version: capture from transcripts, recall at session start and on each prompt, MCP tools, to-do lists, boxes over
SSH, several accounts, backups, and imports from claude-mem.
