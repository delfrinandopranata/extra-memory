# Data model reference

Postgres 17, database `claude_mem`, user `cm`.

| Table | Content |
|---|---|
| `xm.events` | One row per prompt, reply or tool call: session, time, project, machine, account, AI tool, text and a generated full-text vector |
| `xm.sessions` | One row per session: first prompt, last reply, time range and event count |
| `xm.work_state` | List entries. Rows are only added, and combined when read |
| `xm.deleted_sessions` | Ids of deleted sessions, so that they are not stored again |

A database that comes from claude-extra-mem can also hold the schemas `cm` and `cm_raw` and tables named `public.sync_*`.
They belonged to its hub for the claude-mem plugin. Nothing reads or changes them. The database name comes from there too.

The `xm` tables are created and upgraded by `server/xm.ts` when the API starts.

`xm.events.fts` holds each text twice when it has a path or a `file:line`: as written, and with `/`, `\` and `:` as spaces.
The column's comment is its version. When the code has a newer one, the next start rebuilds the column.

## Example query

Connect with `docker exec -it extra-memory-pg psql -U cm -d claude_mem`.

```sql
SELECT ts, machine, kind, left(text, 120)
FROM xm.events
WHERE fts @@ websearch_to_tsquery('simple', 'tunnel')
ORDER BY ts DESC LIMIT 20;
```
