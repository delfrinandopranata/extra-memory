/**
 * Reads the conversations that Letta Code keeps on this machine (~/.letta/lc-local-backend/conversations/<name>/messages.jsonl), whose
 * lines have the form of Pi's. Conversations in Letta Cloud have no file: the mod passes on what they say.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const lettaDir = () => process.env.LETTA_CONFIG_DIR || join(homedir(), ".letta");
const backend = () => process.env.LETTA_LOCAL_BACKEND_DIR || join(lettaDir(), "lc-local-backend");
export const lettaSessions = () => join(backend(), "conversations");
/** Where `install` puts the mod. */
export const lettaMod = () => join(process.env.LETTA_MODS_DIR || join(lettaDir(), "mods"), "extra-memory.js");
const FILE = /[\\/]conversations[\\/][\w-]+[\\/]messages\.jsonl$/;
export const isLettaFile = (path: string) => FILE.test(path);

/** Letta numbers the conversations of a machine (local-conv-3), so two machines have the same ids: the agent tells them apart. The first one of each agent is called "default". */
export const lettaId = (conversation: string, agent: string) =>
	conversation === "default" ? agent : conversation.startsWith("local-conv-") ? `${conversation}-${agent.replace(/^agent-(local-)?/, "").slice(0, 8)}` : conversation;
/** The arguments that open it in Letta again. */
export const lettaResume = (id: string) => (id.startsWith("agent-") ? ["--agent", id, "--conv", "default"] : ["--conv", id.replace(/^(local-conv-\d+)-[0-9a-z]+$/, "$1")]);

const name = (key: string) => Buffer.from(key).toString("base64url");
/** The file of a conversation on this machine. */
export const lettaFile = (conversation: string, agent: string) => join(lettaSessions(), name(conversation === "default" ? `default:${agent}` : `conversation:${conversation}`), "messages.jsonl");

export interface LettaMeta { session: string; agent: string; cwd: string | null; /** Its text comes from the agent that started it, and a fork repeats the whole conversation. */ sub: boolean }

/** Null when a file is not complete yet. */
export async function lettaMeta(path: string): Promise<LettaMeta | null> {
	const head = await Bun.file(path).slice(0, 64 * 1024).text().catch(() => "");
	try {
		const { type, cwd } = JSON.parse(head.slice(0, head.indexOf("\n"))) as { type?: string; cwd?: unknown };
		const { id, agent_id: agent, is_subagent } = await Bun.file(join(dirname(path), "conversation.json")).json() as { id?: unknown; agent_id?: unknown; is_subagent?: boolean };
		if (type !== "session" || typeof id !== "string" || typeof agent !== "string") return null;
		const { tags } = await Bun.file(join(dirname(dirname(dirname(path))), "agents", `${name(agent)}.json`)).json().catch(() => ({})) as { tags?: string[] };
		return { session: lettaId(id, agent), agent, cwd: typeof cwd === "string" ? cwd : null, sub: is_subagent === true || (Array.isArray(tags) && tags.includes("role:subagent")) };
	} catch { return null; }
}

interface Block { type?: string; text?: unknown; name?: string; arguments?: unknown }
const textOf = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? (content as (Block | string)[]).map((b) => (typeof b === "string" ? b : b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n") : "");
/** What the person typed: Letta puts its own reminders and notices in the same message. */
export const lettaTyped = (content: unknown) => textOf(content).replace(/<(system-reminder|task-notification)>[\s\S]*?<\/\1>/g, "").trim();
/** A message from Slack, Telegram and the like. An answer goes to whoever is there. */
export const isFromLettaChannel = (content: unknown) => /<channel-notification\s/.test(textOf(content));

type Base = Pick<XmEvent, "session_id" | "ts" | "project" | "cwd" | "machine" | "client">;
const base = (session_id: string, at: number, cwd: string | null): Base => ({ session_id, ts: new Date(at).toISOString(), project: projectOf(cwd), cwd, machine: MACHINE, client: "letta" });

/** One line of a conversation's file. */
export function lettaEvents(raw: string, meta: LettaMeta): XmEvent[] {
	const { type, timestamp, message } = JSON.parse(raw) as { type?: string; timestamp?: string; message?: { role?: string; content?: unknown } };
	const at = Date.parse(timestamp ?? ""), role = message?.role;
	if (meta.sub || type !== "message" || Number.isNaN(at) || (role !== "user" && role !== "assistant")) return [];
	const text = role === "user" ? lettaTyped(message!.content) : textOf(message!.content).trim();
	// A fork copies the messages under new ids, but keeps their times.
	const event = (n: number, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent =>
		({ uuid: `letta:${meta.agent}:${at}:${role![0]}${n}`, ...base(meta.session, at, meta.cwd), kind, tool, text });
	if (role === "user") return text ? [event(0, "prompt", null, clip(text, MAX_PROMPT))] : [];
	return [...(text ? [event(0, "reply", null, clip(text, MAX_REPLY))] : []),
		...(Array.isArray(message!.content) ? message!.content as Block[] : []).filter((b) => b?.type === "toolCall")
			.map((b, i) => event(i + 1, "tool", b.name ?? "unknown", clip(JSON.stringify(b.arguments ?? {}), MAX_TOOL)))];
}

export interface LettaTurn { conversation_id?: string | null; agent_id?: string | null; messages?: unknown }
interface CloudMessage { id?: string; date?: string; message_type?: string; content?: unknown; tool_call?: ToolCall; tool_calls?: ToolCall[] | null }
interface ToolCall { tool_call_id?: string; name?: string; arguments?: unknown }

/** The latest messages of a conversation in Letta Cloud, as its API gives them. */
export function lettaCloudEvents({ conversation_id, agent_id, messages }: LettaTurn, cwd: string | null): XmEvent[] {
	if (!conversation_id || !agent_id || !Array.isArray(messages)) return [];
	return (messages as CloudMessage[]).flatMap((m): XmEvent[] => {
		const at = Date.parse(m?.date ?? "");
		if (!m?.id || Number.isNaN(at)) return [];
		const event = (key: string, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent =>
			({ uuid: `letta:${m.id}:${key}`.slice(0, 100), ...base(lettaId(conversation_id, agent_id), at, cwd), kind, tool, text });
		if (m.message_type === "user_message") { const text = lettaTyped(m.content); return text ? [event("0", "prompt", null, clip(text, MAX_PROMPT))] : []; }
		if (m.message_type === "assistant_message") { const text = textOf(m.content).trim(); return text ? [event("0", "reply", null, clip(text, MAX_REPLY))] : []; }
		if (m.message_type !== "tool_call_message" && m.message_type !== "approval_request_message") return [];
		return (m.tool_calls?.length ? m.tool_calls : m.tool_call ? [m.tool_call] : []).map((call, i) =>
			event(`t${i}`, "tool", call.name ?? "unknown", clip(typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}), MAX_TOOL)));
	});
}
