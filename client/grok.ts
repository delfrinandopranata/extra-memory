/** Reads the sessions of Grok Build, the command-line tool of xAI ($GROK_HOME/sessions/<folder>/<session>/updates.jsonl), and keeps what its hooks recall until the model can get it. */
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf, STATE_DIR } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const grokDir = () => process.env.GROK_HOME || join(homedir(), ".grok");
export const grokSessions = () => join(grokDir(), "sessions");
/** Grok reads every file in that folder, so ours has only our hooks. */
export const grokHooks = () => join(grokDir(), "hooks", "extra-memory.json");
const FILE = /[\\/]sessions[\\/][^\\/]+[\\/][^\\/]+[\\/]updates\.jsonl$/;
export const isGrokFile = (path: string) => FILE.test(path);

export interface GrokMeta { session: string; cwd: string | null; subagent: boolean }

/** The session that started a subagent keeps a folder with the subagent's id. */
async function parentOf(session: string, sessions: string): Promise<string | null> {
	for await (const path of new Bun.Glob(`*/*/subagents/${session}/meta.json`).scan({ cwd: sessions, dot: true })) return basename(join(path, "..", "..", ".."));
	return null;
}

/** From summary.json, next to the session's events. Null while that file is not there. */
export async function grokMeta(path: string): Promise<GrokMeta | null> {
	const dir = dirname(path);
	try {
		const { info, session_kind } = await Bun.file(join(dir, "summary.json")).json() as { info?: { id?: unknown; cwd?: unknown }; session_kind?: unknown };
		const session = typeof info?.id === "string" ? info.id : basename(dir), subagent = session_kind === "subagent";
		const parent = subagent && /^[\w-]+$/.test(session) ? await parentOf(session, join(dir, "..", "..")) : null;
		return { session: parent ?? session, cwd: typeof info?.cwd === "string" ? info.cwd : null, subagent };
	} catch { return null; }
}

interface Line {
	method?: string;
	params?: { _meta?: { eventId?: string; agentTimestampMs?: number }; update?: {
		sessionUpdate?: string; content?: { type?: string; text?: unknown }; title?: string;
		rawInput?: { tool_name?: unknown; tool_input?: unknown }; _meta?: { "x.ai/tool"?: { name?: string } } } };
}

/** Text that Grok adds in the user's name, such as that a subagent is done. */
const ADDED = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

/** One line of a session file -> its prompt, reply or tool call. A fork copies the lines with their ids, so it stores nothing twice. */
export function grokEvents(raw: string, meta: GrokMeta): XmEvent[] {
	const { method, params } = JSON.parse(raw) as Line, update = params?.update, { eventId, agentTimestampMs: time } = params?._meta ?? {};
	if (method !== "session/update" || !update || !eventId || typeof time !== "number") return [];
	// The number in the id starts again when a session is opened again, so the time goes with it.
	const make = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{
		uuid: `grok-build:${eventId}:${time}`, session_id: meta.session, ts: new Date(time).toISOString(), kind, tool, text,
		project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: "grok-build" }];
	if (update.sessionUpdate === "tool_call") {
		// The tools of MCP servers are called through a tool of Grok.
		const { rawInput: input, _meta: about, title } = update, named = about?.["x.ai/tool"]?.name ?? title ?? "unknown";
		const inner = named === "use_tool" && typeof input?.tool_name === "string" ? input.tool_name : null;
		return make("tool", inner ?? named, clip(JSON.stringify((inner ? input?.tool_input : input) ?? {}), MAX_TOOL));
	}
	const prompt = update.sessionUpdate === "user_message_chunk";
	if ((!prompt && update.sessionUpdate !== "agent_message_chunk") || update.content?.type !== "text" || typeof update.content.text !== "string") return [];
	const text = (prompt ? update.content.text.replace(ADDED, "") : update.content.text).trim();
	if (!text) return [];
	return meta.subagent ? make("tool", "subagent", clip(text, MAX_REPLY)) : make(prompt ? "prompt" : "reply", null, clip(text, prompt ? MAX_PROMPT : MAX_REPLY));
}

/**
 * Grok passes nothing on to the model that a hook says at the start of a session or about a prompt, only what one says about a
 * tool call. So both are kept in a file until the next tool call of that session.
 */
type Part = "start" | "prompt";
const waiting = (dir: string, session: string, part: Part) => join(dir, `${session.replace(/[^\w-]/g, "_")}.${part}`);
export const grokWaiting = () => join(STATE_DIR, "grok");

export async function keepForGrok(session: string, part: Part, text: string | null, dir = grokWaiting()): Promise<void> {
	const file = waiting(dir, session, part);
	if (text === null) return rm(file, { force: true });
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await Bun.write(file, text, { mode: 0o600 });
}

/** What waits for this session, once: of two tool calls at the same time, one gets it. */
export async function takeForGrok(session: string, dir = grokWaiting()): Promise<string | null> {
	const texts: string[] = [];
	for (const part of ["start", "prompt"] as const) {
		const file = waiting(dir, session, part), mine = `${file}.${process.pid}`;
		try { await rename(file, mine); } catch { continue; }
		texts.push(await Bun.file(mine).text());
		await rm(mine, { force: true });
	}
	return texts.join("\n\n") || null;
}

const DAY_MS = 86_400_000;
/** Removes what no tool call came for. */
export async function forgetOldForGrok(dir = grokWaiting(), now = Date.now()): Promise<void> {
	for (const name of await readdir(dir).catch(() => [])) {
		const file = join(dir, name);
		if (now - (await Bun.file(file).stat().catch(() => null))?.mtimeMs! > DAY_MS) await rm(file, { force: true });
	}
}
