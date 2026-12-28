/** Reads GitHub Copilot CLI session files ($COPILOT_HOME/session-state/<id>/events.jsonl). */
import { homedir } from "node:os";
import { join } from "node:path";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { projectOf } from "./common";

export const copilotDir = () => process.env.COPILOT_HOME || join(homedir(), ".copilot");
export const copilotSessions = () => join(copilotDir(), "session-state");
export const isCopilotFile = (path: string) => /[\\/]session-state[\\/][^\\/]+[\\/]events\.jsonl$/.test(path);

export interface CopilotMeta { session: string; cwd: string | null }

/** The session's id and folder, from the file's first line. Null when that line is something else. */
export async function copilotMeta(path: string): Promise<CopilotMeta | null> {
	const head = await Bun.file(path).slice(0, 1024 * 1024).text();
	try {
		const { type, data } = JSON.parse(head.slice(0, head.indexOf("\n"))) as { type?: string; data?: { sessionId?: unknown; context?: { cwd?: unknown } } };
		if (type !== "session.start" || typeof data?.sessionId !== "string") return null;
		return { session: data.sessionId, cwd: typeof data.context?.cwd === "string" ? data.context.cwd : null };
	} catch { return null; }
}

interface Line {
	id?: string; timestamp?: string; type?: string; agentId?: string; checkpoint?: boolean;
	data?: { content?: unknown; source?: string; isAutopilotContinuation?: boolean; parentToolCallId?: string; toolRequests?: { name?: string; arguments?: unknown }[] };
}

/** One line of a session file -> its prompt, or its reply and tool calls. */
export function copilotEvents(raw: string, meta: CopilotMeta): XmEvent[] {
	const { id, timestamp, type, agentId, checkpoint, data } = JSON.parse(raw) as Line;
	if (!id || !timestamp || !data || checkpoint || (type !== "user.message" && type !== "assistant.message")) return [];
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `copilot:${id}:${n}`, session_id: meta.session, ts: timestamp, kind, tool, text,
		project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: "copilot" });
	const text = typeof data.content === "string" ? data.content.trim() : "";
	const subagent = Boolean(agentId ?? data.parentToolCallId) || data.source?.startsWith("agent-");
	if (type === "user.message") {
		if (!text || data.isAutopilotContinuation) return [];
		if (subagent) return [event(0, "tool", "subagent", clip(text, MAX_REPLY))];
		// Any other source is text that Copilot adds itself, such as a skill.
		return data.source && data.source !== "user" ? [] : [event(0, "prompt", null, clip(text, MAX_PROMPT))];
	}
	const reply = !text ? [] : [subagent ? event(0, "tool", "subagent", clip(text, MAX_REPLY)) : event(0, "reply", null, clip(text, MAX_REPLY))];
	return [...reply, ...(data.toolRequests ?? []).map((call, i) => event(i + 1, "tool", call.name ?? "unknown",
		clip(typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}), MAX_TOOL)))];
}
