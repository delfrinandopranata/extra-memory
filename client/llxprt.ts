/**
 * Reads the sessions of LLxprt Code (<state folder>/llxprt-code/tmp/<project>/chats/session-<time>-<id>.jsonl). Only its terminal interface
 * writes them. Of a one-off run nothing is kept, so what its hooks get waits in a file of ours until the run ends.
 */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { projectOf, STATE_DIR } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import type { GeminiTurn } from "./outbox";

const set = (name: string) => { const dir = process.env[name]?.trim(); return dir && isAbsolute(dir) ? dir : null; };
/** As LLxprt chooses them on each system, since its version 0.11. */
export const llxprtDir = (home = homedir()) => set("LLXPRT_CONFIG_HOME")
	?? join(process.platform === "darwin" ? join(home, "Library", "Preferences") : process.env.XDG_CONFIG_HOME || join(home, ".config"), "llxprt-code");
export const llxprtSettings = () => join(llxprtDir(), "settings.json");
export const llxprtSessions = (home = homedir()) => join(set("LLXPRT_LOG_HOME") ?? set("LLXPRT_CONFIG_HOME")
	?? join(process.platform === "darwin" ? join(home, "Library", "Logs") : process.env.XDG_STATE_HOME || join(home, ".local", "state"), "llxprt-code"), "tmp");

const FILE = /[\\/]chats[\\/]session-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[\w-]{1,12}\.jsonl$/;
export const isLlxprtFile = (path: string) => FILE.test(path) && /llxprt/i.test(path) || path.startsWith(`${llxprtSessions()}/`) && FILE.test(path);

/** The file of a session, which is named after the start of its id. */
export async function llxprtFile(session: string, dir = llxprtSessions()): Promise<string | null> {
	if (!/^[\w-]{12,}$/.test(session)) return null;
	for (const project of await readdir(dir).catch(() => [])) {
		const name = (await readdir(join(dir, project, "chats")).catch(() => [])).find((file) => file.startsWith("session-") && file.endsWith(`-${session.slice(0, 12)}.jsonl`));
		if (name) return join(dir, project, "chats", name);
	}
	return null;
}

export interface LlxprtMeta { session: string; cwd: string | null }
export async function llxprtMeta(path: string): Promise<LlxprtMeta | null> {
	const line = (await Bun.file(path).slice(0, 64 * 1024).text().catch(() => "")).split("\n").slice(0, -1)[0];
	try {
		const { type, payload } = JSON.parse(line ?? "") as { type?: string; payload?: { sessionId?: unknown; workspaceDirs?: unknown[] } };
		if (type !== "session_start" || typeof payload?.sessionId !== "string") return null;
		const cwd = payload.workspaceDirs?.[0];
		return { session: payload.sessionId, cwd: typeof cwd === "string" ? cwd : null };
	} catch { return null; }
}

interface Block { type?: string; text?: unknown; name?: string; parameters?: unknown }
interface Line { seq?: number; ts?: string; type?: string; payload?: { content?: { speaker?: string; blocks?: Block[]; metadata?: { promptId?: unknown; isSummary?: boolean; synthetic?: boolean } } } }

/** A command typed after "!", with what it printed. */
const SHELL = /^I ran the following shell command:\n```sh\n([\s\S]*?)\n```\n/;
/** Its edit tools give the path one of two names. */
const input = (given: unknown) => {
	if (typeof given !== "object" || given === null || !("absolute_path" in given)) return given ?? {};
	const { absolute_path, ...rest } = given;
	return { file_path: absolute_path, ...rest };
};

