/** Reads Pi session files ($PI_CODING_AGENT_DIR/sessions/--<folder>--/<time>_<session>.jsonl). */
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const piDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
export const piSessions = () => process.env.PI_CODING_AGENT_SESSION_DIR || join(piDir(), "sessions");
/** Where `install` puts the extension. */
export const piExtension = () => join(piDir(), "extensions", "extra-memory.js");
/** By its name alone: the sessions can be kept in any folder. */
export const isPiFile = (path: string) => /[\\/]\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z_[\w.-]+\.jsonl$/.test(path);

export interface PiMeta { session: string; cwd: string | null }

/** The session's id and folder, from the file's first line. Null when that line is something else. */
export async function piMeta(path: string): Promise<PiMeta | null> {
	const head = await Bun.file(path).slice(0, 64 * 1024).text();
	try {
		const { type, id, cwd } = JSON.parse(head.slice(0, head.indexOf("\n"))) as { type?: string; id?: unknown; cwd?: unknown };
		return type === "session" && typeof id === "string" ? { session: id, cwd: typeof cwd === "string" ? cwd : null } : null;
	} catch { return null; }
}

interface Block { type?: string; text?: unknown; name?: string; arguments?: unknown }
interface Line { type?: string; id?: string; timestamp?: string; message?: { role?: string; content?: string | Block[] } }

/** A skill is stored as it was typed: the message holds its whole text. */
const SKILL = /^<skill name="([^"]+)" location="[^"]*">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/;

/** One line of a session file -> its prompt, or its reply and tool calls. What extensions add has another type, and is left out. */
export function piEvents(raw: string, meta: PiMeta): XmEvent[] {
	const { type, id, timestamp, message } = JSON.parse(raw) as Line;
	const role = message?.role, at = Date.parse(timestamp ?? "");
	if (type !== "message" || !id || Number.isNaN(at) || (role !== "user" && role !== "assistant")) return [];
	// An id is short, so the time makes it unique. A fork copies the lines with both, so it stores nothing twice.
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `pi:${id}:${at}:${n}`, session_id: meta.session, ts: new Date(at).toISOString(), kind, tool, text,
		project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: "pi" });
	const content = message?.content, blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
	const text = blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
	if (role === "user") {
		const typed = text.replace(SKILL, (_, name, more) => `/skill:${name} ${more ?? ""}`).trim();
		return typed ? [event(0, "prompt", null, clip(typed, MAX_PROMPT))] : [];
	}
	return [...(text ? [event(0, "reply", null, clip(text, MAX_REPLY))] : []),
		...blocks.filter((b) => b?.type === "toolCall").map((b, i) => event(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(b.arguments ?? {}), MAX_TOOL)))];
}
