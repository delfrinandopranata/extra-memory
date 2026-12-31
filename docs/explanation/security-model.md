# Security model

[![Documentation type: explanation](https://img.shields.io/badge/docs-explanation-0b5fa5)](https://diataxis.fr/explanation/)

## What is protected

The memory holds prompts, replies and tool inputs as they were typed, including the content of files that the AI wrote.
A password in plain words, such as "the password is ...", is not recognized and can be in it. Treat the database and its backups as sensitive.

## How it is protected

- **Nothing listens on the network.** Every port is open on `127.0.0.1` only. A box reaches the API through its SSH tunnel.
- **One token guards the API.** Only `/health` works without it. The comparison takes the same time for every wrong
  token, so timing reveals nothing.
- **Secrets stay on your machines.** The token is in files that only you can read. A box gets only the API token, sent over SSH standard input
  so that it never shows in a process list.
- **Known secrets are not stored.** Private keys, passwords in URLs, and tokens with a known form (AWS, GitHub, GitLab,
  Anthropic, OpenAI, Slack, Discord, Stripe, Google, npm, PyPI, Hugging Face, Groq, xAI, Docker, DigitalOcean, SendGrid,
  Notion, Linear, Shopify, Supabase, Tailscale, Telegram, Cloudflare, Vercel, Databricks, Atlassian, Doppler, HashiCorp
  Vault, Grafana, Postman, PlanetScale, Figma, Replicate, Perplexity, RubyGems, age, JWT) become
  `[secret removed: <kind>]`. So do values set to names such as `DB_PASSWORD` or `API_TOKEN`, and those of the headers `Authorization` and `X-Api-Key`. This happens when
  text arrives. After an update that knows more kinds, run [`redact`](../reference/cli.md#redact) once for older text.
- **The pages of `browse` are for one browser.** They listen on `127.0.0.1` only while the command runs. The address works
  once, then a cookie counts. The pages only read, hold no scripts, and show stored text as text. The API token never
  reaches the browser. Browsers send a cookie to every port of `127.0.0.1`, so another server that you open there could read
  this one while `browse` runs.
- **Stored text cannot control your terminal.** The commands show control characters as symbols and leave out colors, so
  text that an AI tool once read cannot change the title, clear the screen or hide other text.
- **Backups are private.** They have mode `600` in a folder with mode `700`. They are not encrypted unless you
  [choose a password](../how-to/back-up-and-restore.md#encrypt-backups), and neither are files from `extra-memory export`.
  Encryption uses AES-256-GCM, with a key made from the password by scrypt. The password file stays on the same machine, so
  this protects copies of the backups, not the machine itself.

## What is not protected

- **Whoever has the token has everything.** There is no access control per account, machine or project. This is by
  design: the memory has one owner. If someone may know the token, [replace it](../how-to/replace-the-token.md).
- **Every connected AI tool can read everything.** What it reads goes to the company that runs its model.
- **Every user of a connected machine can reach the port**, although not without the token.
- **Memory is not checked.** Text from a past session enters new sessions as context. If a past session contained
  misleading instructions, for example from a web page, recall can show them again.

To report a problem, see the [security policy](../../policies/security.md).
