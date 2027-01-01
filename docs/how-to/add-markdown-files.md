# Add your Markdown files

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

Decisions, runbooks and notes that you keep as Markdown files can be found by every AI tool once they are in the memory.

1. See what would be added:

   ```bash
   extra-memory import --dry-run docs/decisions
   ```

2. Add the files:

   ```bash
   extra-memory import docs/decisions
   ```

   They go to the project of the folder. For another one, add `--project <name>`.

3. Find them:

   ```bash
   extra-memory search "why postgres" --client note
   ```

When the files change, run the same import again. Each note then gets the current text of its file.

## What is added

- Each `.md` or `.markdown` file becomes one note, which starts with the name of the file and has the time of its last change.
- Hidden folders, `node_modules`, links and empty files are passed over. A file of more than about 20,000 characters
  becomes several notes, cut before a heading where that is possible. One of more than 1,000,000 is passed over.
- Known [secrets](../explanation/security-model.md) are removed from the text. A [private folder](keep-a-folder-private.md) is not added.
- New sessions do not see these notes at their start, because they would leave no place for the recent work. The AI finds them
  with a search. To show one at the start, [pin it](keep-something-in-view.md).
  This needs 2.112.0 or later on the host, so run `extra-memory update` there first.

## When a file moves or goes

- The name counts from the folder of the git repository, or else from your home folder. A file with another name becomes a new
  note, and the old note stays until you [delete it](delete-memory.md).
- A note that you deleted from the memory stays deleted, also when you import its file again.
