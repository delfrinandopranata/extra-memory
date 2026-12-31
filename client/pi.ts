/**
 * Reads the session files of Pi ($PI_CODING_AGENT_DIR/sessions/--<folder>--/<time>_<session>.jsonl) and of Oh My Pi, which grew out of it
 * (~/.omp/agent/sessions). Oh My Pi keeps each subagent in a file of its own, in a folder named like the session's file.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const piDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
export const piSessions = () => process.env.PI_CODING_AGENT_SESSION_DIR || join(piDir(), "sessions");
/** Where `install` puts the extension. */
export const piExtension = () => join(piDir(), "extensions", "extra-memory.js");
export const ompDir = () => join(homedir(), process.env.PI_CONFIG_DIR || ".omp", "agent");
export const ompSessions = () => join(ompDir(), "sessions");
export const ompExtension = () => join(ompDir(), "extensions", "extra-memory.js");
const NAME = "\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z_[\\w.-]+";
const SESSION = new RegExp(`[\\\\/]${NAME}\\.jsonl$`), SUBAGENT = new RegExp(`[\\\\/](${NAME})[\\\\/].*\\.jsonl$`);
/** By its name alone: the sessions can be kept in any folder. */
export const isPiFile = (path: string) => SESSION.test(path) || SUBAGENT.test(path);

export interface PiMeta { session: string; cwd: string | null; client: "pi" | "omp"; sub: boolean }

/** The session's id and folder, from the file's first lines. Oh My Pi puts a line with the title before it. Null when they are something else. */
export async function piMeta(path: string): Promise<PiMeta | null> {
	const lines = (await Bun.file(path).slice(0, 64 * 1024).text().catch(() => "")).split("\n").slice(0, -1), parent = path.match(SUBAGENT)?.[1];
	try {
		const titled = (JSON.parse(lines[0] ?? "") as { type?: string }).type === "title";
		const { type, id, cwd } = JSON.parse(lines[titled ? 1 : 0] ?? "") as { type?: string; id?: unknown; cwd?: unknown };
		if (type !== "session" || typeof id !== "string") return null;
		// A subagent's work is part of the session that the person sees.
		return { session: parent ? parent.slice(parent.indexOf("_") + 1) : id, cwd: typeof cwd === "string" ? cwd : null,
			client: titled || path.startsWith(ompDir()) ? "omp" : "pi", sub: parent !== undefined };
	} catch { return null; }
}

interface Block { type?: string; text?: unknown; name?: string; arguments?: unknown }
interface Line {
	type?: string; id?: string; timestamp?: string; message?: { role?: string; content?: string | Block[]; attribution?: string };
	customType?: string; attribution?: string; details?: { name?: unknown; args?: unknown; prompt?: unknown };
}

/** A skill is stored as it was typed: the message holds its whole text. */
const SKILL = /^<skill name="([^"]+)" location="[^"]*">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/;

/** One line of a session file -> its prompt, or its reply and tool calls. What extensions add has another type, and is left out. */
export function piEvents(raw: string, meta: PiMeta): XmEvent[] {
	const { type, id, timestamp, message, customType, attribution, details } = JSON.parse(raw) as Line;
	const role = message?.role, at = Date.parse(timestamp ?? "");
	if (!id || Number.isNaN(at)) return [];
	// An id is short, so the time makes it unique. A fork copies the lines with both, so it stores nothing twice.
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `${meta.client}:${id}:${at}:${n}`, session_id: meta.session, ts: new Date(at).toISOString(), kind, tool, text,
		project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: meta.client });
	// Oh My Pi keeps a skill that was typed apart from the messages.
	if (type === "custom_message" && customType === "skill-prompt" && attribution === "user" && typeof details?.name === "string")
		return [event(0, "prompt", null, clip(typeof details.prompt === "string" && details.prompt.trim() || `/skill:${details.name} ${typeof details.args === "string" ? details.args : ""}`.trim(), MAX_PROMPT))];
	if (type !== "message" || (role !== "user" && role !== "assistant")) return [];
	const content = message?.content, blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
	const text = blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();
	if (role === "user") {
		if (meta.sub) return text ? [event(0, "tool", "subagent", clip(text.replace(/^Complete assignment thoroughly:\s+/, ""), MAX_REPLY))] : [];
		if (message?.attribution === "agent") return []; // what the program tells the model by itself
		const typed = text.replace(SKILL, (_, name, more) => `/skill:${name} ${more ?? ""}`).trim();
		return typed ? [event(0, "prompt", null, clip(typed, MAX_PROMPT))] : [];
	}
	return [...(text ? [meta.sub ? event(0, "tool", "subagent", clip(text, MAX_REPLY)) : event(0, "reply", null, clip(text, MAX_REPLY))] : []),
		...blocks.filter((b) => b?.type === "toolCall").map((b, i) => event(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(b.arguments ?? {}), MAX_TOOL)))];
}
