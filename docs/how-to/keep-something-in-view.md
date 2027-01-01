# Keep something in view

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

A new session sees the 6 newest sessions of its project, or [as many as you choose](../reference/cli.md#start). Use a pin for something older that every session must know, such
as a decision or a rule.

- To write it down now, in the folder of the project:

  ```bash
  extra-memory note --pin Never deploy on a Friday
  ```

- To pin a session that is stored already, find its id with `extra-memory search` and run:

  ```bash
  extra-memory pin 0b9c2f6e
  ```

- For something that counts only for some time, say when it ends. The pin then goes by itself, and the note stays stored:

  ```bash
  extra-memory note --pin --until 2027-01-05 No deploys, the team is away
  ```

See the pins of the project with `extra-memory pin`. When one no longer counts, take it off with
`extra-memory pin <id> --remove`.

## What a new session sees

- Of a note: its first 600 characters. Of another session: the start of its first prompt and of its last reply.
- All pins together take at most about 3,000 characters, newest pin first. The rest is named as a number, and the AI can
  read it with the `context` tool.
- A session that already runs does not see a new pin.
- Claude Desktop, Xum and Zed have no hook at the start of a session. There the AI sees pins only when it calls `context`.

The MCP tools cannot pin: only the command line can. An AI tool that you let run commands can use that too, so look at
`extra-memory pin` now and then.

The memory itself must run 2.36.0 or later. On the host, run `extra-memory update` first.
