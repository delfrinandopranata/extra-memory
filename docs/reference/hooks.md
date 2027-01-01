# Hooks reference

[![Documentation type: reference](https://img.shields.io/badge/docs-reference-0b5fa5)](https://diataxis.fr/reference/)

`client/hook.ts` handles the hooks of the AI tools. It always exits with code 0, so a memory outage never breaks a session.

| Argument | Claude Code, Codex CLI, Copilot CLI, Qwen Code, Kimi Code and Deep Agents Code | Gemini CLI | What it does | API timeout |
|---|---|---|---|---|
| `session-start` | `SessionStart` | `SessionStart` | Gives the pinned sessions of the project (at most about 3,000 characters), up to 6 recent ones with the files they changed, and its open lists: at most about 9,000 characters, or 7,000 in Codex CLI | 3 s |
| `prompt` | `UserPromptSubmit` | `BeforeAgent` | Searches for the prompt's distinctive words and gives up to 5 matching past sessions, at most 2,000 characters. [`recall --off`](cli.md#recall) stops this on a machine | 1.5 s |
| `stop` | `Stop` | `AfterAgent` | Stores what is new, in the background | None: it does not wait |

`--client codebuddy`, `--client codex`, `--client copilot`, `--client cursor`, `--client deepagents`, `--client droid`, `--client gemini`, `--client kimi`, `--client qwen` or `--client vibe` after the argument chooses the output that the tool reads: plain text for Claude
Code, CodeBuddy Code, Deep Agents Code, Factory droid and Codex CLI, JSON for Copilot CLI, Cursor, Gemini CLI, Qwen Code, Kimi Code and Mistral Vibe.

## Registration

`bun cli/main.ts install` adds the hooks. In `~/.claude/settings.json` they look like this, with the path of your copy of
the repository:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "timeout": 5,
      "command": "\"$HOME/.bun/bin/bun\" \"$HOME/extra-memory/client/hook.ts\" session-start" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "timeout": 5,
      "command": "\"$HOME/.bun/bin/bun\" \"$HOME/extra-memory/client/hook.ts\" prompt" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "timeout": 5,
      "command": "\"$HOME/.bun/bin/bun\" \"$HOME/extra-memory/client/hook.ts\" stop" }] }]
  }
}
```

`~/.codex/hooks.json` has the same form, and so have `~/.openinterpreter/hooks.json`, with `--client interpreter`, and `~/.copilot/hooks/extra-memory.json`, a file of its own. `~/.gemini/settings.json` uses the event names above, and its timeouts are in
milliseconds. `~/.qwen/settings.json` has the form of Claude Code, with timeouts in milliseconds.

`~/.kimi-code/config.toml` has one table for each hook, with its timeout in seconds:

```toml
[[hooks]]
event = "Stop"
command = "\"$HOME/.bun/bin/bun\" \"$HOME/extra-memory/client/hook.ts\" stop --client kimi"
timeout = 5
```

## Mistral Vibe

`~/.vibe/hooks.toml` has one table for each hook, with its timeout in seconds:

| Argument | `type` | `match` |
|---|---|---|
| `session-start` | `session_start` | None |
| `prompt` | `pre_agent` | `main`, so that subagents get no past work |
| `stop` | `notification` | `turn_*`, when a turn is over. Vibe saves an answer only after its `post_agent` hooks |

```toml
[[hooks]]
name = "extra-memory-stop"
type = "notification"
match = "turn_*"
command = "\"$HOME/.bun/bin/bun\" \"$HOME/extra-memory/client/hook.ts\" stop --client vibe"
timeout = 5
```

## Cursor

Cursor calls `session-start` in its `sessionStart` hook, and `stop` in both `beforeSubmitPrompt` and `afterAgentResponse`:
the first stores the prompt, the second the reply. None of its hooks can add text to a prompt, so `prompt` is not used.
The hooks are in `~/.cursor/hooks.json`.

## Aider

Aider calls `stop` in its `notifications-command`, which it runs when an answer is there, with `--client aider`. It has no other hook,
so `session-start` and `prompt` are not used. The hook reads nothing from its input, which is the terminal that you type in. The
settings are in `~/.aider.conf.yml`:

```yaml
notifications: true
notifications-command: '"/Users/me/.bun/bin/bun" "/Users/me/extra-memory/client/hook.ts" stop --client aider'
```

To get a notification too, add your own command behind it, such as `; say done`.

## Crush

Crush calls `stop` in its `TurnEnd` hook, with `--client crush`. No hook of Crush can add text to a prompt, so `session-start` and
`prompt` are not used. The hook is in `~/.config/crush/crush.json`.

## goose

goose calls `stop` in its `Stop` and `SessionEnd` hooks, with `--client goose`. No hook of goose can add text to a prompt, so
`session-start` and `prompt` are not used. The hooks are in a plugin of our own, `~/.agents/plugins/extra-memory/`.

## gptme

What a hook command of gptme says reaches nobody, so a plugin in Python calls `session-start`, `prompt` and `stop`, with `--client gptme`.
It is in `~/.config/gptme/plugins/extra_memory/`, and `~/.config/gptme/config.toml` names that folder. What is found becomes a hidden message
in the chat that gptme keeps, and is not stored again. A subagent gets nothing by itself.

## LLxprt Code

LLxprt Code calls `session-start` in its `SessionStart` hook, `prompt` in `BeforeAgent`, and `stop` in both `AfterAgent` and
`SessionEnd`, with `--client llxprt`. `AfterAgent` keeps the prompt and the reply in `~/.extra-memory/llxprt/`, and `SessionEnd` sends
those that LLxprt did not write to a session file. LLxprt runs hooks only when they are switched on, which `install` does. The settings are in
`~/.config/llxprt-code/settings.json`, on macOS in `~/Library/Preferences/llxprt-code/settings.json`, and its timeouts are in milliseconds:

```json
{
  "hooksConfig": { "enabled": true },
  "hooks": {
    "SessionEnd": [
      { "hooks": [{ "type": "command", "timeout": 5000, "command": "\"/Users/me/.bun/bin/bun\" \"/Users/me/extra-memory/client/hook.ts\" stop --client llxprt" }] }
    ]
  }
}
```

## Mastra Code

What a hook of Mastra Code says does not reach its model, so a plugin calls `session-start`, `prompt` and `stop`, with
`--client mastracode`. It is in `~/.mastracode/plugins/extra-memory/`, and in the list `~/.mastracode/plugins/plugins.json`. What is found goes
to the model with your prompt, and does not become part of the chat that Mastra Code keeps.

## Hermes Agent

Hermes Agent calls `prompt` in its `pre_llm_call` hook and `stop` in its `on_session_end` hook, which comes after every answer, with
`--client hermes`. What a hook at the start of a session says does not reach its model, so `prompt` also gives the project's
recent work at the first prompt. The hooks are in `~/.hermes/config.yaml`, with full paths, because Hermes runs them without a shell:

```yaml
hooks:
  on_session_end:
    - command: '"/Users/me/.bun/bin/bun" "/Users/me/extra-memory/client/hook.ts" stop --client hermes'
      timeout: 5
