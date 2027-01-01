import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aiderEvents, aiderFileOf, aiderFiles, isAiderFile, rememberAider } from "./aider";
import type { XmEvent } from "./events";

// As Aider 0.86.2 writes it: two spaces end every line but those of the model.
const START = "\n# aider chat started at 2026-12-01 10:00:00\n\n> Aider v0.86.2  \n", LATER = START.replace("10:00", "11:00");
const typed = (...lines: string[]) => `\n${lines.map((line) => `#### ${line}  `).join("\n")}\n`, answer = (text: string) => `\n${text}\n\n> Tokens: 690 sent, 5 received.  \n`;
const line = (time: string, text: string) => `\n# 2026-12-01 ${time}\n+${text}\n`;
const FILE = "/work/shop/.aider.chat.history.md";
const read = (raw: string, times = "") => aiderEvents(raw, times, FILE), short = (events: XmEvent[]) => events.map((e) => [e.kind, e.tool ?? "", e.text]);

test("prompts, answers, edits and commands of each chat", () => {
	const events = read(START + typed("fix the parser", "", "it drops a line") + answer("#### Plan\n\n> quoted\n\na.py\n```\nx = 2\n```")
		+ "> Commit b62c66a #### Plan\n\n> quoted\n\nx = 2\n```  \n> Applied edit to src/a b.py  \n> Running make  \n" + typed("/run npm test") + typed("/commit") + typed("!ls") + LATER + typed("and now?") + answer("Done."));
	expect(short(events)).toEqual([["prompt", "", "fix the parser\n\nit drops a line"], ["reply", "", "#### Plan\n\n> quoted\n\na.py\n```\nx = 2\n```"],
		["tool", "edit", '{"path":"src/a b.py"}'], ["tool", "bash", '{"command":"make"}'], ["tool", "bash", '{"command":"npm test"}'], ["tool", "bash", '{"command":"ls"}'], ["prompt", "", "and now?"], ["reply", "", "Done."]]);
	expect(new Set(events.map((e) => e.session_id)).size).toBe(2);
	expect(new Set(events.map((e) => e.uuid)).size).toBe(8);
	expect(events[0]).toMatchObject({ project: "shop", cwd: "/work/shop", client: "aider", session_id: expect.stringMatching(/^aider-[0-9a-f]{16}$/) });
});
test("what Aider writes down twice is stored once", () => {
	const plan = "1. Cut it \n2. Test it";
	expect(short(read(START + typed("/architect better parser") + typed("better parser") + answer(plan) + typed("1. Cut it ", "2. Test it") + answer("a.py")))).toEqual([["prompt", "", "better parser"], ["reply", "", plan], ["reply", "", "a.py"]]);
	// Typing the same again is no copy.
	expect(read(START + typed("go on") + answer("Yes.") + typed("go on") + answer("Yes.")).length).toBe(4);
	expect(read(START + typed("<blank>") + typed("/ask") + typed("/exit"))).toEqual([]);
});
test("a prompt gets the time at which it was typed", () => {
	const raw = START + typed("one") + answer("A") + typed("two", "more") + answer("B") + LATER + typed("one") + answer("C");
	const at = (time: string) => new Date(`2026-12-01T${time}`).toISOString();
	expect(read(raw, line("10:00:05.100000", "one") + line("10:00:06.000000", "/add x") + line("10:01:00.000000", "two") + line("11:00:09.000000", "one")).map((e) => e.ts))
		.toEqual(["10:00:05.100", "10:00:05.101", "10:01:00.000", "10:01:00.001", "11:00:09.000", "11:00:09.001"].map(at));
	expect(read(raw).map((e) => e.ts)).toEqual(["10:00:00.000", "10:00:00.001", "10:00:00.002", "10:00:00.003", "11:00:00.000", "11:00:00.001"].map(at));
});
test("an answer that is still being written waits", () => {
	expect(short(read(`${START}${typed("one")}\nHalf an ans`))).toEqual([["prompt", "", "one"]]);
});
test("the history is found from a folder below, and remembered", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-aider-")), file = join(dir, "shop", ".aider.chat.history.md"), list = join(dir, "state", "aider.json");
	try {
		await mkdir(join(dir, "shop", "src"), { recursive: true });
		expect(aiderFileOf(join(dir, "shop", "src"))).toBeNull();
		await Bun.write(file, START);
		expect([aiderFileOf(join(dir, "shop", "src")), isAiderFile(file)]).toEqual([file, true]);
		expect(aiderFiles(0, list)).toEqual([]);
		await rememberAider(file, list);
		await rememberAider(file, list);
		await rememberAider(join(dir, "gone", ".aider.chat.history.md"), list);
		expect([aiderFiles(0, list), aiderFiles(Date.now() + 60_000, list)]).toEqual([[file], []]);
	} finally { await rm(dir, { recursive: true, force: true }); }
});
test("the hook stores the chat without reading the terminal, and later passes send only what is new", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-aider-")), file = join(home, "shop", ".aider.chat.history.md"), received: XmEvent[] = [];
	const server = Bun.serve({ port: 0, async fetch(req) {
		if (!req.url.endsWith("/x/ingest")) return Response.json({ restored: null });
		received.push(...((await req.json()) as { events: XmEvent[] }).events);
		return Response.json({ inserted: 0 });
	} });
	const env = { HOME: home, PATH: "/usr/bin:/bin", XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" };
	try {
		await Bun.write(file, START + typed("one") + answer("A"));
		// The input stays open, as a terminal does.
		const hook = Bun.spawn([process.execPath, join(import.meta.dir, "hook.ts"), "stop", "--client", "aider"], { cwd: join(home, "shop"), env, stdin: "pipe", stdout: "pipe" });
		expect([await new Response(hook.stdout).text(), await hook.exited]).toEqual(["", 0]);
		for (let i = 0; i < 100 && !(await Bun.file(join(home, ".extra-memory", "ingest-state.json")).exists()); i++) await Bun.sleep(50);
		expect(received.map((e) => e.text)).toEqual(["one", "A"]);
		await Bun.write(file, START + typed("one") + answer("A") + typed("two") + answer("B"));
		const again = Bun.spawn([process.execPath, join(import.meta.dir, "ingest.ts"), "--all"], { env, stdout: "pipe" });
		expect(await new Response(again.stdout).text()).toContain("ingested 2 events from 1 files");
		expect(received.map((e) => e.text)).toEqual(["one", "A", "two", "B"]);
	} finally { server.stop(true); await rm(home, { recursive: true, force: true }); }
});
