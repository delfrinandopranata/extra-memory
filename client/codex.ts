/**
 * Reads session files of Codex CLI ($CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl) and of Open Interpreter, a fork of it
 * that writes the same files in its own folder ($INTERPRETER_HOME/sessions).
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { projectOf } from "./common";

export const codexSessions = () => join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
export const interpreterDir = () => process.env.INTERPRETER_HOME || join(homedir(), ".openinterpreter");
export const interpreterSessions = () => join(interpreterDir(), "sessions");
export const isCodexFile = (path: string) => /^rollout-.*\.jsonl$/.test(basename(path));

export interface CodexMeta { session: string; cwd: string | null; subagent: boolean; client: "codex" | "interpreter" }

/** The session's id and folder, from the file's first line. Null when that line is something else. */
export async function codexMeta(path: string): Promise<CodexMeta | null> {
	const head = await Bun.file(path).slice(0, 4 * 1024 * 1024).text();
	try {
		const line = JSON.parse(head.slice(0, head.indexOf("\n"))) as { type?: string; payload?: Record<string, unknown> };
		// The file's own id: a subagent's session_id can be its parent's.
		const id = line.payload?.id ?? line.payload?.session_id;
		if (line.type !== "session_meta" || typeof id !== "string") return null;
		const { cwd, source, thread_source } = line.payload!;
		return { session: id, client: path.startsWith(interpreterSessions() + sep) ? "interpreter" : "codex", cwd: typeof cwd === "string" ? cwd : null,
			subagent: thread_source === "subagent" || (typeof source === "object" && source !== null && "subagent" in source) };
	} catch { return null; }
}

/** Text that Codex adds as if the user had typed it. */
const HARNESS = /^\s*(?:# AGENTS\.md instructions|<(environment_context|user_instructions|INSTRUCTIONS|turn_aborted|skill|skills_instructions|subagent_notification|hook_context|hook_prompt)\b)/;

interface Item {
	type?: string; role?: string; content?: { type?: string; text?: string }[];
	name?: string; arguments?: unknown; input?: unknown; action?: unknown;
}

/** One line of a session file -> at most one event. Only response items count: other lines repeat them. */
export function codexEvents(raw: string, meta: CodexMeta): XmEvent[] {
	const line = JSON.parse(raw) as { timestamp?: string; type?: string; payload?: Item };
	const item = line.payload;
	if (line.type !== "response_item" || !item || !line.timestamp) return [];
	const event = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{
		// Lines have no id of their own. The same line in a synced copy gets the same one.
		uuid: `${meta.client}:${createHash("sha256").update(`${meta.session}\n${raw}`).digest("hex").slice(0, 40)}`,
		session_id: meta.session, ts: line.timestamp!, kind, tool, text, project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: meta.client }];
	if (item.type === "message" && (item.role === "user" || item.role === "assistant")) {
		const user = item.role === "user";
		const text = (item.content ?? []).filter((c) => (c?.type === "input_text" || c?.type === "output_text") && typeof c.text === "string")
			.map((c) => c.text!).filter((t) => !user || !HARNESS.test(t)).join("\n").trim();
		if (!text) return [];
		if (meta.subagent) return event("tool", "subagent", clip(text, MAX_REPLY));
		return user ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY));
	}
	if (item.type === "function_call" || item.type === "custom_tool_call" || item.type === "local_shell_call") {
		const input = item.arguments ?? item.input ?? item.action ?? {};
		return event("tool", item.name ?? "shell", clip(typeof input === "string" ? input : JSON.stringify(input), MAX_TOOL));
	}
	return [];
}
