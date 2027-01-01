"""Plugin of gptme, whose own hook commands cannot add text. gptme loads it into itself, so it uses nothing but Python and gptme, and leaves
all work to hook.ts. `cli/main.ts install` writes a file in gptme's plugin folder that runs this one with the names BUN and HOOK set.
Never blocks or fails a chat: every error is dropped."""

import json
import subprocess

from gptme.hooks import HookType, register_hook
from gptme.message import Message

TIMEOUT = 5
started = set()


def run(mode, manager):
    log = manager.log.messages
    data = {
        "session_id": manager.logdir.name,
        "cwd": str(manager.workspace or "") or None,
        "transcript_path": str(manager.logdir / "conversation.jsonl"),
        "prompt": log[-1].content if mode == "prompt" else None,
    }
    try:
        done = subprocess.run([BUN, HOOK, mode, "--client", "gptme"], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT)  # noqa: F821
        return done.stdout.strip() if done.returncode == 0 else ""
    except Exception:
        return ""


def typed(message):
    return message.role == "user" and not (message.metadata or {}).get("harness_nudge") and not message.content.lstrip().startswith("<system>")


def recall(manager):
    try:
        log = manager.log.messages
        if not log or not typed(log[-1]):
            return
        modes = ["prompt"] if manager.logdir in started else ["session-start", "prompt"]
        started.add(manager.logdir)
        text = "\n\n".join(filter(None, (run(mode, manager) for mode in modes)))
    except Exception:
        return
    if text:
        yield Message("system", text, hide=True)


def store(manager, **_):
    try:
        run("stop", manager)
    except Exception:
        pass
    yield from ()


def register():
    register_hook("extra-memory.recall", HookType.TURN_PRE, recall)
    register_hook("extra-memory.store", HookType.TURN_POST, store)
    register_hook("extra-memory.end", HookType.SESSION_END, store)
