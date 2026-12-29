/** Which past sessions changed or read a file. */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { api, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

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

export async function fileHistory(config: ClientConfig, given: string, filter: Record<string, string | undefined>) {
	if (!basename(given.trim())) throw new UsageError("give the path of a file, such as src/main.ts");
	const path = pathInRepository(given.trim());
	const query = new URLSearchParams(Object.entries({ path, ...filter }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = await api<{ path: string; project: string | null; truncated: boolean; sessions: Found[] }>(config, `/x/file?${query}`, { timeoutMs: 60_000 });
	if (data.sessions.length === 0) {
		return { data, text: `No session ${filter.changed ? "changed" : "changed or read"} ${data.path} in ${data.project === null ? "any project" : `project ${data.project}. Look in every project with --project '*'`}.` };
	}
	const lines = data.sessions.map((s) => {
		const prompt = (s.first_prompt ?? "").replace(/\s+/g, " ").trim();
		const did = s.changes > 0 ? `changed it ${count(s.changes, "time")}` : `named it in ${count(s.calls, "call")}`;
		return `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.machine}${s.client ? ` (${s.client})` : ""}  ${s.project}  ${did}\n  ${prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}\n  session ${s.session_id}\n  event ${s.event}`;
	});
	if (data.truncated) lines.push("Only the newest 2,000 calls that name this file were counted. Use --until to see older ones.");
	return { data, text: lines.join("\n") };
}
