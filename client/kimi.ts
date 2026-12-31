/** Reads Kimi Code session files ($KIMI_CODE_HOME/sessions/<folder>/<session>/agents/<agent>/wire.jsonl). */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

export const kimiDir = () => process.env.KIMI_CODE_HOME || join(homedir(), ".kimi-code");
export const kimiSessions = () => join(kimiDir(), "sessions");
const FILE = /[\\/]sessions[\\/][^\\/]+[\\/]([^\\/]+)[\\/]agents[\\/]([^\\/]+)[\\/]wire\.jsonl$/;
export const isKimiFile = (path: string) => FILE.test(path);

export interface KimiMeta { session: string; cwd: string | null; subagent: boolean }

/** The session's id, from the path, and its folder, from its state.json. Null while that file is not there. */
export async function kimiMeta(path: string): Promise<KimiMeta | null> {
	const [, session = "", agent] = path.match(FILE) ?? [];
	try {
		const { cwd } = await Bun.file(join(dirname(path), "..", "..", "state.json")).json() as { cwd?: unknown };
		return { session, cwd: typeof cwd === "string" ? cwd : null, subagent: agent !== "main" };
	} catch { return null; }
}

interface Part { type?: string; text?: unknown; meta?: { source?: string } }
interface Origin { kind?: string; name?: string; trigger?: string; skillName?: string; skillArgs?: string; pluginId?: string; commandName?: string; commandArgs?: string }
interface Line {
	type?: string; time?: number;
	message?: { id?: string; role?: string; content?: Part[]; origin?: Origin };
	event?: { type?: string; uuid?: string; part?: Part; name?: string; args?: unknown };
}

/** The text of a prompt, without what a hook added. */
export const kimiText = (parts: unknown): string => (Array.isArray(parts) ? parts as Part[] : [])
	.map((p) => (p?.type === "text" && typeof p.text === "string" && p.meta?.source !== "user prompt submit hook" ? p.text : "")).join("").trim();

/** What the person typed. Kimi Code writes its own notes as messages of the user too, with another origin. */
function typed(message: NonNullable<Line["message"]>, subagent: boolean): string {
	const { kind = "user", name, trigger, skillName, skillArgs, pluginId, commandName, commandArgs } = message.origin ?? {};
	if (kind === "user" || (subagent && kind === "system_trigger" && name === "subagent")) return kimiText(message.content);
	// The message holds the whole text of the skill or command.
	if (trigger !== "user-slash") return "";
	if (kind === "skill_activation") return `/${skillName} ${skillArgs ?? ""}`.trim();
	return kind === "plugin_command" ? `/${pluginId}:${commandName} ${commandArgs ?? ""}`.trim() : "";
}

/** One line of a session file -> its prompt, reply or tool call. A fork copies the lines with their ids, so it stores nothing twice. */
export function kimiEvents(raw: string, meta: KimiMeta): XmEvent[] {
	const { type, time, message, event } = JSON.parse(raw) as Line;
	if (typeof time !== "number") return [];
	const make = (id: string, kind: XmEvent["kind"], tool: string | null, text: string): XmEvent => ({
		uuid: `kimi:${id}`, session_id: meta.session, ts: new Date(time).toISOString(), kind, tool, text,
		project: projectOf(meta.cwd), cwd: meta.cwd, machine: MACHINE, client: "kimi" });
	const spoken = (id: string, kind: "prompt" | "reply", text: string) => (!text ? []
		: [meta.subagent ? make(id, "tool", "subagent", clip(text, MAX_REPLY)) : make(id, kind, null, clip(text, kind === "prompt" ? MAX_PROMPT : MAX_REPLY))]);
	if (type === "context.append_message" && message?.role === "user") return spoken(message.id ?? `${meta.session}:${time}`, "prompt", typed(message, meta.subagent));
	if (type !== "context.append_loop_event" || !event?.uuid) return [];
	if (event.type === "content.part") return spoken(event.uuid, "reply", kimiText([event.part]));
	return event.type === "tool.call" ? [make(event.uuid, "tool", event.name ?? "unknown", clip(JSON.stringify(event.args ?? {}), MAX_TOOL))] : [];
}
