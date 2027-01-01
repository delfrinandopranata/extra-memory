/**
 * Reads the sessions of Nanocoder (<data folder>/nanocoder/sessions/<id>.json). Nanocoder writes the whole file again within 30 seconds of a
 * change and when it closes, and its messages have no time, so they get that of the save in which they are first seen. To shorten a session
 * it replaces old messages by a summary, so an event is known by what it follows and not by its place.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

/** As Nanocoder chooses them on each system. */
export const nanocoderDir = (home = homedir()) => process.env.NANOCODER_CONFIG_DIR
	|| join(process.platform === "darwin" ? join(home, "Library", "Preferences") : process.env.XDG_CONFIG_HOME || join(home, ".config"), "nanocoder");
export const nanocoderSettings = () => join(nanocoderDir(), "agents.config.json");

export function nanocoderSessions(home = homedir()): string {
	try {
		const named = (JSON.parse(readFileSync(nanocoderSettings(), "utf8")) as { nanocoder?: { sessions?: { directory?: unknown } } }).nanocoder?.sessions?.directory;
		if (typeof named === "string" && named) return named.replace(/^~(?=\/|$)/, home);
	} catch { /* no settings yet */ }
	const data = process.env.NANOCODER_DATA_DIR || join(process.env.XDG_DATA_HOME || (process.platform === "darwin" ? join(home, "Library", "Application Support") : join(home, ".local", "share")), "nanocoder");
	return join(data, "sessions");
}

const mtime = (path: string) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}\.json$/i;

/** The sessions that were saved since `since`. */
export function nanocoderFiles(since: number, dir = nanocoderSessions()): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((name) => ID.test(name)).map((name) => join(dir, name)).filter((file) => mtime(file) >= since);
}
export const isNanocoderFile = (path: string, dir = nanocoderSessions()) => path.startsWith(`${dir}/`) && ID.test(basename(path));

/** When Nanocoder last saved a session, or null. */
export const nanocoderChanged = (dir = nanocoderSessions()): number | null => Math.max(0, ...nanocoderFiles(0, dir).map(mtime)) || null;

/** The saved session in which a hook runs. A hook gets another id than the file, and each prompt in the file begins with it. */
export function nanocoderSession(hookId: string, dir = nanocoderSessions()): string | null {
	if (existsSync(join(dir, `${hookId}.json`))) return hookId; // a session that was opened again
	const newest = nanocoderFiles(0, dir).sort((a, b) => mtime(b) - mtime(a)).slice(0, 3);
	const file = hookId && newest.find((path) => { try { return readFileSync(path, "utf8").includes(`"${hookId}-prompt-`); } catch { return false; } });
	return file ? basename(file, ".json") : null;
}

interface Message {
	role?: string; id?: string; content?: unknown; synthetic?: boolean; displayOnly?: boolean; compacted?: unknown; compactionSummary?: boolean;
	tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[];
}
interface Session { id?: string; parentId?: string; createdAt?: string; workingDirectory?: string; messages?: Message[] }

/** What Nanocoder writes as if the user had typed it. */
const GENERATED = /^(?:<conversation-summary>|<external_content source="compaction">|<nanocoder-internal-walkthrough>|The (?:implementation plan below|plan above) is approved\. Proceed with|Automatic diagnostics after the recent edits|Context has been compacted\. Please continue|Your final answer did not validate against)/;
const SHELL = /^Bash command output:\n```\n\$ ([^\n]*)/;

/** What the user typed, without what hooks, the editor and Nanocoder add to it. */
export function nanocoderText(content: string): string {
	let text = content.replace(/^<hook-context>\n[\s\S]*?\n<\/hook-context>\s*/, "").trimEnd();
	for (let at; text.endsWith("</turn-context>") && (at = text.lastIndexOf("<turn-context>\n")) >= 0;) text = text.slice(0, at).trimEnd();
	return text.replace(/^\[Active file: [^\]]+\]\r?\n\r?\n/, "").trim();
}

/** Every event of a session, oldest first. Those that are stored already keep the time that they have. */
export function nanocoderEvents(raw: string, savedMs: number): XmEvent[] {
	const session = JSON.parse(raw) as Session;
	if (!session.id || !Array.isArray(session.messages)) return [];
	const cwd = session.workingDirectory ?? null, base = { session_id: session.id, project: projectOf(cwd), cwd, machine: MACHINE, client: "nanocoder" };
	// A session that split off another one begins with the same messages.
	const scope = session.parentId ?? session.id, seen = new Map<string, number>();
	const key = (...parts: string[]) => {
		const hash = createHash("sha256").update([scope, ...parts].join("\0")).digest("hex").slice(0, 24), n = seen.get(hash) ?? 0;
		seen.set(hash, n + 1);
		return `nanocoder:${hash}${n ? `:${n}` : ""}`;
	};
	const events: Omit<XmEvent, "ts">[] = [];
	const add = (uuid: string, kind: XmEvent["kind"], tool: string | null, text: string) => { events.push({ ...base, uuid, kind, tool, text }); };
	let after = ""; // the last message or tool call that has an id of its own
	for (const m of session.messages) {
		const content = typeof m.content === "string" ? m.content : "";
		if (m.synthetic || m.displayOnly || m.compactionSummary) continue;
		if (m.role === "user") {
			if (m.id) after = m.id;
			if (GENERATED.test(content)) continue;
			const text = nanocoderText(content), shell = SHELL.exec(text)?.[1];
			// Without an id, a shortened text would look like a new one.
			if (!text || (m.compacted && !m.id)) continue;
			const uuid = m.id ? key("id", m.id) : key("prompt", after, text);
			if (shell === undefined) add(uuid, "prompt", null, clip(text, MAX_PROMPT));
			else add(uuid, "tool", "execute_bash", clip(JSON.stringify({ command: shell }), MAX_TOOL));
		} else if (m.role === "assistant") {
			const calls = (m.tool_calls ?? []).map((call) => ({ name: call.function?.name || "unknown", text: JSON.stringify(call.function?.arguments ?? {}), id: call.id ?? "" }));
			const text = content.trim();
			if (text && !m.compacted) add(key("reply", calls[0]?.id || after, text), "reply", null, clip(text, MAX_REPLY));
			for (const call of calls) {
				add(key("tool", call.id || after, call.name), "tool", call.name, clip(call.text, MAX_TOOL));
				if (call.id) after = call.id;
			}
		}
	}
	// One millisecond apart, so that they keep their order.
	const start = Date.parse(session.createdAt ?? "") || savedMs, from = savedMs - events.length;
	return events.map((event, i) => ({ ...event, ts: new Date(i === 0 && !session.messages![0]!.compactionSummary ? Math.min(start, from) : from + i).toISOString() }));
}
