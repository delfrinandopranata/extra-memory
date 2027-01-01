/** Reads CodeBuddy Code session files ($CODEBUDDY_CONFIG_DIR/projects/<folder>/<session>.jsonl), and those of its subagents (<session>/subagents/agent-*.jsonl beside them). */
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const codebuddyDir = () => process.env.CODEBUDDY_CONFIG_DIR || join(homedir(), ".codebuddy");
export const codebuddySessions = () => join(codebuddyDir(), "projects");
/** Claude Code names its files the same way, so the folder decides. */
export const isCodebuddyFile = (path: string) => path.startsWith(join(codebuddySessions(), sep)) || /[\\/]\.codebuddy[\\/]projects[\\/]/.test(path);

interface Line {
	id?: string; sessionId?: string; timestamp?: number; type?: string; role?: string; cwd?: string;
	content?: { type?: string; text?: unknown }[]; name?: string; arguments?: unknown;
	providerData?: Record<string, unknown>;
}
/** Marks of what nobody typed: added text, scheduled tasks, summaries of a long session, and mail between agents. */
const ADDED = ["isMeta", "skipRun", "isCompactInternal", "isCompacted", "isSummary", "compactType", "teammateMessage", "isAdditionalData"];
/** Text that CodeBuddy Code or a hook puts beside the prompt, each in a block of its own. */
const REMINDER = /^\s*<system-reminder[\s>]/;
/** A message from someone in WeCom, WeChat or another connected chat. */
export const isFromChannel = (text: string) => /^\s*<channel\s/.test(text);

/** CodeBuddy Code reaches most MCP tools through its own tool `DeferExecuteTool`, with the real name and input inside. */
function called(name = "unknown", input: unknown): { name: string; input: string } {
	const text = typeof input === "string" ? input : JSON.stringify(input ?? {});
	if (name !== "DeferExecuteTool") return { name, input: text };
	try {
		const { toolName, params = {} } = JSON.parse(text) as { toolName?: unknown; params?: unknown };
		return typeof toolName === "string" ? { name: toolName, input: JSON.stringify(params) } : { name, input: text };
	} catch { return { name, input: text }; }
}

/** The session that started the subagent of this file. */
export const codebuddyParent = (path: string) => path.match(/([^\\/]+)[\\/]subagents[\\/][^\\/]+$/)?.[1];

/** One line of a session file -> its prompt, reply or tool call. A subagent's file is part of the session that started it. */
export function codebuddyEvents(raw: string, path: string): XmEvent[] {
	const { id, sessionId, timestamp, type, role, cwd, content, name, arguments: input, providerData = {} } = JSON.parse(raw) as Line;
	const parent = codebuddyParent(path), session = parent ?? sessionId;
	if (!id || !session || !timestamp) return [];
	const event = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{
		uuid: `codebuddy:${id}`, session_id: session, ts: new Date(timestamp).toISOString(), kind, tool, text,
		project: projectOf(cwd), cwd: cwd ?? null, machine: MACHINE, client: "codebuddy" }];
	if (type === "function_call") { const call = called(name, input); return event("tool", call.name, clip(call.input, MAX_TOOL)); }
	if (type !== "message" || (role !== "user" && role !== "assistant") || ADDED.some((mark) => providerData[mark]) || providerData.agent === "compact") return [];
	const text = (Array.isArray(content) ? content : []).map((b) => (typeof b?.text === "string" && !REMINDER.test(b.text) ? b.text : "")).filter(Boolean).join("\n").trim();
	if (!text || (role === "user" && isFromChannel(text))) return [];
	if (parent) return event("tool", "subagent", clip(text, MAX_REPLY));
	return role === "user" ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY));
}
