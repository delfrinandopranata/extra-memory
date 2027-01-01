/**
 * Events of tools whose hooks hand over the text itself (Gemini CLI, Cursor, opencode, Kilo Code). They wait in a file until the API has them, so
 * nothing is lost while the host is asleep.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { projectOf, STATE_DIR, type ClientConfig } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, sendEvents, type XmEvent } from "./events";
import { countsFor, geminiCount, opencodeCount, type EventCount } from "./tokens";

export const OUTBOX = join(STATE_DIR, "outbox");

export interface GeminiTurn { session_id?: string; cwd?: string; timestamp?: string; prompt?: string; prompt_response?: string; transcript_path?: string }

interface GeminiMessage { id?: string; type?: string; timestamp?: string; content?: unknown; model?: unknown; tokens?: unknown; toolCalls?: { id?: string; name?: string; args?: unknown; timestamp?: string }[] }

/** When the last turn in a session file of Gemini CLI began, its tool calls, and the tokens of its answers. A message that grew is in the file again, as a whole. */
function lastTurn(transcript: string): { began: number | null; calls: NonNullable<GeminiMessage["toolCalls"]>; counts: EventCount[] } {
	let began: number | null = null, calls = new Map<string, NonNullable<GeminiMessage["toolCalls"]>[number]>(), counts = new Map<string, EventCount>();
	for (const line of transcript.split("\n")) {
		let message: GeminiMessage;
		try { message = JSON.parse(line); } catch { continue; }
		// The result of a tool call is a user message too, but not the start of a turn.
		const result = Array.isArray(message.content) && message.content.some((part) => part?.functionResponse);
		if (message.type === "user" && !result) { began = Date.parse(message.timestamp ?? "") || null; calls = new Map(); counts = new Map(); }
		const count = message.type === "gemini" && message.id ? geminiCount({ id: `gemini:${message.id}`, at: Date.parse(message.timestamp ?? ""), model: message.model }, message.tokens) : null;
		if (count) counts.set(count.uuid, count);
		for (const call of (message.type === "gemini" && message.toolCalls) || []) if (call.id) calls.set(call.id, call);
	}
	return { began, calls: [...calls.values()], counts: [...counts.values()] };
}

/** One finished turn of Gemini CLI -> its prompt, its tool calls and its reply. The calls come from the session file, if it can be read. */
export function geminiEvents(turn: GeminiTurn, transcript = ""): XmEvent[] {
	if (!turn.session_id) return [];
	const ended = Date.parse(turn.timestamp ?? "") || Date.now();
	const id = createHash("sha256").update(`${turn.session_id}\n${ended}\n${turn.prompt}`).digest("hex").slice(0, 40);
	const base = { session_id: turn.session_id, tool: null, project: projectOf(turn.cwd), cwd: turn.cwd ?? null, machine: MACHINE, client: "gemini" };
	// Gemini CLI puts the text of our own hooks before the prompt.
	const prompt = (turn.prompt ?? "").replace(/<hook_context>[\s\S]*?<\/hook_context>/g, "").trim();
	const reply = (turn.prompt_response ?? "").trim();
	const events: XmEvent[] = [];
	const { began, calls, counts } = lastTurn(transcript);
	// The hook itself only knows when the turn ended. One millisecond keeps the prompt before its reply.
	const start = began !== null && began < ended ? began : ended - 1;
	if (prompt) events.push({ ...base, uuid: `gemini:${id}:0`, ts: new Date(start).toISOString(), kind: "prompt", text: clip(prompt, MAX_PROMPT) });
	for (const call of calls) {
		const ts = Math.min(Math.max(Date.parse(call.timestamp ?? "") || start, start), ended);
		events.push({ ...base, uuid: `gemini:${turn.session_id}:${call.id}`.slice(0, 100), ts: new Date(ts).toISOString(), kind: "tool", tool: call.name ?? "unknown", text: clip(JSON.stringify(call.args ?? {}), MAX_TOOL) });
	}
	if (reply) events.push({ ...base, uuid: `gemini:${id}:1`, ts: new Date(ended).toISOString(), kind: "reply", text: clip(reply, MAX_REPLY) });
	counts.forEach(countsFor(events));
	return events;
}

export interface CursorInput { conversation_id?: string; generation_id?: string; workspace_roots?: string[]; hook_event_name?: string; prompt?: string; text?: string }

