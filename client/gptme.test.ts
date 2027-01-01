import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gptmeEvents, gptmeFiles, gptmeParts, isGptmeFile, isGptmeSubagent } from "./gptme";

let dir = "";
const before = process.env.GPTME_LOGS_HOME;
const stamp = (second: number) => `2026-12-01T10:00:${String(second).padStart(2, "0")}.123456`;
const line = (role: string, second: number, content: string, metadata?: object) => JSON.stringify({ role, content, timestamp: stamp(second), ...(metadata ? { metadata } : {}) });
const chat = async (name: string, lines: string[], config = '[chat]\nworkspace = "/w/shop"\n', meta?: object) => {
	await Bun.write(join(dir, name, "config.toml"), config);
	if (meta) await Bun.write(join(dir, name, "subagent-meta.json"), JSON.stringify(meta));
	const file = join(dir, name, "conversation.jsonl");
	await Bun.write(file, `${lines.join("\n")}\n`);
	return file;
};
const said = (file: string) => gptmeEvents(file).map((e) => [e.session_id, e.kind, e.tool, e.text]);

const clean = () => (dir ? rm(dir, { recursive: true, force: true }) : undefined);
beforeEach(async () => { await clean(); process.env.GPTME_LOGS_HOME = dir = await mkdtemp(join(tmpdir(), "xm-gptme-")); });
afterAll(async () => {
	if (before === undefined) delete process.env.GPTME_LOGS_HOME; else process.env.GPTME_LOGS_HOME = before;
	await clean();
});

