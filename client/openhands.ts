/**
 * Reads the conversations of the OpenHands CLI (~/.openhands/conversations/<id>). A conversation is a folder with one JSON file
 * per event, numbered in order, and never changed later. The conversations of its subagents lie in the folder `subagents`.
 */
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { TokenCount } from "../server/event";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { openhandsTokens } from "./tokens";

/** The CLI looks for the user's hooks only here, whatever its other folders are. */
export const openhandsHooks = () => join(homedir(), ".openhands", "hooks.json");
export const openhandsDir = () => process.env.OPENHANDS_PERSISTENCE_DIR || join(homedir(), ".openhands");
const conversations = () => process.env.OPENHANDS_CONVERSATIONS_DIR || join(openhandsDir(), "conversations");
/** The folder of a conversation, from the id that its hooks get. */
export const openhandsConversation = (id: string) => join(conversations(), id.replaceAll("-", ""));
export const isOpenhandsDir = (path: string) => /[\\/][0-9a-f]{32}$/.test(path);

/** The conversations with an event since `since`, those of subagents included. */
export async function* openhandsSessions(since: number, root = conversations()): AsyncGenerator<string> {
	for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
		const dir = join(root, entry.name);
		if (!entry.isDirectory() || !isOpenhandsDir(dir)) continue;
		if (((await stat(join(dir, "events")).catch(() => null))?.mtimeMs ?? -1) >= since) yield dir;
		yield* openhandsSessions(since, join(dir, "subagents"));
	}
}

interface Block { type?: string; text?: unknown }
interface Entry {
	id?: string; timestamp?: string; source?: string; kind?: string; llm_message?: { content?: Block[] };
	thought?: Block[]; tool_name?: string; tool_call?: { arguments?: string };
}
export interface OpenhandsMeta { session_id: string; cwd: string | null; sub: boolean }

/** Which session a folder belongs to: a subagent's work is part of the conversation that the person sees. */
export async function openhandsMeta(dir: string): Promise<OpenhandsMeta> {
	const top = dir.split(/[\\/]subagents[\\/]/)[0]!;
	const state = await Bun.file(join(dir, "base_state.json")).json().catch(() => ({})) as { workspace?: { working_dir?: unknown } };
	const cwd = state.workspace?.working_dir;
	return { session_id: basename(top).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"), cwd: typeof cwd === "string" ? cwd : null, sub: top !== dir };
}

const textOf = (blocks: Block[] = []) => blocks.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n").trim();

/** One saved event -> what was asked, said and done. The text that hooks and skills add to a prompt is kept apart from it, and left out. */
export function openhandsEvents(entry: Entry, { session_id, cwd, sub }: OpenhandsMeta): XmEvent[] {
	const at = new Date(entry.timestamp ?? NaN); // local time without a zone
	if (!entry.id || Number.isNaN(at.getTime())) return [];
	const event = (part: string, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `openhands:${entry.id}${part}`, session_id, ts: at.toISOString(), kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "openhands" });
	const said = (text: string): XmEvent[] => (!text ? [] : [sub ? event("", "tool", "subagent", clip(text, MAX_REPLY)) : event("", "reply", null, clip(text, MAX_REPLY))]);
	if (entry.kind === "MessageEvent") {
		const text = textOf(entry.llm_message?.content);
		if (entry.source === "agent" || (sub && entry.source === "user")) return said(text);
		return entry.source === "user" && text ? [event("", "prompt", null, clip(text, MAX_PROMPT))] : [];
	}
	if (entry.kind !== "ActionEvent" || entry.source !== "agent") return [];
	const tool = entry.tool_name ?? "unknown", thought = said(textOf(entry.thought));
	if (tool === "think") return thought;
	let args: unknown = entry.tool_call?.arguments ?? "";
	try { args = JSON.parse(String(args)); } catch { /* kept as it is */ }
	if (typeof args !== "object" || args === null) return [...thought, event(":tool", "tool", tool, clip(String(args), MAX_TOOL))];
	const { security_risk: _, summary: __, ...input } = args as Record<string, unknown>; // OpenHands adds these to every tool
	// The last answer of many models is a call of this tool.
	if (tool === "finish" && typeof input.message === "string") return said([textOf(entry.thought), input.message.trim()].filter(Boolean).join("\n"));
	return [...thought, event(":tool", "tool", tool === "file_editor" && input.command === "view" ? "view" : tool, clip(JSON.stringify(input), MAX_TOOL))];
}

const eventFiles = async (dir: string) => (await readdir(join(dir, "events")).catch(() => [])).filter((name) => /^event-\d+-.*\.json$/.test(name)).sort((a, b) => numberOf(a) - numberOf(b));
const numberOf = (name: string) => Number(name.slice(6, name.indexOf("-", 6)));

/** The events from number `from` on, and the number to go on with. A last file that is still being written waits for the next time. */
export async function openhandsNew(dir: string, from: number): Promise<{ events: XmEvent[]; next: number }> {
	const meta = await openhandsMeta(dir), files = (await eventFiles(dir)).filter((name) => numberOf(name) >= from), events: XmEvent[] = [];
	let next = from;
	for (const [i, name] of files.entries()) {
		try { events.push(...openhandsEvents(await Bun.file(join(dir, "events", name)).json() as Entry, meta)); } catch { if (i === files.length - 1) break; }
		next = numberOf(name) + 1;
	}
	return { events, next };
}

/** What the conversation took so far. That of a subagent is part of the sums of the conversation that started it. */
export async function openhandsCounts(dir: string): Promise<TokenCount[]> {
	const { session_id, sub } = await openhandsMeta(dir), file = Bun.file(join(dir, "base_state.json"));
	if (sub) return [];
	try { return openhandsTokens(await file.text(), session_id, file.lastModified); } catch { return []; } // being written
}

/** True until the person's first prompt is saved, which happens after the hooks of that prompt. */
export async function isFirstPrompt(id: string): Promise<boolean> {
	const dir = openhandsConversation(id);
	if (!isOpenhandsDir(dir) || !existsSync(dir)) return true;
	for (const name of (await eventFiles(dir)).slice(0, 20)) {
		const entry = await Bun.file(join(dir, "events", name)).json().catch(() => ({})) as Entry;
		if (entry.kind === "MessageEvent" && entry.source === "user") return false;
	}
	return true;
}
