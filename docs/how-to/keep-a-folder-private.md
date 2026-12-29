# Keep a folder out of memory

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Use this for work that must not be stored, such as a client's code or your finances.

1. Make the folder private:

   ```bash
   bun cli/main.ts private add ~/work/secret
   ```

   From now on nothing that an AI tool does in `~/work/secret`, or in a folder inside it, is stored. This counts for every
   machine and AI tool that is connected to this memory, whatever the name of the home folder there.

2. The command names sessions from this folder that were stored before. They stay until you
   [delete them](delete-memory.md).

See the private folders with `bun cli/main.ts private`. To store new work there again, run
`bun cli/main.ts private remove ~/work/secret`. Work from the time in between is not added.

## What this does not cover

- The folder is the one in which the AI tool works. A session that you start elsewhere is stored, also when it opens files
  of the private folder.
- A tool that does not say in which folder it works can't be recognised.
- A session in a private folder can still search the memory and gets recent work of its project.
- The AI tool's own session files stay on your disk.
- The memory itself must run 2.23.0 or later. On the host, run `extra-memory update` first.
