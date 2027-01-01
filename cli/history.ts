/** Which past sessions changed or read a file, which files changed, which shell commands ran, which web addresses were there, and which sessions changed the same files. */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { changedLine } from "../client/hook";
import { fileDiff } from "./changes";
import { InputError, OldMemoryError, UsageError } from "./usage";

interface Found { session_id: string; project: string; machine: string; client: string | null; last_ts: string; calls: number; changes: number; event: string; first_prompt: string | null }

/** The path from the root of the Git repository, which is the same on every machine. Outside a repository: as given, or from the home folder. */
export function pathInRepository(given: string, cwd = process.cwd(), home = homedir()): string {
	const full = resolve(cwd, given);
	for (let dir = dirname(full); ; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return relative(dir, full);
		if (dir === dirname(dir)) break;
	}
	if (!isAbsolute(given) && !given.split(/[/\\]/).includes("..")) return given;
	const fromHome = relative(home, full);
	return fromHome.startsWith("..") || isAbsolute(fromHome) ? full : fromHome;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A memory from before 2.168.0 passes over the tag, and would show the work of every session. */
export function checkTag(tag: string | undefined, data: { tag?: string }): void {
	if (tag?.trim() && !data.tag) throw new OldMemoryError();
}

/** Where nothing was found, and where to look next. */
export function looked(data: { project: string | null; session?: string | null; tag?: string }): string {
	const tagged = data.tag ? ` with the tag #${data.tag}` : "";
	return data.session ? `session ${data.session}${tagged}` : data.project === null ? `any project${tagged}` : `project ${data.project}${tagged}. Look in every project with --project '*'`;
}

export async function fileHistory(config: ClientConfig, given: string, filter: Record<string, string | undefined>, diff = false) {
	if (!basename(given.trim())) throw new UsageError("give the path of a file, such as src/main.ts");
	const path = pathInRepository(given.trim());
	const query = new URLSearchParams(Object.entries({ path, ...filter }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ path: string; project: string | null; tag?: string; truncated: boolean; sessions: Found[] }>(config, `/x/file?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.sessions.length === 0) {
		return { data, text: `No session ${filter.changed ? "changed" : "changed or read"} ${data.path} in ${looked(data)}.` };
	}
	const lineOf = (s: Found) => {
		const prompt = (s.first_prompt ?? "").replace(/\s+/g, " ").trim();
		const did = s.changes > 0 ? `changed it ${count(s.changes, "time")}` : `named it in ${count(s.calls, "call")}`;
		return `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.machine}${s.client ? ` (${s.client})` : ""}  ${s.project}  ${did}\n  ${prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}\n  session ${s.session_id}\n  event ${s.event}`;
	};
	if (diff) {
		const { sessions, text } = await fileDiff(config, data.path, data.sessions, lineOf);
		return { data: { ...data, sessions }, text };
	}
	const lines = data.sessions.map(lineOf);
	if (data.truncated) lines.push("Only the newest 2,000 calls that name this file were counted. Use --until to see older ones.");
	return { data, text: lines.join("\n") };
}

interface Changed { path: string; project: string; changes: number; sessions: number; last_ts: string; session_id: string; event: string }

/** The files that were changed, the latest first. */
export async function changedFiles(config: ClientConfig, words: string[], filter: Record<string, string | undefined>) {
	const given = words.join(" ").trim(), query = new URLSearchParams(Object.entries({ ...filter, query: given || undefined }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ project: string | null; tag?: string; session: string | null; sort?: string; total: number; truncated: boolean; files: Changed[] }>(config, `/x/files?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.files.length === 0) {
		return { data, text: `No file ${given ? `with "${given}" ` : ""}was changed in ${looked(data)}.` };
	}
	const lines = data.files.map((f) => `${f.last_ts.slice(0, 16).replace("T", " ")}  ${data.project === null && data.session === null ? `${f.project}  ` : ""}${f.path}  ${count(f.changes, "change")}${data.session ? "" : ` in ${count(f.sessions, "session")}`}`);
	if (data.total > data.files.length) lines.push(`${data.files.length} of ${data.total} files. Show more with --limit, up to 100.`);
	if (data.truncated) lines.push("Only the newest 5,000 changes were counted. Use --until to see older ones.");
	return { data, text: lines.join("\n") };
}

interface Ran { command: string; project: string; runs: number; sessions: number; last_ts: string; machine: string; session_id: string; event: string }

/** The shell commands that an AI ran, the latest first. */
export async function ranCommands(config: ClientConfig, words: string[], filter: Record<string, string | undefined>) {
	const given = words.join(" ").trim(), query = new URLSearchParams(Object.entries({ ...filter, query: given || undefined }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ project: string | null; tag?: string; session: string | null; sort?: string; total: number; truncated: boolean; commands: Ran[] }>(config, `/x/commands?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.commands.length === 0) {
		return { data, text: `No command ${given ? `with "${given}" ` : ""}was run in ${looked(data)}.` };
	}
	const lines = data.commands.map((c) => {
		const [first = "", ...rest] = c.command.split("\n");
		return `${c.last_ts.slice(0, 16).replace("T", " ")}  ${data.project === null && data.session === null ? `${c.project}  ` : ""}${count(c.runs, "run")}  ${first.length > 200 ? `${first.slice(0, 200)}…` : first}${rest.length > 0 ? `  (${count(rest.length, "more line")})` : ""}\n  event ${c.event}`;
	});
	if (data.total > data.commands.length) lines.push(`${data.commands.length} of ${data.total} commands. Show more with --limit, up to 100.`);
	if (data.truncated) lines.push("Only the newest 5,000 runs were counted. Use --until to see older ones.");
	return { data, text: lines.join("\n") };
}

interface Link { url: string; project: string; times: number; sessions: number; last_ts: string; session_id: string; event: string }

interface Block { language: string | null; code: string; project: string; times: number; last_ts: string; event: string }

/** The blocks of code that an AI gave, the latest first. `raw` prints only the first one. */
export async function codeGiven(config: ClientConfig, words: string[], filter: Record<string, string | undefined>, raw: boolean) {
	const given = words.join(" ").trim(), query = new URLSearchParams(Object.entries({ ...filter, query: given || undefined }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ project: string | null; tag?: string; session: string | null; total: number; truncated: boolean; blocks: Block[] }>(config, `/x/code?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.blocks.length === 0) {
		const none = `No ${filter.language ? `${filter.language} ` : ""}code ${given ? `with "${given}" ` : ""}is stored in ${looked(data)}.`;
		if (raw) throw new InputError(none); // a script must not take this for code
		return { data, text: none };
	}
	if (raw) return { data, text: data.blocks[0]!.code };
	const lines = data.blocks.map((b) => `${b.last_ts.slice(0, 16).replace("T", " ")}  ${b.project}  ${b.language ?? "text"}${b.times > 1 ? `  (${b.times} times)` : ""}\n  event ${b.event}\n\n${b.code.replace(/^(?=.)/gm, "    ")}\n`);
	if (data.total > data.blocks.length) lines.push(`${data.blocks.length} of ${data.total} blocks. Show more with --limit, up to 100.`);
	if (data.truncated) lines.push("Only the newest 5,000 replies with code were read. Use --until to see older ones.");
	return { data, text: lines.join("\n").trimEnd() };
}

/** The web addresses in the memory, the latest first. */
export async function webLinks(config: ClientConfig, words: string[], filter: Record<string, string | undefined>) {
	const given = words.join(" ").trim(), query = new URLSearchParams(Object.entries({ ...filter, query: given || undefined }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ project: string | null; tag?: string; session: string | null; sort?: string; total: number; truncated: boolean; links: Link[] }>(config, `/x/links?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.links.length === 0) {
		return { data, text: `No web address ${given ? `with "${given}" ` : ""}is stored in ${looked(data)}.` };
	}
	const lines = data.links.map((l) => `${l.last_ts.slice(0, 16).replace("T", " ")}  ${data.project === null && data.session === null ? `${l.project}  ` : ""}${l.url}${l.times > 1 ? `  (${l.times} times)` : ""}\n  event ${l.event}`);
	if (data.total > data.links.length) lines.push(`${data.links.length} of ${data.total} addresses. Show more with --limit, up to 100.`);
	if (data.truncated) lines.push("Only the newest 5,000 texts with an address were read. Use --until to see older ones.");
	return { data, text: lines.join("\n") };
}

interface Related { session_id: string; machine: string; client: string | null; last_ts: string; first_prompt: string | null; files_shared: number; files: string[] }

/** The sessions that changed the same files as this one, the closest first. */
export async function relatedSessions(config: ClientConfig, id: string, limit: number) {
	const data = await api<{ session: string; project: string; files_changed: number; total: number; truncated: boolean; sessions: Related[] }>(config, `/x/related?${new URLSearchParams({ id, limit: String(limit) })}`, { timeoutMs: 60_000 });
	if (data.files_changed === 0) return { data, text: `Session ${data.session} changed no file, so there is nothing to compare.` };
	const lines = data.sessions.map((s) => {
		const prompt = (s.first_prompt ?? "").replace(/\s+/g, " ").trim();
		return `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.machine}${s.client ? ` (${s.client})` : ""}  ${prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}\n  also ${changedLine(s.files, s.files_shared)}\n  session ${s.session_id}`;
	});
	if (lines.length === 0) lines.push(`No other session of project ${data.project} changed the ${count(data.files_changed, "file")} of session ${data.session}.`);
	if (data.total > data.sessions.length) lines.push(`${data.sessions.length} of ${data.total} sessions. Show more with --limit, up to 50.`);
	if (data.truncated) lines.push("Only the newest 5,000 changes of the project were compared.");
	return { data, text: lines.join("\n") };
}

interface Asked { prompt: string; times: number; sessions: number; projects: number; last_ts: string; project: string; event: string }

/** What was asked more than once: a sign that it belongs in the instructions of the AI, or in a command of its own. */
export async function repeatedPrompts(config: ClientConfig, words: string[], filter: Record<string, string | undefined>) {
	const given = words.join(" ").trim(), query = new URLSearchParams(Object.entries({ ...filter, query: given || undefined }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ project: string | null; tag?: string; total: number; prompts: Asked[] }>(config, `/x/prompts?${query}`, { timeoutMs: 60_000 });
	checkTag(filter.tag, data);
	if (data.prompts.length === 0) return { data, text: `No prompt ${given ? `with "${given}" ` : ""}was given more than once in ${looked(data)}.` };
	const lines = data.prompts.map((p) => {
		const prompt = p.prompt.replace(/\s+/g, " ").trim();
		return `${count(p.times, "time")} in ${count(p.sessions, "session")}${p.projects > 1 ? ` of ${p.projects} projects` : data.project === null ? ` of ${p.project}` : ""}, last on ${p.last_ts.slice(0, 10)}\n  ${prompt.length > 200 ? `${prompt.slice(0, 200)}…` : prompt}\n  event ${p.event}`;
	});
	if (data.total > data.prompts.length) lines.push(`${data.prompts.length} of ${data.total} prompts. Show more with --limit, up to 100.`);
	return { data, text: lines.join("\n") };
}