/** One line of a session file -> its prompt, or its reply and tool calls. */
export function llxprtEvents(raw: string, { session, cwd }: LlxprtMeta): XmEvent[] {
	const { seq, ts, type, payload } = JSON.parse(raw) as Line, content = payload?.content, at = Date.parse(ts ?? "");
	if (type !== "content" || typeof seq !== "number" || Number.isNaN(at) || !content || content.metadata?.isSummary || content.metadata?.synthetic) return [];
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({ uuid: `llxprt:${session}:${seq}:${n}`, session_id: session,
		// A question and its answer are written in the same moment.
		ts: new Date(at + (kind === "prompt" ? -1 : 0)).toISOString(), kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "llxprt" });
	const blocks = content.blocks ?? [];
	if (content.speaker === "human") {
		// What was typed comes first. Files that it names and the text of hooks follow, and after a tool call only the latter is there.
		const typed = blocks[0]?.type === "text" && typeof blocks[0].text === "string" ? blocks[0].text.trim() : "";
		if (!typed || String(content.metadata?.promptId ?? "").includes("#continuation#")) return [];
		const command = SHELL.exec(typed)?.[1];
		return [command === undefined ? event(0, "prompt", null, clip(typed, MAX_PROMPT)) : event(0, "tool", "run_shell_command", clip(JSON.stringify({ command }), MAX_TOOL))];
	}
	if (content.speaker !== "ai") return [];
	const text = blocks.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
	return [...(text ? [event(0, "reply", null, clip(text, MAX_REPLY))] : []),
		...blocks.filter((b) => b.type === "tool_call").map((b, i) => event(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(input(b.parameters)), MAX_TOOL)))];
}

/** In a one-off run, LLxprt puts the text of our own hook at the session's start before the prompt. */
export const llxprtTyped = (prompt = "") => prompt.replace(/^# extra-memory: [\s\S]*?\nSearch past work with the extra-memory tools: [^\n]*\n+/, "").trim();

const WAITING = join(STATE_DIR, "llxprt");
const waiting = (session: string, dir: string) => join(dir, `${session.replace(/[^\w-]/g, "_")}.jsonl`);

/** Keeps one turn until the session ends, since only then it is clear whether LLxprt wrote it down itself. */
export async function keepLlxprtTurn(turn: GeminiTurn, dir = WAITING): Promise<void> {
	const { session_id, cwd, timestamp } = turn, ended = Date.parse(timestamp ?? "") || Date.now(), prompt = llxprtTyped(turn.prompt), reply = (turn.prompt_response ?? "").trim();
	if (!session_id || (!prompt && !reply)) return;
	const id = createHash("sha256").update(`${session_id}\n${ended}\n${prompt}`).digest("hex").slice(0, 40);
	const base = { session_id, tool: null, project: projectOf(cwd), cwd: cwd ?? null, machine: MACHINE, client: "llxprt" };
	const events: XmEvent[] = [...(prompt ? [{ ...base, uuid: `llxprt:${id}:0`, ts: new Date(ended - 1).toISOString(), kind: "prompt" as const, text: clip(prompt, MAX_PROMPT) }] : []),
		...(reply ? [{ ...base, uuid: `llxprt:${id}:1`, ts: new Date(ended).toISOString(), kind: "reply" as const, text: clip(reply, MAX_REPLY) }] : [])];
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await appendFile(waiting(session_id, dir), events.map((e) => `${JSON.stringify(e)}\n`).join(""), { mode: 0o600 });
}

const DAY_MS = 86_400_000;
/** The turns of a session that ended which are not in `file`, once. Turns of sessions that never ended go after a day. */
export async function takeLlxprtTurns(session: string, file: string | null, dir = WAITING, now = Date.now()): Promise<XmEvent[]> {
	for (const name of await readdir(dir).catch(() => [])) if (now - ((await stat(join(dir, name)).catch(() => null))?.mtimeMs ?? now) > DAY_MS) await rm(join(dir, name), { force: true });
	const kept = waiting(session, dir), mine = `${kept}.${process.pid}`;
	try { await rename(kept, mine); } catch { return []; } // LLxprt says twice that a one-off run ended
	const turns = (await Bun.file(mine).text()).split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line) as XmEvent]; } catch { return []; } });
	await rm(mine, { force: true });
	if (!file) return turns;
	const meta = await llxprtMeta(file), lines = meta ? (await Bun.file(file).text()).split("\n").filter(Boolean) : [];
	const written = lines.flatMap((line) => { try { return llxprtEvents(line, meta!); } catch { return []; } }).map((e) => Date.parse(e.ts));
	return turns.filter((turn) => !written.some((at) => Math.abs(at - Date.parse(turn.ts)) < 2000));
}
