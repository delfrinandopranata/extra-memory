# Privacy policy

[![Policies: adapted from Basecamp](https://img.shields.io/badge/policies-Basecamp-0b5fa5)](https://github.com/basecamp/policies)

extra-memory is software that you run on your own machines. Your memory stays there. The project has no servers, no
accounts and no analytics, and nobody but you gets your data from it.

## What is stored and why

- **Your prompts, the AI's replies and tool calls.** They are the memory. Tool results and thinking are not stored.
- **Time, project, folder, machine name and AI tool.** They make work findable and show where it happened.
- **The email address of the Claude account.** It labels who did what when several accounts share a memory.
- **To-do lists** and notes that the AI saves for you.

Work in a folder that you make [private](../docs/how-to/keep-a-folder-private.md) is not stored.

## Where it goes

- To the database on your host, and to its backups there.
- To the AI tool you use, when a session recalls or searches memory. That text becomes part of the session and goes to the
  company that runs the model, under your agreement with it. This also holds for text that came from another AI tool: what
  you wrote in Claude Code can reach OpenAI if you connect Codex CLI. Connect only the tools you want to share it with.
- Nowhere else.

## Who can see it

Everyone who has the API token, or access to the host's database or backups. See the
[security model](../docs/explanation/security-model.md).

## How long it is kept

Until you delete it. Nothing expires on its own. The newest 7 backups are kept, unless you choose another number.

## How to delete it

[Delete stored memory](../docs/how-to/delete-memory.md) explains how to remove one session everywhere.

## Changes and questions

Changes to this policy are in the git history of this file. For a question, open an issue in the repository.
