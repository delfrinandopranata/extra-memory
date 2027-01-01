/**
 * Reads the sessions of OpenClaw ($OPENCLAW_STATE_DIR/agents/<agent>/agent/openclaw-agent.sqlite), one JSON text per message, often compressed.
 * OpenClaw also answers other people in chat channels, and runs by itself on a schedule. Only what its owner typed is stored, with the answers to that.
 */
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { callsUs, projectOf, STATE_DIR } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { countsFor, openclawCount } from "./tokens";

export const openclawDir = () => process.env.OPENCLAW_STATE_DIR || join(process.env.OPENCLAW_HOME || homedir(), ".openclaw");
export const openclawConfig = () => process.env.OPENCLAW_CONFIG_PATH || join(openclawDir(), "openclaw.json");
/** Where `install` puts the plugin. OpenClaw loads it from there after the person approved it. */
export const openclawPluginDir = () => join(STATE_DIR, "openclaw-plugin");
/** Whether the person approved the plugin: OpenClaw then has its folder in the settings. */
export function openclawLinked(): boolean {
	try { return callsUs(join(openclawPluginDir(), "index.js")) && readFileSync(openclawConfig(), "utf8").includes(JSON.stringify(openclawPluginDir())); } catch { return false; }
}
export const isOpenclawFile = (path: string) => /[\\/]openclaw-agent\.sqlite$/.test(path);

/** The database of each agent that changed since then. None before the plugin was approved: these can be private chats. */
export function openclawFiles(since: number, linked = openclawLinked()): string[] {
	const agents = join(openclawDir(), "agents");
	if (!linked || !existsSync(agents)) return [];
	const changed = (file: string) => Math.max(...[file, `${file}-wal`].map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? -1));
	return readdirSync(agents).map((agent) => join(agents, agent, "agent", "openclaw-agent.sqlite")).filter((file) => existsSync(file) && changed(file) >= since);
}

interface Block { type?: string; text?: unknown; name?: string; arguments?: unknown }
interface Entry {
	type?: string; id?: string; timestamp?: string; cwd?: unknown;
	message?: { role?: string; model?: unknown; usage?: unknown; content?: string | Block[]; provenance?: { kind?: string }; __openclaw?: { senderIsOwner?: boolean; senderIdentity?: { type?: string; id?: string } } };
}
interface Row { event_json: string | null; event_zstd: Uint8Array | null; created_at: number }

/** Null when OpenClaw moved the event to its archive, or it is damaged. */
function entryOf({ event_json, event_zstd }: Row): Entry | null {
	try { return JSON.parse(event_json ?? new TextDecoder().decode(Bun.zstdDecompressSync(event_zstd!))) as Entry; } catch { return null; }
}

/** Someone else on a shared Gateway has a profile of their own. A message from the Control UI has the profile alone, without `senderIsOwner`. */
function fromOwner({ message }: Entry): boolean {
	const { senderIsOwner, senderIdentity } = message?.__openclaw ?? {};
	if ((message?.provenance?.kind ?? "external_user") !== "external_user") return false; // the schedule, or another session
	return senderIsOwner ?? (senderIdentity?.type === "profile" && senderIdentity.id === "gateway-owner");
}

/** The messages of one session, in their order, from one of the user's on -> the events of the turns that the owner started. */
export function openclawEvents(entries: Entry[], session: string, cwd: string | null): XmEvent[] {
	const events: XmEvent[] = [], count = countsFor(events);
	let owner = false;
	for (const entry of entries) {
		const { type, id, timestamp, message } = entry, role = message?.role, at = Date.parse(timestamp ?? "");
		if (type !== "message" || !id || Number.isNaN(at) || (role !== "user" && role !== "assistant")) continue;
		if (role === "user") owner = fromOwner(entry);
		if (!owner) continue;
		const add = (n: number, kind: XmEvent["kind"], tool: string | null, text: string) => events.push({ uuid: `openclaw:${id}:${n}`, session_id: session,
			ts: new Date(at).toISOString(), kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "openclaw" });
		const content = message?.content, blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
		const text = blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
		if (text) add(0, role === "user" ? "prompt" : "reply", null, clip(text, role === "user" ? MAX_PROMPT : MAX_REPLY));
		if (role === "assistant") blocks.filter((b) => b?.type === "toolCall").forEach((b, i) => add(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(b.arguments ?? {}), MAX_TOOL)));
		if (role === "assistant") count(openclawCount({ id: `openclaw:${id}:${at}`, at, model: message?.model }, message?.usage));
	}
	return events;
}

/** Each session with messages after `since`, from the user's message before that on. A session can go on for months, so it is not read as a whole. */
export function* openclawSessions(file: string, since: number): Generator<{ events: XmEvent[]; newest: number }> {
	const db = new Database(file, { readonly: true });
	try {
		db.run("PRAGMA busy_timeout = 3000");
		const changed = db.query("SELECT session_id AS id, max(created_at) AS newest FROM transcript_events GROUP BY session_id HAVING max(created_at) > ?").all(since) as { id: string; newest: number }[];
		for (const { id, newest } of changed) {
			const first = db.query("SELECT event_json, event_zstd, created_at FROM transcript_events WHERE session_id = ? ORDER BY seq LIMIT 1").get(id) as Row | null;
			const head = first && entryOf(first), entries: Entry[] = [];
			for (const row of db.query("SELECT event_json, event_zstd, created_at FROM transcript_events WHERE session_id = ? ORDER BY seq DESC").iterate(id) as Iterable<Row>) {
				const entry = entryOf(row);
				if (entry) entries.push(entry);
				if (row.created_at <= since && entry?.message?.role === "user") break;
			}
			yield { events: openclawEvents(entries.reverse(), id, typeof head?.cwd === "string" ? head.cwd : null), newest };
		}
	} finally { db.close(); }
}
