# Run the memory with Docker

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

The [normal setup](../tutorials/first-machine.md) needs no Docker. Use this one if you want a full Postgres server, for
example for a very large memory or to run your own queries on it. It needs Docker Compose.

## Set it up

1. In the repository, create the secrets. Only you can read the file, and git ignores it:

   ```bash
   (
     umask 077
     {
       echo "PG_PASSWORD=$(openssl rand -hex 32)"
       echo "XM_TOKEN=$(openssl rand -hex 32)"
     } > .secrets.env
   )
   ```

2. Start Postgres and the memory API:

   ```bash
   docker compose --env-file .secrets.env up -d --build --wait
   ```

3. Give this machine access:

   ```bash
   (
     umask 077
     mkdir -p ~/.extra-memory
     . ./.secrets.env
     printf '{ "url": "http://127.0.0.1:37791", "token": "%s" }\n' "$XM_TOKEN" > ~/.extra-memory/client.json
   )
   bun cli/main.ts doctor
   ```

4. Connect your AI tools: `bun cli/main.ts install`.

Backups do not start on their own here: [schedule them](back-up-and-restore.md#with-docker).

## Move from Docker to the built-in database

1. Save the memory to a file: `bun cli/main.ts export ~/memory.jsonl.gz`.
2. Stop the containers: `docker compose --env-file .secrets.env down`. The Docker volume keeps the old data.
3. Move the old access file away: `mv ~/.extra-memory/client.json ~/.extra-memory/client.json.docker`.
4. Set up the new memory: `bun cli/main.ts setup`.
5. Read the file in: `bun cli/main.ts import ~/memory.jsonl.gz`.
6. Connected boxes need the new token: run `./box-connect.sh <ssh-host>` for each.

To move the other way, export, run `bun cli/main.ts setup --remove`, follow the steps at the top, and import.
