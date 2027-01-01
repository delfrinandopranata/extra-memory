# Data model reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

Without Docker, the tables are in a built-in Postgres 19 ([PGlite](https://pglite.dev)) that only the memory itself can
open. It used about 400 MB of memory with 60,000 events, and up to 1 GB while they were read in. With Docker, they are in Postgres 17, database `claude_mem`, user `cm`.

| Table | Content |
|---|---|
| `xm.events` | One row per prompt, reply or tool call: session, time, project, machine, account, AI tool, text and a generated full-text vector |
| `xm.sessions` | One row per session: first prompt, last reply, time range and event count |
| `xm.tokens` | One row per answer of a model: session, time, model and its tokens. They go with their session |
| `xm.work_state` | List entries. Rows are only added, and combined when read |
| `xm.settings` | `project_folders`: the folders that hold projects. `private_folders`: the folders whose work is never stored. `pinned_sessions`: ids of the pinned sessions, oldest pin first. `pin_ends`: when a pin ends by itself, by session id. `project_tags`: the tags that new sessions of a project get, each as `<tag> <project>`. `tag_rates`: what an hour of work costs, by tag |
| `xm.deleted_sessions` | Ids of deleted sessions, so that they are not stored again |

A database that comes from claude-extra-mem can also hold the schemas `cm` and `cm_raw` and tables named `public.sync_*`.
They belonged to its hub for the claude-mem plugin. Nothing reads or changes them. The database name comes from there too.

The `xm` tables are created and upgraded by `server/xm.ts` when the API starts.

`xm.events.fts` holds each text twice when it has a path or a `file:line`: as written, and with `/`, `\` and `:` as spaces.
The column's comment is its version. When the code has a newer one, the next start rebuilds the column.

## Example query

With Docker, connect with `docker exec -it extra-memory-pg psql -U cm -d claude_mem`.

```sql
SELECT ts, machine, kind, left(text, 120)
FROM xm.events
WHERE fts @@ websearch_to_tsquery('simple', 'tunnel')
ORDER BY ts DESC LIMIT 20;
```

## Export file

`extra-memory export` writes the [memory file format](memory-file.md).
