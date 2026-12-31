/** Reads the session files of Factory's droid (~/.factory/sessions/<folder>/<session>.jsonl). A subagent has a file of its own, whose first line names the session that started it. */
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const droidDir = () => join(process.env.FACTORY_HOME_OVERRIDE || homedir(), ".factory");
export const droidSessions = () => join(droidDir(), "sessions");
export const isDroidFile = (path: string) => path.startsWith(join(droidSessions(), sep)) || /[\\/]\.factory[\\/]sessions[\\/]/.test(path);

export interface DroidMeta { session: string; parent: string | null; cwd: string | null }

/** From the file's first line. Null when that line is something else. */
export async function droidMeta(path: string): Promise<DroidMeta | null> {
	try {
		const head = await Bun.file(path).slice(0, 64 * 1024).text();
		const { type, id, cwd, callingSessionId } = JSON.parse(head.slice(0, head.indexOf("\n"))) as { type?: string; id?: unknown; cwd?: unknown; callingSessionId?: unknown };
		return type === "session_start" && typeof id === "string"
			? { session: id, parent: typeof callingSessionId === "string" ? callingSessionId : null, cwd: typeof cwd === "string" ? cwd : null } : null;
	} catch { return null; }
}

interface Block { type?: string; text?: unknown; name?: string; input?: unknown }
interface Line { type?: string; id?: string; timestamp?: string; message?: { role?: string; content?: string | Block[]; visibility?: string; systemNotice?: boolean } }

/** Text that droid adds in the user's name, in a message of its own. */
const ADDED = /^\s*<system-(?:reminder|notification)[\s>]/;

/** One line of a session file -> its prompt, or its reply and tool calls. */
export function droidEvents(raw: string, { session, parent, cwd }: DroidMeta): XmEvent[] {
	const { type, id, timestamp, message } = JSON.parse(raw) as Line;
	const role = message?.role, content = message?.content;
	// `visibility` is set on what only the model or only the user sees: the output of hooks, and notices.
	if (type !== "message" || !id || !timestamp || (role !== "user" && role !== "assistant") || message?.visibility || message?.systemNotice) return [];
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `droid:${id}:${n}`, session_id: parent ?? session, ts: timestamp, kind, tool, text,
		project: projectOf(cwd), cwd, machine: MACHINE, client: "droid" });
	const blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
	const text = blocks.map((b) => (b?.type === "text" && typeof b.text === "string" && !(role === "user" && ADDED.test(b.text)) ? b.text : "")).filter(Boolean).join("\n").trim();
	const spoken = !text ? [] : [parent ? event(0, "tool", "subagent", clip(text, MAX_REPLY)) : role === "user" ? event(0, "prompt", null, clip(text, MAX_PROMPT)) : event(0, "reply", null, clip(text, MAX_REPLY))];
	if (role === "user") return spoken;
	return [...spoken, ...blocks.filter((b) => b?.type === "tool_use").map((b, i) => event(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(b.input ?? {}), MAX_TOOL)))];
}
