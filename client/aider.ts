/**
 * Reads the chat history of Aider: one Markdown file in each project, to which every chat is added. What the user typed stands behind
 * "#### " and what Aider itself says behind "> ", both with two spaces at the end; the rest is the model's. Only the start of a chat has
 * a time there, so a prompt gets its own from the history of typed lines beside it.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { projectOf, STATE_DIR } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, MAX_TOOL, type XmEvent } from "./events";

const HISTORY = ".aider.chat.history.md", TYPED = ".aider.input.history";
export const aiderConfig = () => join(homedir(), ".aider.conf.yml");
export const isAiderFile = (path: string) => basename(path) === HISTORY;

/** The history of the project that this folder is in, or null. Aider keeps it at the top of the repository. */
export function aiderFileOf(cwd: string): string | null {
	for (let dir = cwd; ; dir = dirname(dir)) {
		if (existsSync(join(dir, HISTORY))) return join(dir, HISTORY);
		if (dir === dirname(dir)) return null;
	}
}

/** Aider keeps no list of its projects, so this is ours. */
const SEEN = join(STATE_DIR, "aider.json");
function seen(list: string): string[] {
	try { const files = JSON.parse(readFileSync(list, "utf8")) as unknown; return Array.isArray(files) ? files.filter((f) => typeof f === "string") : []; } catch { return []; }
}
/** The known histories that changed since then. */
export const aiderFiles = (since: number, list = SEEN) => seen(list).filter((file) => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1) >= since);
export async function rememberAider(file: string, list = SEEN): Promise<void> {
	const files = seen(list);
	if (files.includes(file)) return;
	await mkdir(dirname(list), { recursive: true });
	const tmp = `${list}.${process.pid}.tmp`;
	await writeFile(tmp, `${JSON.stringify([...files, file].sort())}\n`, { mode: 0o600 });
	await rename(tmp, list);
}

const START = /^# aider chat started at (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, USER = /^####(?: (.*?))? {2}$/, SAID = /^> ?(.*?) {2}$/;
/** Commands that send what follows them to the model. Aider then writes that down once more. */
const CHAT = /^\/(?:ask|code|architect|context|help)\s+([\s\S]+)$/, SHELL = /^(?:\/run\s+|!\s*)([\s\S]+)$/, GIT = /^\/(git\s+[\s\S]+)$/, COMMAND = /^\/[a-z-]+(?:\s|$)/;

interface Block { kind: "prompt" | "reply" | "said"; text: string }
interface Chat { started: string; blocks: Block[] }

/** The chats of a history file, each with what was typed, answered and said. */
function chatsOf(raw: string): Chat[] {
	const chats: Chat[] = [];
	let kind: Block["kind"] | null = null, lines: string[] = [];
	const close = () => {
		const text = lines.join("\n").trim();
		if (kind && text) chats.at(-1)?.blocks.push({ kind, text });
		kind = null;
		lines = [];
	};
	for (const line of raw.split(/\r?\n/)) {
		const started = START.exec(line), typed = USER.exec(line), said = SAID.exec(line);
		if (started) { close(); chats.push({ started: `${started[1]}T${started[2]}`, blocks: [] }); continue; }
		if (typed) {
			if (kind !== "prompt") { close(); kind = "prompt"; }
			lines.push(typed[1] ?? "");
			continue;
		}
		if (kind === "prompt") close();
		if (kind === "said") { // a message of more lines: only the last one ends in two spaces
			lines.push(line.trimEnd());
			if (/ {2}$/.test(line)) close();
		} else if (said) { close(); kind = "said"; lines = [said[1]]; close(); }
		else if (kind === null && line.startsWith("> ")) { kind = "said"; lines = [line.slice(2)]; }
		else if (kind !== null || line.trim()) { kind = "reply"; lines.push(line); }
	}
	// A last answer without its line end is still being written.
	if (kind === null || raw.endsWith("\n")) close();
	return chats;
}

/** When each line was typed. Aider writes times without a zone, in that of this machine. */
function typedLines(raw: string): { at: number; text: string }[] {
	return raw.split(/^# (?=\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/m).slice(1).flatMap((entry) => {
		const [time, ...rest] = entry.split("\n"), at = Date.parse(time.trim().replace(" ", "T").slice(0, 23));
		return Number.isNaN(at) ? [] : [{ at, text: (rest.find((line) => line.startsWith("+")) ?? "").slice(1).trim() }];
	});
}

const bare = (text: string) => text.replace(/[ \t]+$/gm, "");

/** Every event of a history file, oldest first. `typed` is the text of the file with the typed lines. */
export function aiderEvents(raw: string, typed: string, file: string): XmEvent[] {
	const cwd = dirname(file), times = typedLines(typed), chats = chatsOf(raw), same = new Map<string, number>();
	let next = 0;
	return chats.flatMap(({ started, blocks }, i) => {
		const nth = same.get(started) ?? 0, start = Date.parse(started), end = Date.parse(chats[i + 1]?.started ?? "") || Infinity;
		same.set(started, nth + 1);
		const id = `aider-${createHash("sha256").update(`${file}\0${started}\0${nth}`).digest("hex").slice(0, 16)}`;
		const events: XmEvent[] = [];
		let last = start - 1, asked = "", answer = "";
		const add = (kind: XmEvent["kind"], tool: string | null, text: string, at = last + 1) => {
			last = Math.max(at, last + 1);
			events.push({ uuid: `${id}:${events.length}`, session_id: id, ts: new Date(last).toISOString(), kind, tool, text, project: projectOf(cwd), cwd, machine: MACHINE, client: "aider" });
		};
		for (const { kind, text } of blocks) {
			if (kind === "reply") { add("reply", null, clip(text, MAX_REPLY)); answer = text; continue; }
			if (kind === "said") {
				const edited = text.match(/^Applied edit to (.+)$/)?.[1], ran = text.match(/^Running ([\s\S]+)$/)?.[1];
				if (edited) add("tool", "edit", clip(JSON.stringify({ path: edited }), MAX_TOOL));
				else if (ran) add("tool", "bash", clip(JSON.stringify({ command: ran }), MAX_TOOL));
				continue;
			}
			// Written down again: the text of the command before it, or the plan that the architect gives to the editor.
			const again = text === asked || bare(text) === bare(answer);
			asked = answer = "";
			if (again || text === "<blank>") continue;
			const first = text.split("\n")[0].trim(), at = times.findIndex((t, n) => n >= next && t.at >= start && t.at < end && t.text === first);
			if (at >= 0) next = at + 1;
			const when = at >= 0 ? times[at].at : undefined, command = (SHELL.exec(text) ?? GIT.exec(text))?.[1], chat = CHAT.exec(text)?.[1].trim();
			if (command) add("tool", "bash", clip(JSON.stringify({ command }), MAX_TOOL), when);
			else if (chat || !COMMAND.test(text)) add("prompt", null, clip(chat ?? text, MAX_PROMPT), when);
			if (chat) asked = chat;
		}
		return events;
	});
}

export const readAider = (file: string): XmEvent[] => {
	let typed = "";
	try { typed = readFileSync(join(dirname(file), TYPED), "utf8"); } catch { /* the chat alone is enough */ }
	return aiderEvents(readFileSync(file, "utf8"), typed, file);
};
