# Back up and restore

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

## Without Docker

The memory backs itself up every day to `~/.extra-memory/backups/` and keeps the newest 7. To save a copy yourself, for
example on another disk:

```bash
bun cli/main.ts export /Volumes/disk/memory.jsonl.gz
```

Anyone who has the file can read your memory, unless you [encrypt it](#encrypt-backups).

To add what a file holds to a memory, import it. It adds what is missing and changes nothing else, so it is safe to repeat:

```bash
bun cli/main.ts import ~/.extra-memory/backups/<file>.jsonl.gz
```

To give someone one project, or to move it to another memory, export only that. Read it first if others will get it: it holds
your prompts, the replies and tool calls, with folder paths and the name of your machine.

```bash
bun cli/main.ts export --project <name> project.jsonl.gz
gunzip -c project.jsonl.gz | less
```

With `--tag acme` in place of `--project <name>`, the file holds the sessions with that [tag](../reference/cli.md#tag), for example all work for one
client.

The daily backups are on the same disk as the memory. To have a copy on another machine, see
[Survive the loss of the host](survive-the-loss-of-the-host.md).

### Restore a damaged database

A power cut can damage the built-in database, because it cannot make the disk write at once. The memory then stops at
each start, and its log says that the database can't be opened. On the machine that runs the memory:

```bash
bun cli/main.ts restore --dry-run   # what would change
bun cli/main.ts restore
```

This moves the damaged database aside, restores the newest backup, and stores what this machine's session files hold since
then. Nothing is deleted. Other machines send their newer sessions by themselves, the next time an AI tool is used there.
They need version 2.18.0 or later for that.

These things from after the backup do not come back:

- Sessions of Gemini CLI and Cursor, notes that an AI saved with `remember`, and changes to lists.

A session that you deleted after the backup was made comes back. Delete it again.

### Change the daily backups

To use another folder for the daily backups, or to keep another number of them, say so when you run setup. Later runs of
setup and updates keep these settings:

```bash
XM_BACKUP_DIR=<full path> XM_BACKUP_KEEP=3 bun cli/main.ts setup
```

To see when the last backup was made, run `bun cli/main.ts doctor`. It reports a problem after 2 days without one. To know that the newest one
can be read back, run `bun cli/main.ts doctor --backups`: it reads the whole file, as a restore would, and changes nothing.

## Encrypt backups

Do this when the backup folder is synced to a cloud, or is on a disk that others can reach. Make a file with a password:

```bash
(umask 077; openssl rand -base64 32 > ~/.extra-memory/backup-password)
```

**Keep a copy of the password somewhere else, such as in a password manager. Without it nobody can read the backups.**

Then encrypt the daily backups. Backups that exist already are not changed:

- Without Docker, run setup once:
  `XM_BACKUP_PASSWORD_FILE=~/.extra-memory/backup-password bun cli/main.ts setup`
- With Docker, add `XM_BACKUP_PASSWORD_FILE=<full path>` to `.secrets.env`.

If the password file cannot be read, no backup is made. It is never written without encryption instead.

To encrypt a single copy, and to read an encrypted file:

```bash
bun cli/main.ts export --password-file ~/.extra-memory/backup-password
bun cli/main.ts import --password-file ~/.extra-memory/backup-password <file>.jsonl.gz.enc
```

## With Docker

`export` and `import` work here too. The script below makes a copy of the whole database instead.

### Back up now

```bash
./backup.sh
```

This writes a compressed dump to `~/.extra-memory/backups/` and keeps the newest 7. A failed run leaves no
partial file.

To use another folder, set `XM_BACKUP_DIR` to its full path in `.secrets.env`. To keep another number of backups, add
`XM_BACKUP_KEEP=3` there. The next backup deletes the older ones above that number.

### Back up every day

On the host, this backs up at 03:17 each day. It replaces an earlier schedule:

```bash
./backup.sh --schedule
```

Check it, or stop it with `./backup.sh --unschedule`:

```bash
launchctl print "gui/$(id -u)/com.extra-memory-backup"   # macOS
systemctl --user list-timers extra-memory-backup         # Linux
ls -lt ~/.extra-memory/backups/
```

### Restore

**This replaces everything in the database with the content of the dump.** Run `./backup.sh` first if the current
content may still be needed. Copy the file you want to restore out of the backup folder before that, because each
backup deletes the oldest one above that number.

```bash
. ./.secrets.env
docker exec -i -e PGPASSWORD="$PG_PASSWORD" extra-memory-pg \
  pg_restore -U cm -d claude_mem --clean --if-exists < <file>.dump
```

Decrypt an encrypted backup first, and delete the readable copy afterwards. If this prints an error, do not use the copy:

```bash
XM_BACKUP_PASSWORD_FILE=~/.extra-memory/backup-password bun server/encrypt.ts decrypt < <file>.dump.enc > <file>.dump
```