```

Hermes asks once for each hook whether it may run, and asks again when its command changes, such as after you move the repository.

## OpenHands CLI

The OpenHands CLI calls `prompt` in its `UserPromptSubmit` hook and `stop` in its `Stop` hook, with `--client openhands`. What a
`SessionStart` hook says does not reach its model, so `prompt` also gives the project's recent work at the first prompt of a
conversation. The hooks are in `~/.openhands/hooks.json`. OpenHands reads its events there with or without `"hooks"` around them,
and `install` keeps the form that the file has.

## opencode and Kilo Code

opencode has no hooks like these. `install` writes `~/.config/opencode/plugins/extra-memory.js`, which loads the plugin
`client/opencode.ts` from your copy of the repository. The plugin calls `client/hook.ts` with `--client opencode`: at the
first prompt of a session for `session-start`, at every prompt for `prompt`, and when opencode has finished its answer
for `stop`. It waits at most 5 seconds for an answer.

Kilo Code is built on opencode and uses the same plugin: `install` writes `~/.config/kilo/plugins/extra-memory.js`, and the
plugin calls `client/hook.ts` with `--client kilo`.

## Cline

`install` writes `~/.cline/plugins/extra-memory.js`, which loads the plugin `client/cline-plugin.ts` from your copy of the
repository. It calls `client/hook.ts` with `--client cline`: at the first prompt of a session for `session-start`, at every
prompt for `prompt`, and at the end of an answer for `stop`. It waits at most 5 seconds for an answer. Cline has hooks too,
but they do not run for the first prompt of a session.

It adds nothing to a chat that Cline answers in a messenger, to a scheduled run or to a subagent.

## OpenClaw

`install` writes a plugin to `~/.extra-memory/openclaw-plugin`, which loads `client/openclaw-plugin.ts` from your copy of the
repository. OpenClaw runs it only after you approve it, because it reads your conversations. The plugin calls `client/hook.ts`
with `--client openclaw`: at the first prompt of a session for `session-start`, at every prompt for `prompt`, and at the end of
an answer for `stop`. It waits at most 5 seconds for an answer.

It adds past work only to prompts from OpenClaw's terminal and Control UI. A prompt from a chat channel, a group, a schedule or
a subagent gets none, because the answer could reach someone else.

## Pi

Pi has extensions instead of hooks. `install` writes `~/.pi/agent/extensions/extra-memory.js`, which loads
`client/pi-extension.ts` from your copy of the repository. It calls `client/hook.ts` with `--client pi`: before the first
prompt for `session-start`, before every prompt for `prompt`, and when Pi has finished for `stop`. It waits at most 5 seconds
for an answer. What it adds stays in the session file, but not on your screen.

## Oh My Pi

Oh My Pi loads the same extension from `~/.omp/agent/extensions/extra-memory.js`, with `--client omp`. It calls `stop` when an answer is
finished and again when Oh My Pi closes. A subagent gets no past work, but what it does is stored with the session that started it.

## Grok Build

Grok Build calls `session-start` in its `SessionStart` hook, `prompt` in `UserPromptSubmit`, and `stop` in `Stop`, `StopCancelled`,
`StopFailure` and `SubagentStop`, with `--client grok-build`. Nothing that the first two say would reach the model, so they write it to
`~/.extra-memory/grok/`. The argument `tool`, in the `PreToolUse` hook, gives it to the model with the next tool call, once.
What a prompt brought up is removed at the end of its turn when no tool call came, and the rest after a day.

## Nanocoder

Nanocoder calls `session-start` in its `session-start` hook, `prompt` in `user-prompt-submit`, and `stop` in `pre-compact` and
`session-end`, with `--client nanocoder`. It tells a hook everything in its environment, so nothing is read from stdin, and the
answer is plain text. Between those, the MCP server looks once a minute for sessions that were saved.

## Letta Code

Letta Code has mods. `install` writes `~/.letta/mods/extra-memory.js`, which loads `client/letta-mod.ts` from your copy of the
repository. It calls `client/hook.ts` with `--client letta`: at the first turn of a conversation for `session-start`, at every turn for
`prompt`, and at the end of a turn for `stop`. What it adds stays in the conversation, as a reminder from the system. The mod also starts
the MCP server for each use of a search tool.

## Which words a prompt searches for

- Words of 4 characters or more that are not common words or plain numbers.
- Words that look like identifiers (with a digit, dash, dot or underscore) come first, then longer words. At most 8.
- A prompt with fewer than 2 such words searches for nothing.
- A past session is shown only if it matches at least 2 of the words. The current session is left out.
