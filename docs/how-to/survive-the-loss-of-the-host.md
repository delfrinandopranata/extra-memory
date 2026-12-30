# Survive the loss of the host

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

The host holds the memory and its backups. If it is stolen or its disk dies, both are gone. Let another machine that uses
the memory, such as a [box](connect-a-box.md), keep a copy too.

## Before: keep copies

On the other machine:

```bash
bun cli/main.ts copies on
```

This saves a copy of the whole memory in `~/.extra-memory/copies/`, and a new one on each day on which you use an AI tool
there. **Anyone who can read these files can read your whole memory.** To encrypt them, first make a password file as in
[Encrypt backups](back-up-and-restore.md#encrypt-backups), and add `--password-file <file>`.

`bun cli/main.ts doctor` reports when the newest copy is 7 days old or more.

## After: make this machine the host

1. Look at the copies, and choose the newest one that is not much smaller than the others:

   ```bash
   ls -l ~/.extra-memory/copies/
   ```

2. Forget the old host, and start a memory here. This stops when the old memory still answers:

   ```bash
   mv ~/.extra-memory/client.json ~/.extra-memory/client-old.json
   bun cli/main.ts setup
   ```

3. Add what the copy holds. For an encrypted one, add `--password-file <file>`:

   ```bash
   bun cli/main.ts import ~/.extra-memory/copies/<file>
   ```

4. Store again what this machine did since the copy, with a number of days that reaches back before it:

   ```bash
   bun client/ingest.ts --since-days 7
   ```

5. Connect your other machines to the new host, as in [Connect a Linux box](connect-a-box.md). Run step 4 on them too.

Work that only the old host did after the copy is lost, and so are changes to lists since then.
