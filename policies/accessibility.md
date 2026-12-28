# Accessibility policy

[![Accessibility: the A11Y Project](https://img.shields.io/badge/accessibility-A11Y_Project-0b5fa5)](https://www.a11yproject.com/checklist/)
[![Policies: adapted from Basecamp](https://img.shields.io/badge/policies-Basecamp-0b5fa5)](https://github.com/basecamp/policies)

The command line and the documentation should work for everyone, including people who use a screen reader, a braille
display or large text. The rules come from [the A11Y Project checklist](https://www.a11yproject.com/checklist/), as far
as they fit a project without a graphical interface.

## Command line

- Output is plain text. Meaning never depends on color, symbols or position alone.
- Nothing blinks, spins or rewrites a line that was already printed.
- Errors say in words what went wrong and what to do next.

## Documentation

- Plain language, without idioms.
- One title per page, and no skipped heading levels.
- Link text says where the link leads.
- Every image has a text alternative. Every diagram is also described in words.
- Lists and tables use Markdown lists and tables, and every table has a header row.

`bun run check:docs` checks titles, heading levels, link texts, link targets and image texts.

## Report a barrier

Open an issue that says what you tried to do and what got in the way.
