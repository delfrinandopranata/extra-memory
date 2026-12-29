# Add your ChatGPT and Claude chats

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Use this to find what you asked in ChatGPT, or in Claude on the web, on a phone or in its desktop app, next to the work of
your coding tools.

1. Ask for a data export in the settings of ChatGPT or Claude. You get a link to a zip file by email.
2. Check the file. This changes nothing:

   ```bash
   extra-memory import --dry-run ~/Downloads/export.zip
   ```

3. Import it:

   ```bash
   extra-memory import ~/Downloads/export.zip
   ```

If your browser unpacked the file, name the folder instead. The chats go into the project `chatgpt` or `claude-ai`. To
choose another one, add `--project <name>`.

Find them with `extra-memory search <words> --project chatgpt`, or in every project with `--project '*'`.

## Later exports

Import a newer export in the same way. Only messages that are not stored yet are added. A chat that you deleted from
memory stays deleted. To move the chats to another project, use `extra-memory projects rename`.

## What is stored

- Your prompts, the replies and the calls of tools, such as a web search.
- Of a ChatGPT chat with an edited prompt, only the version that the chat shows.
- Not stored: pictures, attached files, thinking, chat titles and the results of tools.
- Known [secrets](../explanation/security-model.md) are removed, as everywhere.

The file is read on your machine and sent only to your own memory. Neither service publishes how its export is built. The reader
follows descriptions by others and was tested with made-up chats in December 2026, so please open an issue if yours does not work.
