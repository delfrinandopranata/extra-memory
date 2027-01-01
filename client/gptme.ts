/**
 * Reads the chats of gptme (<data folder>/gptme/logs/<name>/conversation.jsonl), from its terminal, its web interface and its one-off runs.
 * A message has a time but no id. gptme keeps a tool call as text inside the answer, in one of three forms.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";
import { countsFor, gptmeCount } from "./tokens";

/** Also on a Mac. */
export const gptmeDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "gptme");
export const gptmeConfig = () => join(gptmeDir(), "config.toml");
/** A Python package, so its name has no hyphen. */
export const gptmePluginDir = () => join(gptmeDir(), "plugins", "extra_memory");
export const gptmePlugin = () => join(gptmePluginDir(), "hooks", "__init__.py");
export function gptmeLogs(home = homedir()): string {
	if (process.env.GPTME_LOGS_HOME) return process.env.GPTME_LOGS_HOME.replace(/^~(?=\/|$)/, home);
	const shared = join(home, ".local", "share", "gptme");
	return join(process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, "gptme") : process.platform === "darwin" && !existsSync(shared) ? join(home, "Library", "Application Support", "gptme") : shared, "logs");
}

export const isGptmeFile = (path: string) => basename(path) === "conversation.jsonl";

/** The chats that changed since then. */
export function gptmeFiles(since: number, dir = gptmeLogs()): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).map((name) => join(dir, name, "conversation.jsonl")).filter((file) => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since);
}

interface Message { role?: string; content?: unknown; timestamp?: string; metadata?: Record<string, unknown> | null }
type Part = { text: string } | { tool: string; input: string };

const TOOLS = new Set(["append", "browser", "choice", "chats", "computer", "gh", "hashline_edit", "ipython", "mcp", "memory", "morph", "patch", "patch_many", "py", "python", "rag", "read", "save", "screenshot", "shell", "subagent", "tmux", "todo", "todowrite", "vision", "watch"]);
const SILENT = new Set(["vent", "yield"]); // not work

/** What a call in text form would be as fields. */
function inputOf(tool: string, args: string, content: string): string {
	if (tool === "shell" || tool === "tmux") return JSON.stringify({ command: content.trim() });
	if (["save", "append", "patch", "morph", "hashline_edit"].includes(tool)) return JSON.stringify({ path: args, [tool === "patch" ? "patch" : "content"]: content });
	if (tool === "read") return JSON.stringify({ path: args || content.trim() });
	if (/^(ipython|py|python)$/.test(tool)) return JSON.stringify({ code: content });
	return JSON.stringify({ ...(args ? { args } : {}), content });
}

/** Where the JSON object that starts there ends, or -1. */
function jsonEnd(text: string, from: number): number {
	let depth = 0, quoted = false;
	for (let i = from; i < text.length; i++) {
		const c = text[i];
		if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; }
		else if (c === '"') quoted = true;
		else if (c === "{") depth++;
		else if (c === "}" && --depth === 0) return i + 1;
	}
	return -1;
}

/** What a model says when it ends its task. */
function answerOf(input: string): string {
	try { return Object.values(JSON.parse(input) as Record<string, unknown>).filter((v) => typeof v === "string").join("\n").trim(); } catch { return ""; }
}

