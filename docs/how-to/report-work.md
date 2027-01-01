# Report your work and hours

[![Documentation type: how-to guide](https://img.shields.io/badge/docs-how--to_guide-0b5fa5)](https://diataxis.fr/how-to-guides/)

The memory knows when you worked with an AI tool, on which project and on what. This guide makes a time sheet and a report for a client from it.

1. Give every session of the client's projects a tag, here `acme`:

   ```bash
   extra-memory tag acme --project shop --during 2026-12
   extra-memory tag acme --project shop-app --during 2026-12
   ```

   With `--new` in place of the dates, the sessions to come get the tag by themselves.

   To see which sessions have no tag yet:

   ```bash
   extra-memory sessions --untagged --project '*' --during 2026-12
   ```

   Your AI tool can do it too: "Give every session about the invoices of last week the tag acme."

   With only one project you need no tag: use `--project shop` in place of `--tag acme` below. Then the report has the to-do items too.
   A single session gets a tag with `extra-memory tag <id> acme`, and loses it with `--remove`.

2. Look at the hours:

   ```bash
   extra-memory hours --tag acme --during 2026-12 --per week
   ```

   With `--rate 90` it also shows what they cost at 90 an hour. That works for the table of the next step too.

3. Save the table for a spreadsheet, with one line for each day and project:

   ```bash
   extra-memory hours --tag acme --during 2026-12 --csv > december.csv
   ```

   `extra-memory sessions --tag acme --project '*' --during 2026-12 --csv > sessions.csv` saves one line for each session, with its title.

4. Write the report, and open it in a browser to print it or to save it as PDF:

   ```bash
   extra-memory report --tag acme --during 2026-12 --html > december.html
   ```

   Add `--rate 90` to have the costs in it, and `--prices prices.json` to have those of the AI models. [`tokens`](../reference/cli.md#tokens) shows
   what that file looks like, and how to save it, so that `--prices saved` is enough.

   "Report" in [`extra-memory browse`](../reference/cli.md#browse) makes the same report without any flags, and saves it.

5. Read it before you send it. The first prompts of your sessions are in it, in your own words. Give a session a better title with
   `extra-memory name <id> <words>`, and write the report again.

## What the hours are

- They add up the time between stored prompts, replies and tool calls. A pause of more than 15 minutes, or than `--pause`, is not counted, and work without an
  AI tool is not in them. Check them before you bill them. [`hours`](../reference/cli.md#hours) has the details.
- `--round 15` on `hours` and `report` rounds each day up to whole quarters of an hour, if you bill like that.
- A date such as `2026-12-01` begins at midnight UTC.
- With several clients, save the rate of each once: `extra-memory tag acme --rate 90`. Then `extra-memory hours --by tag --during last-month --rate saved`
  shows the hours and the amount of every client.

## In an AI tool

Ask for it in your own words, such as "How many hours did I work for acme in December, per week, at 90 an hour?". The AI takes them from the
[`hours`](../reference/mcp-tools.md) tool of extra-memory.

The [prompts](../reference/mcp-tools.md#prompts) `standup` and `report` hand the same record to your AI tool, which writes it in its own words.
