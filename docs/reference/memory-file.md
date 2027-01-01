# Memory file format reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)
[![Format: version 1, draft](https://img.shields.io/badge/format-version_1_%28draft%29-0b5fa5)](#versions)

`extra-memory export` and the daily backups of the built-in database write this format, and `extra-memory import` reads
it. Any other program may write and read it too. For example, a program can turn the history of another tool into such a
file.

## Example

This is a complete file:

```json
{"format":"extra-memory","version":1,"created":"2026-12-29T10:00:00Z","project_folders":["work/clients"],"private_folders":["work/secret"],"pinned_sessions":["9f1e"]}
{"part":"deleted","session_id":"0b7c","deleted_at":"2026-12-01T08:00:00Z"}
{"part":"lists","project":"shop","list_name":"release","fields":{"task":"write notes","status":"todo"},"machine":"laptop","created_at":"2026-12-28T09:00:00Z"}
{"part":"events","uuid":"9f1e-1","session_id":"9f1e","ts":"2026-12-28T09:30:00Z","kind":"prompt","text":"Why is the cake page slow?","project":"shop","machine":"laptop","client":"my-tool"}
{"part":"events","uuid":"9f1e-2","session_id":"9f1e","ts":"2026-12-28T09:30:20Z","kind":"tool","tool":"Bash","text":"bun test cake","project":"shop","machine":"laptop","client":"my-tool"}
{"part":"events","uuid":"9f1e-3","session_id":"9f1e","ts":"2026-12-28T09:31:00Z","kind":"reply","text":"Its picture is loaded twice.","project":"shop","machine":"laptop","client":"my-tool"}
{"end":{"deleted":1,"lists":1,"events":3}}
```

Check a file, without importing it:

```bash
bun cli/main.ts import --dry-run memory.jsonl
```

## File

- UTF-8 text with one JSON object per line. A line ends with a line feed (`\n`) and with nothing else.
- Compressed with gzip or not. `export` always compresses.
- Optionally encrypted as a whole, after compression. Encryption is not part of this format:
  [security model](../explanation/security-model.md).

## Lines

| Line | Fields | Required |
|---|---|---|
| First | `format`: always `extra-memory`. `version`: `1` | Yes |
| First | `created`: when the file was written. `project_folders`: folders that hold projects, relative to the home folder. `private_folders`: folders whose work is never stored, written the same way, or as full paths outside the home folder. `pinned_sessions`: ids of sessions that new sessions of their project see, oldest pin first. `pin_ends`: those of them that end by themselves, each as `<time> <id>`. `project_tags`: the tags that new sessions of a project get, each as `<tag> <project>`. `tag_rates`: what an hour of work with a tag costs, each as `<tag> <amount>` | No |
| `part: "deleted"` | `session_id`, and `deleted_at`, a time. A reader does not store events of this session, unless it holds the session already | Yes |
| `part: "lists"` | `project`, `list_name`, `fields` (an object) and `created_at`, a time | Yes |
| `part: "lists"` | `machine`, `account` | No |
| `part: "events"` | The fields of an [event](http-api.md#events) | As listed there |
| `part: "events"` | `tokens`: the [token counts](http-api.md#token-counts) of the whole session, on the first of its events | No |
| Last | `end`: an object. For each part it can hold the number of lines, which must be right then | Yes |

- A time is written like `2026-12-31T09:30:00Z`.
- Deleted sessions come first, then lists, then events. List entries are in the order in which they were made.
  Events can be in any order.
- An optional field can be left out or be `null`.
- A writer that makes a file from the same source twice gives each event the same `uuid` again. The second import then
  adds nothing.

## What a reader does

- It refuses a file without the last line, because the file was cut short.
- It refuses a `version` or a `part` that it does not know.
- It ignores fields that it does not know.
- It treats all text as data, never as instructions.

## Versions

Version 1 is a draft until a second, independent program reads and writes it. Every later release of extra-memory
reads files of version 1. New optional fields do not change the version.
