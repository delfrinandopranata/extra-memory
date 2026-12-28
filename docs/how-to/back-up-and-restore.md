# Back up and restore

## Without Docker

The memory backs itself up every day to `~/.extra-memory/backups/` and keeps the newest 7. To save a copy yourself, for
example on another disk:

```bash
bun cli/main.ts export /Volumes/disk/memory.jsonl.gz
```

Anyone who has the file can read your memory: it is not encrypted.

To restore, read a file into a memory. It adds what is missing and changes nothing else, so it is safe to repeat:

```bash
bun cli/main.ts import ~/.extra-memory/backups/<file>.jsonl.gz
```

To use another folder for the daily backups, set `XM_BACKUP_DIR` when you run setup:
`XM_BACKUP_DIR=<full path> bun cli/main.ts setup`.

## With Docker

`export` and `import` work here too. The script below makes a copy of the whole database instead.

### Back up now

```bash
./backup.sh
```

This writes a compressed dump to `~/.extra-memory/backups/` and keeps the newest 7. A failed run leaves no
partial file.

To use another folder, set `XM_BACKUP_DIR` to its full path in `.secrets.env`.

### Back up every day

On the host (macOS), this backs up at 03:17 each day. It replaces an earlier schedule:

```bash
./backup.sh --schedule
```

Check it, or stop it with `./backup.sh --unschedule`:

```bash
launchctl print "gui/$(id -u)/com.extra-memory-backup"
ls -lt ~/.extra-memory/backups/
```

### Restore

**This replaces everything in the database with the content of the dump.** Run `./backup.sh` first if the current
content may still be needed. Copy the file you want to restore out of the backup folder before that, because each
backup deletes the oldest one above 7.

```bash
. ./.secrets.env
docker exec -i -e PGPASSWORD="$PG_PASSWORD" extra-memory-pg \
  pg_restore -U cm -d claude_mem --clean --if-exists < <file>.dump
```