/** Cursor calls one hook with the prompt, and another with each reply. */
export function cursorEvents(input: CursorInput, now = Date.now()): XmEvent[] {
	const { conversation_id, generation_id, workspace_roots, hook_event_name } = input;
	const user = hook_event_name === "beforeSubmitPrompt";
	const text = ((user ? input.prompt : input.text) ?? "").trim();
	if (!conversation_id || !text || (!user && hook_event_name !== "afterAgentResponse")) return [];
	const cwd = workspace_roots?.[0];
	const id = createHash("sha256").update([conversation_id, generation_id ?? now, hook_event_name, text].join("\n")).digest("hex").slice(0, 40);
	return [{ uuid: `cursor:${id}`, session_id: conversation_id, ts: new Date(now).toISOString(), kind: user ? "prompt" : "reply", tool: null,
		text: clip(text, user ? MAX_PROMPT : MAX_REPLY), project: projectOf(cwd), cwd: cwd ?? null, machine: MACHINE, client: "cursor" }];
}

export interface OpencodeMessages {
	session_id?: string; parent_id?: string; cwd?: string;
	messages?: { info: { role: string; summary?: unknown; modelID?: unknown; tokens?: unknown; time: { created: number; completed?: number } }; parts: {
		id: string; type: string; text?: string; synthetic?: boolean; ignored?: boolean; time?: { start: number };
		tool?: string; state?: { input?: unknown; time?: { start: number } } }[] }[];
}

/** Messages of an opencode or Kilo Code session -> events. A subagent has a session of its own, which counts as part of its parent. */
export function opencodeEvents({ session_id, parent_id, cwd, messages = [] }: OpencodeMessages, client: "opencode" | "kilo" = "opencode"): XmEvent[] {
	if (!session_id) return [];
	const base = { session_id: parent_id ?? session_id, project: projectOf(cwd), cwd: cwd ?? null, machine: MACHINE, client };
	const eventsOf = (info: NonNullable<OpencodeMessages["messages"]>[number]["info"]) => (part: NonNullable<OpencodeMessages["messages"]>[number]["parts"][number]): XmEvent[] => {
		const event = (kind: XmEvent["kind"], tool: string | null, text: string): XmEvent[] => [{ ...base, uuid: `${client}:${part.id}`,
			ts: new Date(part.time?.start ?? part.state?.time?.start ?? info.time.created).toISOString(), kind, tool, text }];
		if (part.type === "tool") return event("tool", part.tool ?? "unknown", clip(JSON.stringify(part.state?.input ?? {}), MAX_TOOL));
		const text = part.type === "text" ? part.text?.trim() : "";
		// opencode marks the text that it adds itself, and a reply that sums up the session so far.
		if (!text || part.synthetic || part.ignored || (info.role === "assistant" && info.summary === true)) return [];
		if (parent_id) return event("tool", "subagent", clip(text, MAX_REPLY));
		return info.role === "user" ? event("prompt", null, clip(text, MAX_PROMPT)) : event("reply", null, clip(text, MAX_REPLY));
	};
	const events: XmEvent[] = [], count = countsFor(events);
	for (const { info, parts } of messages) {
		events.push(...parts.flatMap(eventsOf(info)));
		// A fork copies the messages with new ids, and keeps their times.
		if (info.role === "assistant" && info.time.completed) count(opencodeCount({ id: `${client}:${info.time.created}:${info.time.completed}`, at: info.time.created, model: info.modelID }, info.tokens));
	}
	return events;
}

export async function putInOutbox(events: XmEvent[], dir = OUTBOX): Promise<void> {
	if (events.length === 0) return;
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await writeFile(join(dir, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify(events), { mode: 0o600 });
}

/** Sends everything that waits. Throws on the first failure; what was not sent stays for the next time. */
export async function sendOutbox(config: ClientConfig, dir = OUTBOX): Promise<number> {
	let sent = 0;
	for (const name of (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json")).sort()) {
		const file = join(dir, name);
		// Another run may have sent this file in the meantime. A half-written one is left for later.
		const events = await Bun.file(file).json().catch(() => null) as XmEvent[] | null;
		if (!Array.isArray(events)) continue;
		const count = await sendEvents(config, events, true);
		await unlink(file).catch(() => {});
		sent += count;
	}
	return sent;
}
