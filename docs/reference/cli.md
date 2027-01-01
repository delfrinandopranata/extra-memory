# Command line reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)
[![Command line: Command Line Interface Guidelines](https://img.shields.io/badge/CLI-clig.dev-0b5fa5)](https://clig.dev/)

Run the command from the repository with `bun cli/main.ts <command>`. To run it as `extra-memory` from any folder:

```bash
ln -s "$PWD/cli/main.ts" ~/.bun/bin/extra-memory
```

`extra-memory --help` lists the commands, and `extra-memory help <command>` describes one. Any other word, as in `extra-memory help password`,
lists the commands that have to do with it.

| To | Commands |
|---|---|
| Find past work | [`search`](#search), [`show`](#show), [`session`](#session), [`sessions`](#sessions), [`related`](#related), [`brief`](#brief), [`browse`](#browse), [`follow`](#follow) |
| See what was done | [`recap`](#recap), [`standup`](#standup), [`report`](#report), [`overview`](#overview), [`when`](#when), [`hours`](#hours), [`tokens`](#tokens), [`stats`](#stats), [`file`](#file), [`files`](#files), [`changes`](#changes), [`why`](#why), [`recover`](#recover), [`commands`](#commands), [`code`](#code), [`links`](#links), [`prompts`](#prompts) |
| Go on with work | [`resume`](#resume), [`context`](#context), [`start`](#start), [`recall`](#recall), [`lists`](#lists) |
| Write down and put in order | [`note`](#note), [`notes`](#notes), [`pin`](#pin), [`name`](#name), [`tag`](#tag), [`move`](#move), [`projects`](#projects), [`machines`](#machines) |
| Delete and protect | [`delete`](#delete), [`undelete`](#undelete), [`keep`](#keep), [`redact`](#redact), [`private`](#private), [`space`](#space), [`compact`](#compact) |
| Set up and connect | [`demo`](#demo), [`setup`](#setup), [`serve`](#serve), [`install`](#install), [`uninstall`](#uninstall), [`doctor`](#doctor), [`update`](#update), [`completion`](#completion) |
| Back up and carry over | [`export`](#export), [`import`](#import), [`copies`](#copies), [`restore`](#restore) |

## Common behavior

- Results go to standard output, and messages and errors to standard error.
- Output is plain text without color or animation. `--json` prints JSON instead.
- The project defaults to that of the current folder: the first folder under your home folder, unless
  [`projects`](#projects) says otherwise.
- Times are UTC.

| Exit code | Meaning |
|---|---|
| 0 | It worked. A search without matches also counts. |
| 1 | It failed, for example because the memory API is unreachable |
| 2 | The command was typed wrong. Nothing was sent |

| Flag | Meaning |
|---|---|
| `--json` | Print JSON |
| `-h`, `--help` | Show help |
| `--version` | Show the version |

### A day, week, month or year

Every command with `--since` and `--until` takes `--during` in place of the two: `today`, `yesterday`, `this-week`, `last-week`, `this-month`,
`last-month`, `this-year`, `last-year`, a year (`2026`), a month (`2026-12`) or a day (`2026-12-31`). It goes by the clock of this machine, and a week
starts on Monday. `extra-memory hours --during last-month` shows the hours of the whole last month.

## search

`extra-memory search <words...>` finds past prompts, replies and tool calls, newest first. Several words must all
match. `"a phrase"` and `OR` work too, and `'deploy*'` finds every word that begins with `deploy`. When nothing
matches, the answer names a wider search that does, with longer or fewer words, if there is one. To leave a word
out, put `--` first: `search -- tunnel -docker`.

A word of 5 letters or more that the memory does not know is compared with those of the newest 10,000 events: `search serach` asks
"Did you mean: search". It takes a word with the same first letter and one other letter, or two from 8 letters on.

`search --exact 'retry(3, {'` finds the text as it stands, with its punctuation and capitals: for code, error messages and ids. It
reads the texts themselves, so it is slower in a large memory.

`search --per session redis` shows each session once, with its first match in the chosen order and the number of its matches, so that one
long session does not hide the others. It counts among the first 2,000 matches.

`search --around 2 redis` also shows the two events before and the two after each result, in lines that begin with `|`. [`show`](#show) has
the text of one result in full.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Search this project, or every project with `'*'` |
| `--session <id>` | Only this session, in any project. The first characters of its id are enough, from 4 on |
| `--kind <kind>` | Only `prompt`, `reply` or `tool` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md), such as `claude-code` or `codex` |
| `--since <time>`, `--until <time>` | `today` or `yesterday`, from midnight on this machine, a time ago (`12h`, `7d`, `2w`) or a UTC date (`2026-12-01`) |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--tool <name>` | Only calls of this tool, such as `Bash` or `WebFetch`. `extra-memory stats` names those that are used most |
| `--exact` | Find the words as one text, with its punctuation and capitals |
| `--relevance` | Best match first, not newest first |
| `--oldest` | Oldest first, to see when something first came up |
| `--per session` | One result for each session |
| `--around <n>` | Also show 1 to 10 events before and after each result |
| `-n`, `--limit <n>` | 1 to 50 results, default 20 |

## show

`extra-memory show <event>` shows one event in full, with what came before and after it. `search` prints the event ids.

| Flag | Meaning |
|---|---|
| `-n`, `--limit <n>` | 1 to 1000 events, default 9. With 1, only the event itself |

## session

`extra-memory session <id>` shows one session in order. The first characters of the id are enough, from 4 on, when only one
session fits. Without an id it shows the newest session of the project. At the end it says how many [tokens](#tokens) the session took, if that is known.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Without an id: the newest session of this project, or of any with `'*'` |
| `-n`, `--limit <n>` | 1 to 1000 events, default 200 |
| `--offset <n>` | Skip this many events, to read a long session in parts |
| `--kind <kind>` | Only `prompt`, `reply` or `tool` |
| `--markdown` | The whole session as Markdown, with every text in full. To save it: `session <id> --markdown > session.md` |
| `--html` | The whole session as one web page: `session <id> --html > session.html`. It needs no network and has no scripts. Tool calls open on a click. Known secrets are removed when a session is stored, but read the page before you share it |

The last line is the command that goes on with the session in its own AI tool, in the folder where it began:

```
Go on with this session: cd /Users/me/app && claude --resume 0b9c2f6e-6c0b-4a57-9f0e-2f4f3c1f7a10
```

It works on the machine where the session ran, as long as the AI tool still keeps it there. Sessions of Claude Code, Codex CLI,
CodeBuddy Code, Cline, Copilot CLI, Crush, Deep Agents Code, Factory droid, Gemini CLI, goose, gptme, Grok Build, Hermes Agent, Kilo Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Mistral Vibe, nanobot, Nanocoder, Oh My Pi, Open Interpreter, opencode, OpenHands CLI, Pi and Qwen Code have this line. Sessions of Aider, Cursor, OpenClaw, Xum and Zed do not. A session of VS Code's Copilot agent is
stored as `copilot`, so its line can name a session that Copilot CLI does not have. With `--json` the command is in `resume`,
or null. `--markdown` and `--html` leave it out.

## changes

`extra-memory changes <id>` shows what a session changed in the files, as a diff, in the order in which it happened. Without an id it
takes the newest session of the project. `extra-memory changes <id> main.ts` shows only files with these words in their path. To find the
session that changed a file, use [`file`](#file).

The diff comes from what the AI gave to its edit tools, so it has no line numbers, and changes that a shell command made are not in it.
Of each call the memory stores the first 20,000 characters, and before 2.119.0 the first 1,500: a longer change ends with "the rest was not stored".

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Without an id: the newest session of this project, or of any with `'*'` |

## why

`extra-memory why src/main.ts:42` shows which session wrote this line, when, what was asked there and what the AI answered at the end.
It reads the line in the file here, and looks for the change that added it. For a file that is not here, or a line that is gone, give
the text of the line: `extra-memory why src/main.ts 'timeout: 30_000'`. It must be the whole line, without the spaces around it.

It knows what edit tools wrote, not what you typed yourself or what a shell command changed. Of each change the memory stores the
first 20,000 characters, and before 2.119.0 the first 1,500, so a line further on in a new file is not found. The newest 50 tool calls with this line are compared.

`extra-memory why --commit HEAD` shows the sessions that made a commit of the Git repository here, those with the most of its files
first: who changed a file of it before the commit was written, but after the commit that changed this file before. The first 200 files
count.

| Flag | Meaning |
|---|---|
| `--commit <commit>` | Show the sessions that made this commit, such as `HEAD`, a hash or a tag |
| `-p`, `--project <name>` | Look in this project, or in every one with `'*'`. Default: the project of the current folder |

## recover

`extra-memory recover src/main.ts` prints the text of a file as the AI tools left it, also when the file is gone or was never committed.
It takes the last time that an AI wrote the whole file, and makes the later changes in it. `--until yesterday` gives the text
as it was before today or another time. The file here is not touched: `extra-memory recover src/main.ts > old.ts` writes the text into another one.

Without a path, `extra-memory recover` lists the files that an AI changed in this project and that are not in its folder now: deleted, renamed or on
another branch. It looks at the latest 100 changed files, and at older ones with `--until`.

`extra-memory recover --in rescued` writes all of these files into the folder `rescued`, and `extra-memory recover src/main.ts --in rescued` only this one.
The folder must be new or empty, so nothing is overwritten. At the end it says which files are not complete, and which could not be written.

Beside the text, on standard error, it says which copy of the file this is, how new it is, and what is missing:

- Only what edit tools wrote is known, not what you typed yourself or what a shell command changed. A change that has no place in the
  text is left out and counted.
- A file that no AI wrote in full, in a stored session, cannot be put together.
- Of each change the memory stores the first 20,000 characters, and before 2.119.0 the first 1,500. Of a longer file you get the first part.
- Texts that were taken out of the memory, such as with [`redact`](#redact), are missing here too.

`--json` has the same in fields: `complete` is true when nothing is known to be missing. The newest 100 sessions that changed the file are read.
An AI tool gets the same from the tool [`file`](mcp-tools.md) with `recover`.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Look in this project, or in every one with `'*'`. Default: the project of the current folder |
| `--in <folder>` | Write into this new folder: the file, or without a path every file that is gone |
| `--until <time>` | As it was before this time, written as for `sessions` |
| `--machine <name>` | Only the file on this machine |
| `--client <name>` | Only changes by this AI tool, by its [name](supported-tools.md) |

## related

`extra-memory related <id>` shows the other sessions of the project that changed the same files as this one. A shared file that few
sessions changed counts more than one that many did. Without an id it takes the newest session of the project. Files count as in
[`files`](#files), and the newest 5,000 changes of the project are compared.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Without an id: the newest session of this project, or of any with `'*'` |
| `-n`, `--limit <n>` | 1 to 50 sessions, default 10 |

## resume

`extra-memory resume` goes on with the newest session of the project on this machine: it starts the AI tool where that session
ran, in the folder where it began. `extra-memory resume <id>` does so for one session.

`extra-memory resume --pick` lists the 10 newest sessions of the project and asks for the number of one. `extra-memory resume --pick payment retries`
lists only those that have both words, or parts of words, in their [name](#name) or first prompt, as [`sessions`](#sessions) does. With `--in` the
list also has the sessions of other machines and of every tool.

It opens sessions of the tools that [`session`](#session) names a command for, and skips others. A session of another machine is
not opened: the answer gives the command to run there. It needs a terminal, except with `--dry-run`.

`extra-memory resume --in codex` goes on in another AI tool. That tool starts with a prompt that holds the first prompt of the
session, its last prompts and its last reply, and says how to read the rest. It tells you where the work stands, and waits. This
works for a session of any tool and any machine. The tool starts in the folder of the session, or in the current folder when the
session ran on another machine. Your AI provider then gets these texts, as with any prompt.

`--in` takes the [name](supported-tools.md) of Claude Code, CodeBuddy Code, Codex CLI, Copilot CLI, Deep Agents Code, Factory droid, Gemini CLI,
goose, gptme, Grok Build, Hermes Agent, Kilo Code, LLxprt Code, Mastra Code, Mistral Vibe, Nanocoder, Oh My Pi, Open Interpreter, opencode, OpenHands CLI, Pi or Qwen Code. The other tools
cannot be started with a prompt.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Without an id: another project, or every project with `'*'` |
| `--client <name>` | Without an id: only this AI tool, by its [name](supported-tools.md) |
| `--pick` | Choose from a list, which needs a terminal |
| `--in <name>` | Go on in this AI tool instead of its own |
| `--dry-run` | Print the command, and start nothing |

## sessions

`extra-memory sessions` lists past sessions, newest first. `extra-memory sessions payment retries` lists only those that have both
words, or parts of words, in their [name](#name) or first prompt, in any order. To look in everything that was said, use [`search`](#search).

`extra-memory sessions --unfinished` lists the work that was cut off, by a crash, a limit or Ctrl+C: the last thing stored is a prompt or a
tool call, without a reply after it. Sessions of the last 10 minutes are left out, since they may still be at work. Go on with one
in its own AI tool with [`resume`](#resume).

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--untagged` | Only sessions without any [tag](#tag), to find what is missing in a report |
| `--unfinished` | Only sessions that stopped before the AI gave its last reply |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md), such as `claude-code` or `codex` |
| `--since <time>`, `--until <time>` | `today` or `yesterday`, from midnight on this machine, a time ago (`12h`, `7d`, `2w`) or a UTC date (`2026-12-01`) |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--csv` | Print all of them as a table for a spreadsheet |
| `-n`, `--limit <n>` | 1 to 100 sessions, default 20. With `--csv`: 1 to 10,000, default all |

The table of `--csv` has one line for each session: start and end in UTC, project, machine, AI tool, tags, title and id. A title that begins with
a sign such as `=` gets a `'` in front, so that no spreadsheet takes it for a formula.

## file

`extra-memory file <path>` shows which past sessions changed or read a file, newest first, with the first prompt of each. The
line with `event` opens the latest change, or the latest call that names the file: `extra-memory show <event>`.

`extra-memory file <path> --diff` shows how the file changed: what each of the 5 newest sessions that changed it did in it, as a diff, as
[`changes`](#changes) does for one session.

A path is taken from the root of its Git repository, so it also finds work on machines that keep the repository elsewhere. A
name without a folder, such as `Dockerfile`, finds that name in every folder of the project.

"Changed" means that an edit tool of the AI wrote the file. A change made by a shell command counts as a call that names the
file. Only the first 20,000 characters of an edit are stored, and before 2.119.0 the first 1,500, so a later file of a long
patch is missed. The newest 2,000 calls that name the file are counted.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--changed` | Only sessions that changed the file |
| `--diff` | Show what each of these sessions changed in it |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `-n`, `--limit <n>` | 1 to 100 sessions, default 20, or 5 with `--diff` |

## files

`extra-memory files` lists the files that were changed, the latest change first, with the number of changes and sessions.
`extra-memory file <path>` then shows the history of one. `extra-memory files test --often` lists the files with that word, or part
of a word, in their path, and the most changed ones first.

Paths start at the folder of the project, so work on several machines counts together. A file outside it has its full path.
Only changes by an edit tool of the AI count, not those of a shell command. The newest 5,000 changes are counted.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--session <id>` | Only this session, in any project. The first characters of its id are enough, from 4 on |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--often` | Most changed first, not latest first |
| `-n`, `--limit <n>` | 1 to 100 files, default 20 |

## commands

`extra-memory commands` lists the shell commands that the AI ran, the latest first. Each command is there once, with its number of
runs. `extra-memory commands docker build` lists only those that contain both words, or parts of words, in any order. A command of several lines
shows its first one: [`extra-memory show <event>`](#show) prints it in full. The newest 5,000 runs are read.

`extra-memory commands --often` shows what a project runs most: how it is built, tested and deployed.

`extra-memory commands --script > setup.sh` writes all commands of the newest session of the project, from first to last, as a shell script with
the time of each. Use `--session` for another session, and words to keep only some commands. It runs nothing. The memory does not store whether a
command worked, so read the script before you run it. A command that was stored only in part is a comment in it.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--session <id>` | Only this session, in any project. The first characters of its id are enough, from 4 on |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--often` | Most run first, not latest first |
| `--script` | All commands of one session, from first to last, as a shell script |
| `-n`, `--limit <n>` | 1 to 100 commands, default 20 |

## follow

`extra-memory follow` shows the newest work of a project, and then what every machine and AI tool does as it is stored, until
Ctrl+C. It looks every 2 seconds. When the memory stops answering, it says so and tries again. With `--json` each event is one line.
Work that arrives more than an hour after it was done, such as from a machine that was offline, is not shown.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--kind <kind>` | Only `prompt`, `reply` or `tool` |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `-n`, `--limit <n>` | How many past events to begin with, 0 to 100, default 10 |

## prompts

`extra-memory prompts` lists what was asked more than once, the most often first. What you ask again and again may belong in the
instructions of your AI tool, such as `AGENTS.md`, or in a command of its own. Capitals, spaces and the punctuation at the end make no difference.
`extra-memory prompts release` lists only those with that word, and [`extra-memory show <event>`](#show) prints one in full.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project together with `'*'` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `-n`, `--limit <n>` | 1 to 100 prompts, default 20 |

## code

`extra-memory code` lists the blocks of code in past replies, the latest first and each once. `extra-memory code retry --language python`
lists only Python that contains the word, or the part of a word. Files that an AI wrote itself are not in this list: see
[`changes`](#changes) and [`file`](#file). The newest 5,000 replies with code are read, and of each reply the first 8,000 characters are stored.

`extra-memory code nginx --raw > nginx.conf` prints only the code of the first match, to save it or to copy it.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--session <id>` | Only this session, in any project. The first characters of its id are enough, from 4 on |
| `--language <name>` | Only code that the AI marked with this language. Short names count as the long ones, such as `ts` as `typescript` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--often` | Most frequent first, not latest first |
| `--raw` | Print only the code of the first match |
| `-n`, `--limit <n>` | 1 to 100 blocks, default 5 |

## links

`extra-memory links` lists the web addresses in past prompts, replies and tool calls, the latest first and each once.
`extra-memory links github issues` lists only those that contain both words, or parts of words, in any order. Addresses of the machine
itself, such as `localhost`, and of `example.com` are left out. The newest 5,000 texts with an address are read.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--session <id>` | Only this session, in any project. The first characters of its id are enough, from 4 on |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--often` | Most frequent first, not latest first |
| `-n`, `--limit <n>` | 1 to 100 addresses, default 20 |

## browse

`extra-memory browse` opens the memory in your browser, to search it and to read sessions and open to-do lists. It runs until
you press Ctrl-C. Nothing can be changed there. Times are in the time zone of this machine. A search can keep to a project, a
kind of text, a time, a [tag](#tag) or the exact text, show the newest, the oldest or the best matches first, and show each session once.

"Projects" shows where every project stands, as [`overview`](#overview) does. "Days" shows what was done, as [`recap`](#recap) does, one week at a time, and how long, as [`hours`](#hours) does.
"Report" sums up a week, a month or a year, as [`report`](#report) does, and saves it as a web page or as Markdown. "To-do lists" shows the open lists of every project.
"Changed files" lists what [`files`](#files) lists, the latest 100. A file opens its history, as [`file`](#file) shows it.
From a session, or from the history of a file, you can open what changed in the files, as [`changes`](#changes) shows it.
The history of a file also leads to its text as the AI tools left it, as [`recover`](#recover) prints it,
and finds the session that wrote a line of it, as [`why`](#why) does.
"Commands" lists what [`commands`](#commands) lists, the latest or the most often run 100, each in full up to 2,000 characters.
"Code" shows the code that the AI tools gave in their replies, the latest 50 blocks, as [`code`](#code) does.
"Web addresses" shows what [`links`](#links) lists, the latest 100.
"Notes and pins" shows what is [pinned](#pin) and the newest 50 [notes](#notes). "Repeated prompts" shows what was asked more than once, as [`prompts`](#prompts) does.
A session shows the command that goes on with it in its AI tool, as [`resume`](#resume) does, and leads to its [`related`](#related) sessions.
It can also be saved there as a web page or as Markdown, as [`session`](#session) writes it. Read such a file before you share it.
"Numbers" counts sessions, prompts and events per day, project, AI tool and machine, as [`stats`](#stats) does, shows the [`tokens`](#tokens), and leads to what takes the disk [`space`](#space).
From a search, "When it came up" shows the days, weeks or months, as [`when`](#when) does.
"Text for an AI chat" puts past work about a subject into one text to copy, as [`brief`](#brief) does.

The address works once, and then only in the browser that opened it. Only this machine can reach it.

| Flag | Meaning |
|---|---|
| `--no-open` | Only print the address, and open no browser |
| `--port <n>` | Use this port. Default: a free one |

On a box without a browser, choose a port, and forward it from the machine that has one:

```bash
extra-memory browse --no-open --port 8090    # on the box
ssh -L 8090:127.0.0.1:8090 <box>             # on your machine, then open the printed address there
```

## brief

`extra-memory brief payment retries` collects past work about a subject as one Markdown text, to paste into an AI chat that cannot read the
memory, such as one on the web. It takes the 5 sessions that match best, the oldest first: of each the first prompt, up to 3 prompts or replies that
match, and the last reply. The text has at most about 24,000 characters, so that it fits into one message. No AI writes it.

Copy it at once with `extra-memory brief payment retries | pbcopy` on a Mac, or with `| xclip -selection clipboard` or `| wl-copy` on Linux. Read it before you
paste it: it leaves your machine then.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `-n`, `--limit <n>` | 1 to 20 sessions, default 5 |

## recap

`extra-memory recap` shows what was done on each day, newest day first: per project, each session with its times, its AI
tool, its first prompt, the files it changed and its last reply of that day. It names 5 files, as [`files`](#files) counts
them, and says how many more there are. The output is Markdown, and days start at midnight of this machine.
It is put together without AI. At most 1,000 sessions are shown.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project. Default: every project |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | `today`, `yesterday`, a time ago (`1d`, `2w`) or a UTC date. Default: today and the 6 days before |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |

## stats

`extra-memory stats` counts sessions and events per day, project, machine and AI tool, and the most used tool calls.
Days start at midnight of this machine. The newest 31 days with work are shown.
The last line is the size of the whole database, whatever the flags.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions`, default from `7d` ago |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |

## standup

`extra-memory standup` sums up the work for a short meeting or message: what was done on the last day with work in the past 14 days and today, which
items of to-do lists were finished then, and what is next. Next are items that are overdue, due today or in progress. The output
is Markdown, and days start at midnight of this machine. It is put together without AI.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project. Default: every project |
| `--tag <tag>` | Only sessions with this [tag](#tag). To-do items have no tag, so they are left out |

## report

`extra-memory report` sums up the work of a time as one short Markdown text, for a client or a colleague. For each project, the longest first,
it has the time worked, as [`hours`](#hours) counts it, the to-do items that were finished, the first prompt or the name of each session, and
what is open. An earlier time, one that ends with `--until`, has no open items. It is put together without AI.

It leaves out replies, file paths, machines and ids. First prompts and to-do items are your own words, so read it before you send it.
[`name`](#name) gives a session a better title.

`extra-memory report --html > report.html` writes it as a web page without scripts. Open it in a browser to print it, or to save it as PDF.

`extra-memory report --rate 90` also has what the time costs at 90 an hour, in total and for each project, counted as
[`hours`](#hours) counts it. `--round 15` rounds each day up to whole quarters of an hour, as it does there, and the report says so.

`extra-memory report --tokens` also has how many tokens the AI models read, from the cache too, and wrote: in total, and for the 20 projects with
most. With `--prices prices.json`, a file as for [`tokens`](#tokens), it has their cost too. It names the models that have no price there.
`--prices saved` takes the prices that `tokens --save` kept. They are never in a report by themselves, as it goes to someone else.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project. Default: every project |
| `--tag <tag>` | Only sessions with this [tag](#tag), for example one client over several projects. To-do items have no tag, so they are left out |
| `--since <time>`, `--until <time>` | As for [`recap`](#recap). Default: today and the 6 days before |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--rate <amount>` | Also show what the time costs, at this amount for an hour. `saved` takes the one that is [saved for the tag](#tag) |
| `--pause <minutes>` | The longest pause that still counts as work, from 1 to 240. Default: 15 |
| `--round <minutes>` | Round each day up to steps of this many minutes, from 1 to 60 |
| `--tokens` | Also show how many tokens the AI models read and wrote |
| `--prices <file>` | The same, with their cost at the prices in this JSON file, or at the saved ones with `--prices saved` |
| `--html` | Print a web page instead of Markdown |

## overview

`extra-memory overview` shows where every project stands, the latest first: the day of its last work, the first prompt of its newest session, how
many to-do items are open, and up to 2 of them. What is overdue or due today comes first, then what is in progress.

`extra-memory overview --idle 2w --open` shows what you left unfinished: the projects with open items that had no work for two weeks.

| Flag | Meaning |
|---|---|
| `--idle <time>` | Only projects without work for this long, in days (`14d`) or weeks (`2w`) |
| `--open` | Only projects with open to-do items |
| `-n`, `--limit <n>` | 1 to 50 projects, default 10 |

## when

`extra-memory when <words...>` shows in which days, weeks or months something came up, with the first and the last session about it. The words
work as for [`search`](#search). Matches within about two weeks are counted per day, within about four months per week, from Monday on, and
otherwise per month.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project. `'*'` searches every project |
| `--kind <kind>` | Only in `prompt`, `reply` or `tool` |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `search` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |

## hours

`extra-memory hours` shows how long was worked on each day and project, for a time sheet or a bill. It adds up the time between stored
prompts, replies and tool calls that follow each other, and leaves out pauses of more than 15 minutes. Days start at midnight of this machine.

Sessions that ran at the same time count once in the time of a project. Two projects at the same time each get that time, and the day counts
it once, so the projects of a day can add up to more than the day. The time covers the AI's work too, also when you were away. Work
without an AI tool is not in it, and a single command of more than 15 minutes counts as a pause.

`extra-memory hours --csv` prints a table for a spreadsheet: day, project, hours, sessions and prompts.

`extra-memory hours --since 2026-01-01 --per month` adds the days of each month up, and `--per week` those of each week from Monday. The first
and the last one have only the days that `--since` and `--until` leave in. A session can go on for several days, so sessions are not counted there.

`extra-memory hours --rate 90` also shows what the time costs at 90 an hour, in any currency, and adds the column `amount` to the table. It
counts whole minutes. Two projects at the same time each get the amount, and the total has it once.

`extra-memory hours --compare` adds how the last 7 days differ from the 7 days before, in all and per project. With `--during 2026-12`
it compares December with the whole of November: whole months are compared with whole months.

`extra-memory hours --pause 30` also counts the pauses of up to 30 minutes, for example when you read long answers. `--pause 5` counts less.

`extra-memory hours --round 15` rounds the time of each day up to whole quarters of an hour, as many bills do: 1h 05m counts as 1h 15m. Each project of a
day is rounded on its own, and the sums and amounts are those of the rounded times. It changes nothing that is stored.

`extra-memory hours --tag acme --during this-month --budget 40` begins with how much of 40 agreed hours is used, and how much is left or over.

`extra-memory hours --by tag --during last-month` shows the hours of every [tag](#tag) at once, for example of all clients, and what has no tag.
`--by client` shows those of each AI tool, and `--by machine` those of each machine. Work at the same time, or with two tags, counts for each.
`--by session` shows the 100 sessions that took the most time, each with its project and its [name](#name) or first prompt.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions`, default from `7d` ago |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--per <period>` | Add the days up, per `week` or `month` |
| `--rate <amount>` | Also show what the time costs, at this amount for an hour. `saved` takes the one that is [saved for the tag](#tag) |
| `--compare` | Also show how much more or less it is than in the time just before, which is as long |
| `--pause <minutes>` | The longest pause that still counts as work, from 1 to 240. Default: 15 |
| `--round <minutes>` | Round each day up to steps of this many minutes, from 1 to 60 |
| `--budget <hours>` | Also show how much of this many agreed hours is used, and what is left |
| `--by <what>` | Show one line for each `tag`, `client` (AI tool), `machine` or `session`, in place of the days. Not with `--per`, `--compare`, `--budget` or `--round` |
| `--csv` | Print comma-separated values |

## tokens

`extra-memory tokens` shows how many tokens the AI tools used, per model, day, project, [tag](#tag), AI tool and machine, and which 10 sessions
had the most output. Days start at midnight of this machine, and the newest 31 with work are shown. It counts sessions of Claude Code,
Cline, CodeBuddy Code, Codex CLI, Copilot CLI, Deep Agents Code, Factory droid, Gemini CLI, gptme, Grok Build, Hermes Agent, Kilo Code,
Kimi Code, Letta Code, Mastra Code, Mistral Vibe, Oh My Pi, Open Interpreter, OpenClaw, opencode, OpenHands CLI, Pi and Qwen Code, which say how many each answer took. Copilot CLI says it only when it ends.
Factory droid, Hermes Agent, Mastra Code, Mistral Vibe and the OpenHands CLI keep only the sum of a session, which counts on the day of its last change. Other AI tools are
left out. Of Letta Code it counts the conversations on your machine, without their subagents, and not those in Letta Cloud.

| Column | Meaning |
|---|---|
| `new input` | What the model read anew |
| `output` | What the model wrote, with its thinking. Cline leaves the thinking of some models out |
| `from cache` | What it read from the cache of the provider, which costs less |
| `to cache` | What it read and put in the cache |

It knows no prices, as they change and differ per plan. `extra-memory tokens --prices prices.json` shows what each model, project and tag cost at the prices
in your own file, each for a million tokens:

```json
{
  "claude-opus": { "input": 5, "output": 25, "cache_read": 0.5, "cache_write": 6.25 },
  "gpt": { "input": 2, "output": 10, "cache_read": 0.2 }
}
```

The numbers above are examples, so put in those of your provider. A name stands for every model that starts with it, and the longest one that
fits counts. A model is named apart, without a cost, when a price that it needs is missing.
A session with two tags counts for each, so the tags can add up to more than the whole.

`extra-memory tokens --prices prices.json --save` also keeps the prices on this machine, in `~/.extra-memory/prices.json`. From then on `tokens` shows
the cost without `--prices`, and [`browse`](#browse) has it under "Numbers" and, if you tick it, under "Report". Save again after a change, or
delete that file to stop it.

`extra-memory tokens --during 2026 --per month` shows all months of the year in place of the days, and `--per week` the weeks, each from its Monday
on. `extra-memory tokens --during last-month --compare` also shows how the month differs from the one before, and with `--prices` what both cost.

`extra-memory tokens --during this-month --budget 50` begins with how much of 50 is used at your prices, and how much is left or over. From the second
day of a time that still runs, it also says what it comes to at the end if it goes on like this.

`extra-memory tokens --csv` prints the days with exact numbers, for a spreadsheet. With `--per` it prints the weeks or months.

Sessions from before version 2.195.0 are counted when their files are read again: run `bun client/ingest.ts --all` once on each machine. Those of
Deep Agents Code, Hermes Agent and Mastra Code are read again by themselves the next time you use the tool. Those of Gemini CLI, Kilo Code and opencode are
counted from version 2.171.0 on. Files that the AI tool has deleted since then can't be counted.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project. Default: every project |
| `--tag <tag>` | Only sessions with this [tag](#tag) |
| `--machine <name>` | Only this machine |
| `--client <name>` | Only this AI tool, by its [name](supported-tools.md) |
| `--since <time>`, `--until <time>` | As for `sessions`, default from `7d` ago |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--per <period>` | Show weeks or months in place of days: `week` or `month` |
| `--compare` | Also show how much more or less it is than in the time just before, as long as this one. Not with `--csv` |
| `--csv` | Print the days as comma-separated values |
| `--prices <file>` | Also show the cost of each model, project and tag, at the prices in this JSON file. Default: the saved prices, if any. Not with `--csv` |
| `--budget <amount>` | Also show how much of this amount is used at your prices, and what is left. Needs `--prices` or saved prices. Not with `--csv` |
| `--save` | Keep the prices of `--prices` on this machine, for the next times |

## private

`extra-memory private` lists the private folders, and the sessions that were stored from them before.

`extra-memory private add <folder>` says that work in `<folder>`, and in every folder inside it, is not stored from now
on. It counts for every machine and AI tool. `extra-memory private remove <folder>` stores new work there again. See
[Keep a folder out of memory](../how-to/keep-a-folder-private.md).

## projects

`extra-memory projects` lists the projects, and the folders that hold projects.

`extra-memory projects add <folder>` says that each folder inside `<folder>` is a project of its own. It counts for every
machine, whatever the name of the home folder there. Sessions that are already stored move to their new project.
To-do lists do not: they stay with the project they were written for. `projects remove <folder>` undoes it.

`extra-memory projects rename <name> <new name>` gives everything stored for a project another name, with its to-do lists.
When the new name has work already, it asks, and makes the two one project. New work still gets its project from its
folder.

| Flag | Meaning |
|---|---|
| `--dry-run` | With `rename`: say what would change, and change nothing |
| `-f`, `--force` | With `rename`: do not ask when the new name has work already. Needed then when there is no terminal |

## name

`extra-memory name <id> <words...>` gives a session a name of up to 200 characters. Every list shows it in place of the first prompt,
in [`browse`](#browse) and for a new AI session too. The first characters of the id are enough, and [`sessions`](#sessions) shows it.
[`search`](#search) finds the name, and exports and backups keep it. A new name replaces the old one.

| Flag | Meaning |
|---|---|
| `--remove` | Take the name off |

## tag

`extra-memory tag <id> release billing` gives a session the tags `release` and `billing`, and `extra-memory sessions --tag release --project '*'`
lists every session with one, in any project and from any machine. `extra-memory tag` lists all tags with the number of sessions.
[`search`](#search), [`recap`](#recap) and [`hours`](#hours) take `--tag` too, for example to count the hours for one client over several projects. The first
characters of the id are enough.

`extra-memory tag acme --project shop` gives every session of a project the tag, also only those of a time with `--since` and `--until`. With
`--new` the sessions that are stored from now on get it by themselves, and `--new --remove` ends that. `extra-memory tag` shows for which projects it
is so. See [Report your work and hours](../how-to/report-work.md).

`extra-memory tag <tag> --to <new tag>` gives a tag another name in every session that has it, of any project. When the new one exists already, the
two become one.

A tag is one word of at most 50 letters, digits, `-`, `_`, `.` or `/`. Capitals make no difference. Exports and backups keep the tags.

`extra-memory tag acme --rate 90` saves what an hour of work for a client costs, for every machine. [`hours`](#hours) and [`report`](#report) use it
with `--tag acme --rate saved`, and `hours --by tag --rate saved` takes the rate of each tag. `--rate none` takes it off.

| Flag | Meaning |
|---|---|
| `--remove` | Take these tags off the session. Without a tag: all of them |
| `--to <tag>` | Give this tag another name, in every session |
| `--rate <amount>` | Save what an hour of work with this tag costs, such as `90` or `90.50`. `none` takes it off |
| `-p`, `--project <name>` | With tags and without an id: every session of this project, or of all with `'*'`. Alone: list only the tags of this project |
| `--since <time>`, `--until <time>` | With `--project`: only sessions of this time, as for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--new` | With `--project`: give the tags to new sessions from now on, and change nothing that is stored |
| `--dry-run` | With `--project`: say how many sessions it would be, and change nothing |

## move

`extra-memory move <id> <project>` puts one session in another project, such as one that you began in the wrong folder. The first
characters of the id are enough, and [`sessions`](#sessions) shows it. What the session still does goes to that project too.
A project that does not exist yet is made. To-do lists stay where they are.

To move the work of a whole project, use [`projects rename`](#projects).

## undelete

`extra-memory undelete` lists the deleted sessions that a daily backup on this machine still holds, the last deleted first, and
`extra-memory undelete <id...>` brings them back as they were in the newest backup with them: with their tags and their name, but not
pinned. The first characters of an id are enough. Run it on the machine that runs the memory, or on one that keeps [copies](#copies).

It brings back sessions, not to-do lists. A text that [`redact`](#redact) took out after that backup comes back too, unless it is a known form of
secret. A session that is older than [`keep`](#keep) allows is soon deleted again. A dump of Postgres is not read.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Every deleted session of this project that a backup holds |
| `--from <file>` | Look only in this backup or [export](#export) |
| `--password-file <file>` | The file with the password, for encrypted backups. Default: the one that they are made with |
| `--dry-run` | Say what would come back, and change nothing |

## keep

`extra-memory keep` says for how long sessions are kept. Everything is, until you choose a time.

`extra-memory keep 365d` deletes the sessions of every project that had no work in the last 365 days, and from then on each
session 365 days after its last work. It shows how many there are now, and asks first. A time is a number of days (`365d`), weeks (`52w`) or years
(`2y`). [Pinned](#pin) sessions, your own [notes](#note) and to-do lists stay. `extra-memory keep forever` stops it. What was deleted does not come back.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would be deleted, and change nothing |
| `-f`, `--force` | Do not ask |

The setting is not in backups or exports, so a memory that is restored keeps everything until you choose again. Older chats that you
[`import`](#import) while a time is set are deleted within the hour.

## space

`extra-memory space` shows what takes the disk space of the memory: the whole database, the stored texts per project, AI tool and kind of text,
and the largest sessions with their ids. It changes nothing. To make room, [`delete`](#delete) a session or a project, or let [`keep`](#keep)
delete old ones, and then run [`compact`](#compact).

| Flag | Meaning |
|---|---|
| `-n`, `--limit <n>` | 1 to 100 projects, AI tools and sessions, default 10 |

## compact

`extra-memory compact` gives the disk space of [deleted](#delete) sessions back. New work takes that space by itself, so this only
helps when the disk is short of room. Other commands wait while it runs, and it needs free space for a copy of the largest table.

## machines

`extra-memory machines` lists the machines whose work is stored, the latest work first.

`extra-memory machines rename <name> <new name>` gives everything stored of a machine another name. A machine's work carries its
host name, so use this after that name changed. When the new name has work already, it asks, and makes the two one machine. New
work still gets the name that the machine has itself. It took 3 seconds for 50,000 events.

| Flag | Meaning |
|---|---|
| `--dry-run` | With `rename`: say what would change, and change nothing |
| `-f`, `--force` | With `rename`: do not ask when the new name has work already. Needed then when there is no terminal |

## delete

`extra-memory delete <id>` shows a session, asks, and deletes it from memory. Its id is remembered, so
reading its transcript again stores nothing. The first characters of the id are enough, except with `--force`.

`extra-memory delete --list <name>` deletes a to-do list, with its finished items. `extra-memory delete --project <name>`
deletes every session that began in a project, and its lists. It names sessions that began in another project and ran
partly in this one: these stay.

`extra-memory delete --before <time> --project <name>` deletes the sessions of a project without work since that time, and with
`--project '*'` those of every project. Pinned sessions, your own notes and to-do lists stay. Add `--client note` to delete old notes.

`extra-memory delete --tag <tag>` deletes every session with a [tag](#tag), for example all work for a client when the contract ends. Pinned
sessions and notes with the tag go too. To-do lists have no tag, so they stay.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Everything of this project. With `--list` or `--tag`, only that list or those sessions of it |
| `--tag <tag>` | Every session with this tag, of every project or of `--project` |
| `--list <name>` | This list, of the project of the current folder or of `--project` |
| `--before <time>` | With `--project`: only sessions whose last work is older than this: a time ago (`365d`, `52w`) or a UTC date |
| `--machine <name>`, `--client <name>` | With `--before`: only this machine, or only this AI tool |
| `--dry-run` | Say what would be deleted, and delete nothing |
| `-f`, `--force` | Do not ask first. Needed when there is no terminal |

## context

`extra-memory context` shows a project's [pinned](#pin) sessions, recent sessions with the [files](#files) they changed, and open lists.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project |
| `-n`, `--limit <n>` | 1 to 30 sessions, default 8 |

## lists

`extra-memory lists` shows to-do lists. The AI writes them with [`work_state_write`](mcp-tools.md).

`extra-memory lists <action> <list> <task>` changes one item. `add` adds it, and makes the list if there is none. `start`,
`done` and `drop` take an item's text, or words that only one item contains. A list closes with its last open item.

`extra-memory lists edit <list> <task> --to <text>` corrects the text of an item. It keeps its status, its day and its place.
`lists move <list> <task> --to <other list>` puts an item into another list of the project, which it makes if there is none, and
`lists rename <list> --to <name>` gives a whole list another name.

`extra-memory lists add ops Check the backups --every month` adds an item that comes back: `done` gives it its next day after today and leaves it open.
It goes by its first day, which is today unless `--due` names another, so an item of the 31st is due on the last day of a shorter month. Done
twice on one day counts once. `drop` ends it, and `lists start <list> <task> --every none` makes it an item for one time.

`extra-memory lists --finished --during last-week --project '*'` shows what was finished in a time, by day, the newest first. An item counts on the day
of its last change, and one that comes back on each day that it was done.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project. `'*'` shows the lists of every project, latest change first |
| `--list <name>` | Only show this list |
| `-a`, `--all` | Include finished lists and items |
| `--due <day>` | With `add` or `start`: the day by which the item is due, as `today`, `tomorrow`, `3d`, `2w` or `2027-01-31`. `none` takes it off |
| `--every <time>` | With `add` or `start`: how often the item comes back, as `day`, `week`, `month`, `year`, `2w` or `3m` (months). `none` ends that |
| `--due <day>` | Without an action: only open items that are due by that day, or overdue |
| `--to <text>` | With `edit`: the new text of the item. With `move`: the other list. With `rename`: the new name |
| `--markdown` | Without an action: print the items with check boxes, as Markdown |
| `--calendar` | Without an action: print the open items with a due day as a calendar file |
| `--finished` | Without an action: show the items that were finished, by day |
| `--since <time>`, `--until <time>` | With `--finished`: as for `sessions`, default from `7d` ago |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--dry-run` | With `import`: say what would change, and change nothing |

Items that are due first come first, here and in what a new AI session sees.

`extra-memory lists import <list> <file>` brings a list up to date with the check boxes of a Markdown file, such as a `TODO.md`, or of standard
input with `-`. `[ ]` is to do, `[/]` in progress, `[x]` done and `[-]` dropped, and ` (due 2027-01-31)` or ` (due 2027-01-31, every 2 weeks)` at the end is the day. Items that the file does
not have stay as they are. Finished ones that the list does not have are passed over. `lists --markdown` writes the same form.

`extra-memory lists --calendar --project '*' > due.ics` writes a calendar file ([iCalendar](https://www.rfc-editor.org/rfc/rfc5545)) with one
all-day event for each open item that has a due day. Open it with a calendar app to add them. An item keeps its identity, so an app that goes by it
changes the event when you add a newer file. An item that comes back is a repeating event, or only the next one if it is due after the 28th. An event of a finished item is not taken away.

## start

`extra-memory start` shows the text that a new AI session in this folder gets from the memory, and its length: the [pinned](#pin)
sessions, the 6 newest sessions and the open lists of the project, in at most about 9,000 characters. Codex CLI, Open Interpreter and Grok Build get at most about 7,000.

`extra-memory start 3` gives new sessions on this machine only the 3 newest ones. The number is 1 to 15. `start off` gives them nothing,
and `start on` goes back to 6. This is for every project and AI tool on the machine. What a prompt brings up is set with [`recall`](#recall),
and everything is still stored.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Show the text of another project |

## recall

Before each prompt, the hooks look for past sessions that share at least two distinctive words with it, and give up to 5 of
them to the AI tool. `extra-memory recall <prompt...>` shows the words and those sessions, without an AI tool. A real session
leaves itself out, and this command cannot.

Without a prompt it says whether this is on for this machine.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--off` | Prompts bring up nothing on this machine, in any AI tool. New sessions still start with the recent work, and everything is still stored |
| `--on` | Prompts bring up past sessions again |

## note

`extra-memory note <text...>` stores a note of your own, as a session with one prompt. New sessions of the project see it
among the recent work, and `search --client note` finds only notes. `note -` reads the text from standard input. A note
has at most 20,000 characters. Known [secrets](../explanation/security-model.md) in it are removed.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project |
| `--pin` | Also [pin](#pin) it |
| `--until <time>` | With `--pin`: end the pin by itself, as for [`pin`](#pin). The note stays stored |
| `--tag <tag>` | Give the note this [tag](#tag). Several with a comma: `--tag acme,billing` |
| `--edit <id>` | Put the text in this note instead. The note keeps its id, time and pin. The old text is gone, except from backups |

## notes

`extra-memory notes` lists the notes of a project, the newest first, each with its id and the first 600 characters.
One that is longer says how to see all of it.
`extra-memory notes port` lists those that [`search`](#search) finds with that word. What an AI tool stored with `remember` is not a note of yours: `search` finds it.

`extra-memory notes --project '*' --markdown > notes.md` saves your notes as one Markdown file, each in full under its time and project.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Another project, or every project with `'*'` |
| `--tag <tag>` | Only notes with this [tag](#tag) |
| `--machine <name>` | Only notes written on this machine |
| `--since <time>`, `--until <time>` | As for `sessions` |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--markdown` | Print each note in full, as Markdown |
| `-n`, `--limit <n>` | 1 to 50 notes, default 20. With `--markdown` and no words: 1 to 500, default 500 |

## pin

`extra-memory pin <id>` shows a session or note to every new session of its project, before the recent ones. The first
characters of the id are enough. Without an id it lists the pins of the project, newest pin first. At most 100 sessions can
be pinned. [Keep something in view](../how-to/keep-something-in-view.md) says what a new session sees.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Without an id: the pins of another project, or of every project with `'*'` |
| `--remove` | Take the pin off. The session stays stored |
| `--until <time>` | End the pin by itself: after a day (`today`, `tomorrow` or `2027-01-31`), by the clock of this machine, or `12h`, `3d` or `2w` from now. The session stays stored |

## redact

`extra-memory redact` removes known [secrets](../explanation/security-model.md) from text that is already stored.
New text is cleaned when it arrives. It counts first, then asks.

`extra-memory redact <text...>` removes that text instead, such as a name or a password without a known form, and puts
`[removed]` in its place. Write it as it was in the prompt, reply or command, with at least 4 characters. Where a
tool call holds it with escaped quotes, backslashes or line breaks, it is found too. New work that contains it is
stored again. `redact -` reads the text from standard input, so that it is not in your shell's history. It then needs
`--force` or `--dry-run`. Names of projects, machines, lists and folders do not change.

| Flag | Meaning |
|---|---|
| `--dry-run` | Count what would change, and change nothing |
| `-f`, `--force` | Do not ask first. Needed when there is no terminal |

## demo

`extra-memory demo` saves a made-up session, restarts the database, finds the session and removes it. It uses a new
temporary folder and removes that at the end, also after Control+C. It opens no port, uses no network, and does not read
or change your memory, settings or AI tools. [Try the demo](../tutorials/try-the-demo.md) goes through it.

## setup

`extra-memory setup` starts a memory on this machine with the built-in database, now and at every login, and then runs
[`install`](#install). It is safe to run again, for example after an update or after moving the repository. If this
machine already uses a memory that answers, it only connects the AI tools.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would change, and change nothing |
| `--remove` | Stop the memory and do not start it at login. The data stays |
| `--new-token` | [Replace the token](../how-to/replace-the-token.md) of the memory, and restart it |

On Linux it uses systemd. To keep the memory running while you are logged out, run `loginctl enable-linger` once.

## serve

`extra-memory serve` runs the same memory in this terminal until you stop it with Control+C.

## export

`extra-memory export [file]` saves the whole memory to one compressed file. Without a name, the file gets the time as
its name, in the current folder.

`extra-memory export <folder> --markdown` writes each session as a Markdown file instead, in a folder per project, to read in an
editor or a notes app such as Obsidian. A second run writes only the sessions that went on. It never deletes a file, so a session that you
delete from the memory stays in the folder. Such a folder cannot be imported.

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Only this project: its events, lists and pins. Folder settings and the ids of deleted sessions are not in the file |
| `--tag <tag>` | Only sessions with this [tag](#tag), of every project or of the one in `--project`. To-do lists and pins are not in the file, and neither are other tags of these sessions |
| `--since <time>`, `--until <time>` | Only sessions with work in this time, as for `sessions`. Such a session is in the file from start to end. To-do lists and pins are not in it |
| `--during <period>` | A whole [day, week, month or year](#a-day-week-month-or-year) in place of these two |
| `--markdown` | Write Markdown files into a folder |
| `-f`, `--force` | Replace the file if it exists. With `--markdown`: write every file again, for example after [`redact`](#redact) |
| `--password-file <file>` | Encrypt with the password in this file. Default: the file in `XM_BACKUP_PASSWORD_FILE`, if that is set |

## import

`extra-memory import <file>` adds the content of an exported file, or of any other
[memory file](memory-file.md). It reads the whole file first: with a mistake in it, it names the line and imports nothing. What is already there is not added again, and deleted
sessions stay deleted.

It also reads the data export of ChatGPT, Claude, the Gemini app (Google Takeout), Grok and DeepSeek: the zip file, the unpacked
folder or the JSON file in it. See [Add your chats](../how-to/add-chatgpt-and-claude-chats.md).

A folder with Markdown files, or one such file, becomes notes: one for each file, with the name of the file on top. See
[Add your Markdown files](../how-to/add-markdown-files.md).

| Flag | Meaning |
|---|---|
| `-p`, `--project <name>` | Store the notes or the chats under this project. Default for Markdown files: the project of their folder. Default for chats: `chatgpt`, `claude-ai`, `gemini-app`, `grok` or `deepseek` |
| `--dry-run` | Check the file, and import nothing |
| `--password-file <file>` | The file with the password, for an encrypted file. Default: the file in `XM_BACKUP_PASSWORD_FILE` |

## copies

`extra-memory copies on` keeps a copy of the whole memory on this machine, for when the host is lost. It is for a machine that
uses the memory of another one, and refuses on the host, which has [backups](../how-to/back-up-and-restore.md). It saves a copy
at once. After that, the first AI turn that ends here a day after the newest copy makes the next one, in the background. The
newest 3 stay. An older one that is more than twice as large as the new one stays too, because the host may have lost a part.

`copies` says if this is on, and names the newest copy. `copies off` makes no more copies, and deletes none.

| Flag | Meaning |
|---|---|
| `--password-file <file>` | With `on`: encrypt the copies with the password in this file. Later runs of `on` keep it |

## restore

`extra-memory restore [file]` replaces a built-in database that no longer opens with the newest daily backup, or with the
file you name. The steps are in [Restore a damaged database](../how-to/back-up-and-restore.md#restore-a-damaged-database).
It changes nothing when the memory runs or the database still opens.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would change, and change nothing |
| `-f`, `--force` | Also replace a database that still opens |
| `--password-file <file>` | The file with the password, for an encrypted backup. Default: the file that the daily backups use |

## install

`extra-memory install [tool...]` connects AI tools to this copy of the repository: it registers the hooks and the MCP
server. Without a name it connects every [supported tool](supported-tools.md) it finds. Run it again after moving the
repository. It keeps your other settings and hooks, and saves the old file beside each file it changes, with
`.bak-extra-memory` at the end.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would change, and change nothing |

## uninstall

`extra-memory uninstall <tool...>` disconnects AI tools on this machine. It takes out the hooks, the plugin and the MCP server
that [`install`](#install) put in, also those of an older copy of the repository. Your other settings, hooks and comments
stay, and the old file is saved beside each file it changes, with `.bak-extra-memory` at the end.

From then on, new sessions of that tool are not stored, and `doctor` and `install` without a name leave it out. What is
already stored stays. `extra-memory install <tool>` connects it again.

VS Code and Copilot CLI share their hooks and sessions. While one of them is connected, these stay.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would change, and change nothing |

## update

`extra-memory update` gets the newest version with git, and restarts the memory if it runs on this machine: with the
built-in database it runs [`setup`](#setup) again, with Docker it builds the API container again. It stops when you
changed files of the repository yourself.

When a step fails, or you stop it, the next `update` repeats the steps, and `doctor` says that the update is not finished.
When Docker's password helper gives no answer within 10 seconds, the build goes on without it: it only gets public images.
Your Docker settings are not changed. A step that takes more than 2 minutes is explained, and one that takes 20 minutes is stopped.

| Flag | Meaning |
|---|---|
| `--dry-run` | Say what would change, and change nothing |
| `-f`, `--force` | Repeat the restart when nothing is new |

## completion

`extra-memory completion <bash|zsh|fish>` prints a script that completes commands and flags with the Tab key, and the names of your
projects, tags, machines and AI tools after `--project`, `--tag`, `--machine` and `--client`. The command must run as `extra-memory`. Turn it on for new terminals:

| Shell | Add this |
|---|---|
| zsh | `source <(extra-memory completion zsh)` in `~/.zshrc`, after `compinit` |
| bash | `source <(extra-memory completion bash)` in `~/.bashrc`. The bash 3.2 of macOS needs `eval "$(extra-memory completion bash)"` |
| fish | Nothing: run `extra-memory completion fish > ~/.config/fish/completions/extra-memory.fish` once |

The script of fish is a file, so write it again after an update. `extra-memory completion project` prints the names that the scripts use, one on each line. So
do `tag`, `machine` and `client`. It prints nothing when the memory does not answer.

## doctor

`extra-memory doctor` checks that the memory API answers, that it accepts this machine's token, and that its
database works. When the memory of this machine stopped with an error, it says which one. It also shows the newest session stored from this machine, also for each
AI tool found here, so that a tool that stopped storing stands out, and lines that start with `Problem:` for
missing hooks of an AI tool, sessions that wait to be stored or an outdated memory API. On the machine that runs the memory it also shows the newest
backup, and reports a problem when there is none or it is 2 days old or more.

| Flag | Meaning |
|---|---|
| `--fix` | Repair what can be repaired from here, then check again. Missing hooks are added with `install`. Sessions that wait are stored, and so are all past sessions when none from this machine is stored yet. It does not update, restore or make a backup |
| `--dry-run` | With `--fix`: say what would be done, and change nothing |
| `--backups` | Also read the newest backup on this machine, and the newest of its [copies](#copies), from the first line to the last, as a restore would. It changes nothing. A dump of Postgres is not read |

## Scripts

Each one except `encrypt.ts` prints its usage with `--help`.

| Script | Purpose |
|---|---|
| `bun client/ingest.ts` | Store sessions of Claude Code, Codex CLI, Copilot CLI, Aider, Cline, CodeBuddy Code, Deep Agents Code, Factory droid, Crush, goose, gptme, Grok Build, Hermes Agent, Qwen Code, Kimi Code, Letta Code, LLxprt Code, Mastra Code, Mistral Vibe, nanobot, Nanocoder, Oh My Pi, Open Interpreter, OpenClaw, OpenHands CLI, Pi, Xum and Zed by hand |
| `./status.sh` | Docker setup: health of the host on one screen |
| `./backup.sh` | Docker setup: back up the database, or schedule that with `--schedule` |
| `bun server/encrypt.ts` | Encrypt or decrypt a file, such as an encrypted backup of `backup.sh` |
| `./box-connect.sh` | Connect or disconnect a box |
| `./scripts/upgrade-from-claude-extra-mem.sh` | Move an installation of claude-extra-mem 1.x |
