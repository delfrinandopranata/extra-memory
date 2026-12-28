# Try the demo

[![Documentation type: tutorial](https://img.shields.io/badge/docs-tutorial-0b5fa5)](https://diataxis.fr/tutorials/)

In this tutorial you see extra-memory save, find and remove a session, before you set anything up. It uses made-up text
in a temporary database. It does not read your sessions, connect your AI tools or start a service.

You need [Bun](https://bun.sh) 1.4 or later.

## 1. Get the code

```bash
git clone https://github.com/delfrinandopranata/extra-memory ~/extra-memory
cd ~/extra-memory
bun install --production --frozen-lockfile
```

The last line downloads the database into this folder. From here on, no network is needed.

## 2. Run the demo

```bash
bun cli/main.ts demo
```

After a few seconds it prints something like this:

```text
Demo with made-up text. Your own memory and AI tools are not used.

1. Save: stored a made-up session with 3 events
2. Restart: closed the database and opened it again
3. Find: searched for "marzipan" and found: Why does the marzipan cake page load slowly?
4. Remove: deleted the session, and "marzipan" is not found any more
5. Stay removed: restarted and saved the same session again: it stays deleted
6. Clean up: removed the temporary folder /tmp/extra-memory-demo-Ab12Cd

Nothing is left to clean up. To start a real memory, run: extra-memory setup
```

## 3. Clean up

The demo removes its own folder, also when it fails or you stop it with Control+C. Only a crash or a forced stop can
leave it behind. This lists what is left, and normally prints nothing:

```bash
find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'extra-memory-demo-*'
```

If it names a folder and no demo is running, delete it. It holds only the made-up text:

```bash
rm -r "${TMPDIR:-/tmp}"/extra-memory-demo-*
```

If you do not want to go on, delete the `~/extra-memory` folder that you cloned in step 1 too.

## Next step

[Set up your first machine](first-machine.md) to remember your real sessions.
