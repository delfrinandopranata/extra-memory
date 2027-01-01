# Connect an AI tool

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Do this on every machine where you use the tool. The machine must already reach the memory: `bun cli/main.ts doctor`
says so.

## Connect a supported tool

In the repository, see what would change, then do it:

```bash
bun cli/main.ts install --dry-run
bun cli/main.ts install
```

This connects every [supported tool](../reference/supported-tools.md) on the machine. To connect only some, name them:
`bun cli/main.ts install codex gemini`.

Then restart the tool. Some of them need one more step:

- **Open Interpreter:** start `interpreter`, type `/hooks` and trust the three extra-memory hooks, as in Codex.
- **Codex CLI:** start `codex`, type `/hooks` and trust the three extra-memory hooks. Until you do, Codex
  recalls nothing, and its sessions are stored only when another tool, such as Claude Code, finishes a turn.
- **Claude Desktop:** quit it completely, then start it again. Closing the window is not enough.
- **VS Code:** when it asks whether to trust the MCP server extra-memory, allow it.

## Connect another tool

Any tool that can run a local (stdio) MCP server works. Most read a JSON file with this form. Use the full path of Bun
(`which bun`) and of your copy of the repository:

```json
{
  "mcpServers": {
    "extra-memory": {
      "command": "/Users/me/.bun/bin/bun",
      "args": ["/Users/me/extra-memory/mcp/server.ts"]
    }
  }
}
```

opencode uses another form:

```json
{
  "mcp": {
    "extra-memory": {
      "type": "local",
      "command": ["/Users/me/.bun/bin/bun", "/Users/me/extra-memory/mcp/server.ts"],
      "enabled": true
    }
  }
}
```

## Check it

Ask the tool: "Search extra-memory for what I did last." It should call the `search`, `sessions` or `context` tool.

## Store work from a tool without hooks

The MCP server asks such a tool to store each finished task with [`remember`](../reference/mcp-tools.md). Not every AI
follows that. If yours does not, add this line to its rules or instructions file:

```text
When a task is finished, call the extra-memory tool remember with what was asked, what was done and what was learned.
```

## Disconnect a tool

See what would change, then do it:

```bash
bun cli/main.ts uninstall codex --dry-run
bun cli/main.ts uninstall codex
```

Then restart the tool. Its new sessions are no longer stored, and it no longer recalls or searches anything. What is already
stored stays: [delete memory](delete-memory.md) says how to remove it. To connect it again, run `bun cli/main.ts install codex`.
