# Security policy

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

1. Put a new `XM_TOKEN` in the host's `.secrets.env`.
2. Restart the API: `docker compose --env-file .secrets.env up -d api`.
3. Put the token in the host's `~/.extra-memory/client.json`, and run `./box-connect.sh <ssh-host>` for every box.
