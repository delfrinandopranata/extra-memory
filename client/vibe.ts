/**
 * Reads the sessions of Mistral Vibe ($VIBE_HOME/logs/session/unified/<session>). A session is a folder: CURRENT names the last snapshot, whose
 * manifest lists the files with the history, and a journal holds what came after it. Vibe deletes older journals, so a session is read as a whole.
 */
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { vibeTokens } from "./tokens";
import type { TokenCount } from "../server/event";

export const vibeDir = () => process.env.VIBE_HOME || join(homedir(), ".vibe");
const unified = () => join(vibeDir(), "logs", "session", "unified");
export const isVibeSession = (path: string) => /[\\/]unified[\\/][\w-]+$/.test(path);

interface Block { type?: string; text?: unknown }
interface Entry {
	id?: string; type?: string; role?: string; createdAt?: number; updatedAt?: number; generationStatus?: string;
	content?: Block[]; outcome?: { type?: string } | string; userDisplayContent?: { content?: Block[] };
	detail?: { toolName?: string; input?: unknown };
}
interface Op { op?: string; id?: string; entry?: Entry; entries?: Entry[] }
interface Pointer { generation?: string; layout?: string }
interface Manifest { projection_state: { chunks: string[] }; recovery_journal_segment: { path: string } }

const readJson = async <T>(...path: string[]) => await Bun.file(join(...path)).json() as T;
const mtime = async (path: string) => (await stat(path).catch(() => null))?.mtimeMs ?? null;

/** When a session last changed, or null where there is none. */
export async function vibeChanged(dir: string): Promise<number | null> {
	const current = await mtime(join(dir, "CURRENT"));
	if (current === null) return null;
	const journals = await readdir(join(dir, "journal")).catch(() => []);
	return Math.max(current, await mtime(join(dir, "meta.json")) ?? 0, ...await Promise.all(journals.map(async (name) => await mtime(join(dir, "journal", name)) ?? 0)));
}

/** The sessions that changed since `since`, those of subagents included. */
export async function* vibeSessions(since: number, root = unified()): AsyncGenerator<string> {
	for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
		const dir = join(root, entry.name);
		if (entry.isDirectory() && isVibeSession(dir) && (await vibeChanged(dir) ?? -1) >= since) yield dir;
	}
}

async function chunk(dir: string, name: string): Promise<Entry[]> {
	const file = join(dir, "chunks", `${name}.json`), packed = Bun.file(`${file}.gz`);
	if (!await packed.exists()) return readJson<Entry[]>(file);
	return JSON.parse(new TextDecoder().decode(Bun.gunzipSync(await packed.bytes()))) as Entry[];
}

/** The history with the changes of the journal applied. An entry can be taken out and put back changed. */
function replay(history: Entry[], journal: string): Entry[] {
	let entries = new Map(history.map((entry) => [entry.id, entry]));
	for (const line of journal.split("\n")) {
		let ops: Op[];
		try { ops = (JSON.parse(line) as { payload?: { delta?: Op[] } }).payload?.delta ?? []; } catch { continue; } // empty, or not complete yet
		for (const { op, id, entry, entries: all } of ops) {
			if (op === "set_history_entries") entries = new Map((all ?? []).map((e) => [e.id, e]));
			else if (op === "remove_entry") entries.delete(id);
			else if (entry) entries.set(entry.id, entry);
		}
	}
	return [...entries.values()];
}

async function historyOf(dir: string): Promise<{ entries: Entry[]; root: string }> {
	const { generation, layout } = await readJson<Pointer>(dir, "CURRENT");
	if (!generation || layout) throw new Error("this version of Mistral Vibe stores sessions in a form that is not known yet");
	const snapshot = join(dir, "generations", generation);
	const manifest = await readJson<Manifest>(snapshot, "manifest.json");
	const { snapshot: state } = await readJson<{ snapshot?: { session?: { rootSessionId?: string } } }>(snapshot, "projection-state.json");
	const history = (await Promise.all(manifest.projection_state.chunks.map((name) => chunk(dir, name)))).flat();
	const journal = await Bun.file(join(dir, manifest.recovery_journal_segment.path)).text().catch(() => "");
	return { entries: replay(history, journal), root: state?.session?.rootSessionId || basename(dir) };
}

/** Vibe writes these as messages of the user: a schedule, the end of a background command, a message of another session. */
const NOT_TYPED = new Set(["vibe.scheduled_loop", "vibe.session_message", "vibe.session_reply_dropped", "vibe.subscription_event"]);

/** What was said, without the text of a skill or plugin that Vibe adds after a prompt. */
function textOf({ role, content = [], userDisplayContent }: Entry): string {
	const shown = userDisplayContent?.content ?? [];
	if (role === "user" && shown.some(({ type }) => NOT_TYPED.has(type ?? ""))) return "";
	const texts = content.flatMap(({ type, text }) => (type === "text" && typeof text === "string" ? [text] : []));
	return (role === "user" && shown.length > 0 ? texts.slice(0, 1) : texts).join("\n\n").trim();
}

/** One entry of the history -> its prompt, reply or tool call. A subagent's text is tool output of the session that started it. */
export function vibeEvent(entry: Entry, meta: { session: string; cwd: string | null; subagent: boolean }): XmEvent[] {
	const { id, type, role, createdAt, generationStatus, outcome, detail } = entry;
	if (!id || typeof createdAt !== "number" || generationStatus === "in_progress") return [];
	const make = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{ uuid: `vibe:${id}`, session_id: meta.session,
		ts: new Date(createdAt).toISOString(), kind, tool, text, project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: "vibe" }];
	if (type === "effect") return make("tool", (detail?.toolName ?? "unknown").replace(/^file_system\./, ""), clip(JSON.stringify(detail?.input ?? {}), MAX_TOOL));
	if (type !== "message" || (role !== "user" && role !== "assistant") || (typeof outcome === "object" && outcome.type === "discarded")) return [];
	const text = textOf(entry);
	if (!text) return [];
	if (meta.subagent) return make("tool", "subagent", clip(text, MAX_REPLY));
	return role === "user" ? make("prompt", null, clip(text, MAX_PROMPT)) : make("reply", null, clip(text, MAX_REPLY));
}

/** The events of a session that changed since `since`, the time of its newest change, and the tokens of the whole session. */
export async function vibeEvents(dir: string, since = 0): Promise<{ events: XmEvent[]; newest: number; tokens: TokenCount | null }> {
	// A snapshot can be replaced while it is read.
	const { entries, root } = await historyOf(dir).catch(() => historyOf(dir));
	// A subagent's folder does not say where it ran.
	const about = await readJson<{ environment?: { working_directory?: unknown } }>(dirname(dir), root, "meta.json").catch(() => null);
	const cwd = about?.environment?.working_directory;
	const meta = { session: root, cwd: typeof cwd === "string" ? cwd : null, subagent: root !== basename(dir) };
	const times = entries.map((e) => e.updatedAt ?? e.createdAt ?? 0);
	const newest = Math.max(0, ...times);
	let tokens: TokenCount | null = null;
	try { tokens = vibeTokens(await Bun.file(join(dir, "meta.json")).text(), basename(dir), root, newest); } catch { /* not there, or being written */ }
	return { events: entries.filter((_, i) => times[i] >= since).flatMap((entry) => vibeEvent(entry, meta)), newest, tokens };
}
