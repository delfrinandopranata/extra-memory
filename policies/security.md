# Security policy

[![Policies: adapted from Basecamp](https://img.shields.io/badge/policies-Basecamp-0b5fa5)](https://github.com/basecamp/policies)

## Report a problem

Contact the repository owner, [delfrinandopranata](https://github.com/delfrinandopranata), privately. Do not open an
issue or a pull request about it before it is fixed.

Say what you found, how to repeat it, and what someone could do with it. Leave out real memory content, tokens and
passwords.

## What counts

- Reading or changing memory without the token.
- Reaching the API or the database from another machine without the SSH tunnel.
- Secrets that end up in logs, process lists or git.

The [security model](../docs/explanation/security-model.md) lists what is known and accepted.

## Which versions get fixes

Only the latest version on the `main` branch.

## If a token leaks

1. Make a new token: `openssl rand -hex 32`.
2. Put it in `token` in the host's `~/.extra-memory/client.json`. With Docker, also put it in `XM_TOKEN` in `.secrets.env`.
3. Restart the memory: `bun cli/main.ts setup`, or `docker compose --env-file .secrets.env up -d api`.
4. Run `./box-connect.sh <ssh-host>` for every box.