test("prompts, replies and tool calls of a chat, without what gptme adds", async () => {
	const file = await chat("2026-12-01-red-fox", [line("system", 0, "You are gptme"), line("user", 1, "fix the parser"), line("system", 2, "# extra-memory: recent work"),
		line("assistant", 3, 'I look.\n@shell(call_1): {"command": "ls {a}"}\n@extra-memory.search(call_2): {"query": "parser"}'), line("system", 4, "Ran command"),
		line("assistant", 5, "Done."), line("user", 6, "<system>No tool call detected</system>", { harness_nudge: true }), '{"role": "assist']);
	expect(said(file).map((e) => e.slice(1))).toEqual([["prompt", null, "fix the parser"], ["reply", null, "I look."], ["tool", "shell", '{"command": "ls {a}"}'], ["tool", "extra-memory.search", '{"query": "parser"}'], ["reply", null, "Done."]]);
	expect(gptmeEvents(file)[0]).toMatchObject({ session_id: "2026-12-01-red-fox", project: "shop", cwd: "/w/shop", client: "gptme", ts: new Date(stamp(1)).toISOString() });
	expect(isGptmeFile(file)).toBe(true);
	expect(gptmeFiles(0)).toEqual([file]);
	await utimes(file, 1, 1);
	expect(gptmeFiles(5000)).toEqual([]);
	await mkdir(join(dir, ".conversation-locks"));
	expect(gptmeFiles(0)).toEqual([file]);
});
test("the tokens of an answer count once, also where nothing of it is stored", async () => {
	const usage = { input_tokens: 40, output_tokens: 7, cache_read_tokens: 60, cache_creation_tokens: 5, reasoning_tokens: 2 };
	const lines = [line("user", 1, "fix it"), line("assistant", 2, "", { model: "x/m", usage }), line("assistant", 3, 'Done.\n@shell(call_1): {"command": "ls"}', { model: "x/m", served_model: "m", usage }), line("assistant", 4, "No count.", { model: "x/m" })];
	const counts = async (name: string) => gptmeEvents(await chat(name, lines)).map((e) => e.tokens), found = await counts("a");
	expect(found.map((t) => t?.length)).toEqual([1, undefined, 1, undefined]);
	expect(found[2]).toEqual([{ uuid: expect.stringMatching(/^gptme:[0-9a-f]{24}$/), ts: new Date(stamp(3)).toISOString(), model: "m", input: 40, output: 7, cache_read: 60, cache_write: 5 }]);
	expect(found[0]![0]!.model).toBe("x/m");
	expect(await counts("b")).toEqual(found);
});
test("a copied chat keeps the ids of the messages that it was copied with", async () => {
	const first = [line("user", 1, "one"), line("assistant", 2, "two")];
	const a = gptmeEvents(await chat("a", first)), b = gptmeEvents(await chat("b", [...first, line("user", 3, "three")]));
	expect(b.map((e) => e.uuid).slice(0, 2)).toEqual(a.map((e) => e.uuid));
	expect(new Set(b.map((e) => e.uuid)).size).toBe(3);
});
test("the work of a subagent belongs to its chat, without the messages that it got from there", async () => {
	await chat("main", [line("user", 1, "ask the helper")]);
	const file = await chat("subagent-helper-2k84", [line("user", 1, "ask the helper"), line("assistant", 2, "I ask."), line("user", 10, "count the lines"), line("assistant", 11, "```shell\nwc -l a\n```"), line("assistant", 12, '@complete(call_3): {"result": "12 lines"}')],
		'[chat]\nworkspace = "/tmp/elsewhere"\n', { parent_logdir: join(dir, "main"), started_at: Date.parse(stamp(10)) / 1000 });
	expect(said(file)).toEqual([["main", "tool", "shell", '{"command":"wc -l a"}'], ["main", "tool", "subagent", "12 lines"]]);
	expect(gptmeEvents(file)[0]!.project).toBe("shop");
	expect([isGptmeSubagent(file), isGptmeSubagent(join(dir, "main", "conversation.jsonl"))]).toEqual([true, false]);
});
test("tool calls as blocks and as tags", () => {
	expect(gptmeParts("<think>\nhm\n</think>\nI write.\n```save docs/a.md\n# A\n```js\nx\n```\nend\n```\nAnd:\n```python\nprint(1)\n```\nSo:\n```js\nlet a\n```")).toEqual([{ text: "I write." },
		{ tool: "save", input: JSON.stringify({ path: "docs/a.md", content: "# A\n```js\nx\n```\nend" }) }, { text: "And:" }, { tool: "python", input: '{"code":"print(1)"}' }, { text: "So:\n```js\nlet a\n```" }]);
	expect(gptmeParts('Look.\n<tool-use>\n<patch args="a.py">\n<<<<<<< ORIGINAL\na\n=======\nb\n>>>>>>> UPDATED\n</patch>\n</tool-use>')).toEqual([{ text: "Look." }, { tool: "patch", input: JSON.stringify({ path: "a.py", patch: "<<<<<<< ORIGINAL\na\n=======\nb\n>>>>>>> UPDATED" }) }]);
	expect(gptmeParts("```shell\nls")).toEqual([{ tool: "shell", input: '{"command":"ls"}' }]);
	expect(gptmeParts("```read\na.py\n```")).toEqual([{ tool: "read", input: '{"path":"a.py"}' }]);
	expect(gptmeParts('@shell(call_1): {"command": "l')).toEqual([{ text: '@shell(call_1): {"command": "l' }]);
	expect(gptmeParts("All is done.\n```complete\n```")).toEqual([{ text: "All is done." }]);
});
/** Runs the plugin in Python with a stand-in for gptme, and a hook that says how it was called. */
async function plugin(log: object[], mode: "recall" | "store", times = 1) {
	await Bun.write(join(dir, "gptme", "__init__.py"), "");
	await Bun.write(join(dir, "gptme", "hooks.py"), "class HookType:\n    TURN_PRE, TURN_POST, SESSION_END = 'pre', 'post', 'end'\nall = {}\ndef register_hook(name, kind, run):\n    all[kind] = run\n");
	await Bun.write(join(dir, "gptme", "message.py"), "class Message:\n    def __init__(self, role, content, hide=False, metadata=None):\n        self.role, self.content, self.hide, self.metadata = role, content, hide, metadata\n");
	const hook = join(dir, "hook.ts");
	await Bun.write(hook, 'const input = await Bun.stdin.json(); require("fs").appendFileSync(new URL("calls", import.meta.url), JSON.stringify([...process.argv.slice(2), input]) + "\\n"); if (process.argv[2] !== "stop") console.log(process.argv[2], "é");');
	await Bun.write(join(dir, "run.py"), `import json, runpy, sys
from pathlib import Path
from types import SimpleNamespace as N
import gptme.hooks as hooks
from gptme.message import Message
runpy.run_path(${JSON.stringify(join(import.meta.dir, "gptme-plugin.py"))}, {"BUN": ${JSON.stringify(process.execPath)}, "HOOK": ${JSON.stringify(hook)}})["register"]()
chat = N(logdir=Path("/logs/c1"), workspace=Path("/w/shop"), log=N(messages=[Message(**m) for m in json.loads(sys.argv[1])]))
for _ in range(${times}):
    print(json.dumps([[m.role, m.content, m.hide] for m in hooks.all[${mode === "recall" ? '"pre"' : '"end"'}](manager=chat${mode === "store" ? ", logdir=None" : ""})]))
`);
	const proc = Bun.spawn(["python3", join(dir, "run.py"), JSON.stringify(log)], { stdout: "pipe", stderr: "pipe", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
	const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	expect({ code: await proc.exited, err }).toEqual({ code: 0, err: "" });
	const calls = await Bun.file(join(dir, "calls")).text().catch(() => "");
	return { out: out.trim().split("\n").map((l) => JSON.parse(l)), calls: calls.split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}
test.skipIf(!Bun.which("python3"))("the plugin adds what is found to the prompt, and stores", async () => {
	const input = { session_id: "c1", cwd: "/w/shop", transcript_path: "/logs/c1/conversation.jsonl" };
	const asked = await plugin([{ role: "user", content: "fix it" }], "recall", 2);
	expect(asked.out).toEqual([[["system", "session-start é\n\nprompt é", true]], [["system", "prompt é", true]]]);
	expect(asked.calls[1]).toEqual(["prompt", "--client", "gptme", { ...input, prompt: "fix it" }]);
	expect((await plugin([{ role: "user", content: "<system>go on", metadata: { harness_nudge: true } }], "recall")).out).toEqual([[]]);
	const stored = await plugin([], "store");
	expect(stored.out).toEqual([[]]);
	expect(stored.calls.at(-1)).toEqual(["stop", "--client", "gptme", { ...input, prompt: null }]);
});