/** An answer in its texts and tool calls, in order. */
export function gptmeParts(answer: string): Part[] {
	const text = answer.replace(/<(think|thinking)>[\s\S]*?(<\/\1>|$)\s*/g, "").replace(/<!-- think-sig:[\s\S]*?-->\s*/g, "");
	const parts: Part[] = [];
	let from = 0;
	const add = (start: number, end: number, tool: string, input: string) => {
		const before = text.slice(from, start).trim();
		if (before) parts.push({ text: before });
		if (tool === "complete") { const answer = answerOf(input); if (answer) parts.push({ text: answer }); } // the end of a task, with what came out of it
		else if (!SILENT.has(tool)) parts.push({ tool, input });
		from = end;
	};
	const opener = /^(`{3,})([^\s`]*)[ \t]*([^\n]*)\n|^@([^\r\n(]+)\([\w\-:.]+\):\s*(?=\{)|<tool-use>\s*<([\w.-]+)([^>]*)>\n?([\s\S]*?)\n?<\/\5>\s*<\/tool-use>/gm;
	for (let m = opener.exec(text); m; m = opener.exec(text)) {
		if (m[4] !== undefined) {
			const end = jsonEnd(text, opener.lastIndex);
			if (end < 0) break;
			add(m.index, end, m[4].trim(), text.slice(opener.lastIndex, end));
			opener.lastIndex = end;
		} else if (m[5] !== undefined) {
			add(m.index, opener.lastIndex, m[5].toLowerCase(), inputOf(m[5].toLowerCase(), /args="([^"]*)"/.exec(m[6])?.[1] ?? "", m[7]));
		} else {
			// A file that is written can hold blocks of its own.
			const fence = /^(`{3,})([^\s`]*)[^\n]*$/gm;
			fence.lastIndex = opener.lastIndex;
			let depth = 1, close = fence.exec(text);
			for (; close; close = fence.exec(text)) {
				if (close[2]) depth++;
				else if (--depth === 0 || close[1].length > 3 && close[1].length === m[1].length) break;
			}
			const start = opener.lastIndex, end = close ? fence.lastIndex : text.length;
			if (TOOLS.has(m[2]) || SILENT.has(m[2]) || m[2] === "complete") add(m.index, end, m[2], inputOf(m[2], m[3].trim(), text.slice(start, close ? Math.max(start, close.index - 1) : end)));
			opener.lastIndex = end;
		}
	}
	const rest = text.slice(from).trim();
	if (rest) parts.push({ text: rest });
	return parts;
}

const readToml = (file: string): Record<string, unknown> => { try { return Bun.TOML.parse(readFileSync(file, "utf8")) as Record<string, unknown>; } catch { return {}; } };
const workspaceOf = (dir: string) => { const { workspace } = (readToml(join(dir, "config.toml")).chat ?? {}) as { workspace?: unknown }; return typeof workspace === "string" && workspace ? workspace : null; };

/** The chat in which a subagent works, and since when. */
function parentOf(dir: string): { dir: string; since: number } | null {
	try {
		const meta = JSON.parse(readFileSync(join(dir, "subagent-meta.json"), "utf8")) as { parent_logdir?: unknown; started_at?: unknown };
		return typeof meta.parent_logdir === "string" ? { dir: meta.parent_logdir, since: Number(meta.started_at) * 1000 || 0 } : null;
	} catch { return null; }
}
export const isGptmeSubagent = (file: string) => parentOf(dirname(file)) !== null;

/** Every event of a chat, oldest first. A chat that was copied from another begins with the same messages, which keep their ids. */
export function gptmeEvents(file: string, raw = readFileSync(file, "utf8")): XmEvent[] {
	const dir = dirname(file), sub = parentOf(dir);
	let top = dir;
	for (let up = sub, n = 0; up && n < 20; up = parentOf(top), n++) top = up.dir;
	const cwd = workspaceOf(top) ?? workspaceOf(dir), base = { session_id: basename(top), project: projectOf(cwd), cwd, machine: MACHINE, client: "gptme" };
	const events: XmEvent[] = [], count = countsFor(events);
	for (const line of raw.split("\n")) {
		let m: Message;
		try { m = JSON.parse(line) as Message; } catch { continue; } // the last line can be half written
		const at = Date.parse(m.timestamp ?? "");
		if (typeof m.content !== "string" || Number.isNaN(at) || (sub && at < sub.since - 1000)) continue;
		const hash = createHash("sha256").update([m.timestamp, m.role, m.content].join("\0")).digest("hex").slice(0, 24);
		const add = (n: number, kind: XmEvent["kind"], tool: string | null, text: string) => { events.push({ ...base, uuid: `gptme:${hash}:${n}`, ts: new Date(at + n).toISOString(), kind, tool, text }); };
		if (m.role === "user") {
			// gptme also speaks to the model as the user.
			if (sub || m.metadata?.harness_nudge || m.metadata?.context_only || m.metadata?.compaction_checkpoint_view || /^\s*<system>/.test(m.content) || !m.content.trim()) continue;
			add(0, "prompt", null, clip(m.content.trim(), MAX_PROMPT));
		} else if (m.role === "assistant") {
			for (const [n, part] of gptmeParts(m.content).entries()) {
				if ("tool" in part) add(n, "tool", part.tool, clip(part.input, MAX_TOOL));
				else if (sub) add(n, "tool", "subagent", clip(part.text, MAX_REPLY));
				else add(n, "reply", null, clip(part.text, MAX_REPLY));
			}
			count(gptmeCount({ id: `gptme:${hash}`, at, model: m.metadata?.served_model ?? m.metadata?.model }, m.metadata?.usage));
		}
	}
	return events;
}
