# Say which folders hold your projects

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

A new session gets the recent work of its project. The project is the first folder under your home folder. If you keep
projects deeper, for example in `~/Code/personal`, all of them count as one project named `Code`.

1. See what your projects are called now:

   ```bash
   bun cli/main.ts projects
   ```

2. Name the folder that holds the projects:

   ```bash
   bun cli/main.ts projects add ~/Code/personal
   ```

   From now on `~/Code/personal/shop` is the project `shop`, on every machine. Stored sessions move along. With several
   such folders, repeat this for each.

To undo it, run `bun cli/main.ts projects remove ~/Code/personal`.

## After you rename a folder

New work in `~/shop`, which was `~/old-shop` before, gets the project `shop`. Bring the earlier work along:

```bash
bun cli/main.ts projects rename old-shop shop
```

If `shop` has work already, it asks first, because the two cannot be taken apart again.
