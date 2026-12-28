/**
 * A first look without setup: made-up text goes through the real memory code in a new temporary folder, which is removed at the end.
 * It calls the API's handler in this process, so it opens no port, needs no token and never reaches the memory of this machine.
 */
import { existsSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";

const PACKAGE = resolve(import.meta.dir, "..", "node_modules", "@electric-sql", "pglite");
const SESSION = "demo-session", PROJECT = "demo-shop", WORD = "marzipan";
const event = (n: number, kind: string, text: string, tool: string | null = null) =>
	({ uuid: `demo-${n}`, session_id: SESSION, ts: `2026-01-01T09:00:0${n}Z`, kind, tool, text, project: PROJECT, machine: "demo-machine", client: "demo" });
const EVENTS = [event(1, "prompt", `Why does the ${WORD} cake page load slowly?`), event(2, "tool", "bun test cake", "Bash"),
	event(3, "reply", "Its picture is loaded twice. Loading it once fixes the page.")];

/** Bun would download a missing package without asking. The demo must not use the network, so it stops instead. */
export function requirePackage(dir = PACKAGE): void {
	if (!existsSync(dir)) throw new Error("The demo needs the built-in database, which is not downloaded yet. In the folder of extra-memory, run this once:\n  bun install --production --frozen-lockfile");
}

export async function demo() {
	requirePackage();
	const dir = await mkdtemp(join(tmpdir(), "extra-memory-demo-"));
	const remove = () => rmSync(dir, { recursive: true, force: true });
	const stop = () => { remove(); process.exit(130); };
	const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
	for (const signal of signals) process.once(signal, stop);

	let sql: Db | undefined;
	const open = async () => { sql = await openBuiltIn(dir); await migrateXm(sql, () => {}); };
	const close = async () => { const db = sql; sql = undefined; await db?.close(); };
	const call = async (method: string, path: string, body?: unknown): Promise<any> => {
		const request = new Request(`http://demo${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
		const response = await handleXm(sql!, request, new URL(request.url).pathname);
		if (!response.ok) throw new Error(`The demo failed: ${path} ${response.status}: ${await response.text()}`);
		return response.json();
	};
	const save = async () => (await call("POST", "/x/ingest", { events: EVENTS })).inserted as number;
	const find = async () => (await call("POST", "/x/search", { query: WORD, project: PROJECT })).results as { session_id: string; text: string }[];
	const steps: { step: string; result: string }[] = [];
	const check = (step: string, ok: boolean, result: string) => {
		if (!ok) throw new Error(`The demo failed at "${step}".`);
		steps.push({ step, result });
	};

	try {
		await open();
		check("Save", await save() === EVENTS.length, `stored a made-up session with ${EVENTS.length} events`);
		await close();
		await open();
		const [hit, ...more] = await find();
		check("Restart", hit !== undefined, "closed the database and opened it again");
		check("Find", more.length === 0 && hit.session_id === SESSION && hit.text === EVENTS[0].text, `searched for "${WORD}" and found: ${hit.text}`);
		const { events } = await call("DELETE", `/x/session?id=${SESSION}`);
		check("Remove", events === EVENTS.length && (await find()).length === 0, `deleted the session, and "${WORD}" is not found any more`);
		await close();
		await open();
		check("Stay removed", await save() === 0 && (await find()).length === 0, "restarted and saved the same session again: it stays deleted");
	} finally {
		await close().finally(remove);
		for (const signal of signals) process.off(signal, stop);
	}
	check("Clean up", !existsSync(dir), `removed the temporary folder ${dir}`);
	return { data: { ok: true, steps, folder: dir }, text: ["Demo with made-up text. Your own memory and AI tools are not used.", "",
		...steps.map((s, i) => `${i + 1}. ${s.step}: ${s.result}`), "",
		"Nothing is left to clean up. To start a real memory, run: extra-memory setup"].join("\n") };
}
