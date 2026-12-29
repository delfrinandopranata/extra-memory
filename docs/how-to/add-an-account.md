# Add another Claude account

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

All accounts share one memory. The account is stored only as a label.

1. Register the hooks and the MCP server in the account's own config. In the repository:

   ```bash
   CLAUDE_CONFIG_DIR=<config-dir> bun cli/main.ts install claude-code
   ```

2. Store the account's past sessions. The ingester reads only `~/.claude/projects`, so if the account keeps its
   transcripts elsewhere, name the files:

   ```bash
   find <config-dir>/projects -name '*.jsonl' -exec bun client/ingest.ts {} +
   ```

The label comes from the active config's `.claude.json`. Sessions stored this way, or before labels existed, have none.
