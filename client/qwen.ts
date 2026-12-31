/** Reads Qwen Code session files ($QWEN_RUNTIME_DIR/projects/<folder>/chats/<session>.jsonl), and those of its subagents (subagents/<session>/agent-*.jsonl beside chats). */
import { homedir } from "node:os";
import { join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const qwenDir = () => process.env.QWEN_HOME || join(homedir(), ".qwen");
export const qwenSessions = () => join(process.env.QWEN_RUNTIME_DIR || qwenDir(), "projects");
export const isQwenFile = (path: string) => /[\\/]projects[\\/][^\\/]+[\\/](?:chats|subagents[\\/][^\\/]+)[\\/][^\\/]+\.jsonl$/.test(path);

interface Part { text?: unknown; thought?: boolean; functionCall?: { name?: string; args?: unknown } }
interface Line {
	uuid?: string; sessionId?: string; timestamp?: string; type?: string; cwd?: string; isSidechain?: boolean;
	/** Missing from files of older versions. */
	provenance?: string; subtype?: string;
	message?: { parts?: Part[] };
	systemPayload?: { displayText?: unknown };
}
/** Lines of the type "user" that Qwen Code writes itself, such as the prompt of a scheduled task. */
const NOT_TYPED = ["cron", "notification", "goal_runtime"];
/** What our own hook, or another one, added to the prompt. */
const HOOK_CONTEXT = /<qwen:user-prompt-submit-context>[\s\S]*?<\/qwen:user-prompt-submit-context>/g;

/** Qwen Code reaches most MCP tools through its own tool `tool_call`, with the real name and input inside. */
function called({ name, args }: { name?: string; args?: unknown }): { name: string; args: unknown } {
	const inner = args as { name?: unknown; arguments?: unknown } | undefined;
	return name === "tool_call" && typeof inner?.name === "string" ? { name: inner.name, args: inner.arguments ?? {} } : { name: name ?? "unknown", args: args ?? {} };
}

/** One line of a session file -> its prompt, or its reply and tool calls. */
export function qwenEvents(raw: string): XmEvent[] {
	const { uuid, sessionId, timestamp, type, cwd, isSidechain, provenance, subtype, message, systemPayload } = JSON.parse(raw) as Line;
	if (!uuid || !sessionId || !timestamp || (type !== "user" && type !== "assistant")) return [];
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `qwen:${uuid}:${n}`, session_id: sessionId, ts: timestamp, kind, tool, text,
		project: projectOf(cwd), cwd: cwd ?? null, machine: MACHINE, client: "qwen" });
	const parts = Array.isArray(message?.parts) ? message.parts : [];
	const said = parts.map((p) => (typeof p.text === "string" && !p.thought ? p.text : "")).join("");
	const text = (type === "user" && typeof systemPayload?.displayText === "string" ? systemPayload.displayText : said).replace(HOOK_CONTEXT, "").trim();
	const spoken = (kind: "prompt" | "reply") => (!text ? [] : [isSidechain ? event(0, "tool", "subagent", clip(text, MAX_REPLY)) : event(0, kind, null, clip(text, kind === "prompt" ? MAX_PROMPT : MAX_REPLY))]);
	if (type === "user") return (provenance ?? "real_user") === "real_user" && !NOT_TYPED.includes(subtype ?? "") ? spoken("prompt") : [];
	return [...spoken("reply"), ...parts.flatMap((p) => (p.functionCall ? [called(p.functionCall)] : [])).map((call, i) => event(i + 1, "tool", call.name, clip(JSON.stringify(call.args), MAX_TOOL)))];
}
