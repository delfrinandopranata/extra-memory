/** `extra-memory why`: which session wrote a line of a file, what was asked there and what the AI answered, and which sessions made a commit. */
import { readFile } from "node:fs/promises";
import { api, type ClientConfig } from "../client/common";
import { clip } from "../client/events";
import { clean } from "../client/handover";
import { isFile, type Made, madeBy } from "./changes";
import { pathInRepository } from "./history";
import { type Entry, transcript } from "./transcript";
import { InputError, UsageError } from "./usage";

interface Session { session_id: string; project: string; machine: string; client?: string | null }
type Event = Entry & { uuid: string };
interface Page { session: Session; events: Event[] }

/** The most changes that are looked at: what one search returns. */
const POOL = 50;
const TIMEOUT_MS = 60_000;

/** The change that wrote the line: the first that added it since it was last taken away. */
export function writerOf<T extends { ts: string; diff: string }>(changes: T[], line: string): T | null {
	let writer: T | null = null;
	for (const change of [...changes].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
		const lines = change.diff.split("\n"), has = (sign: string) => lines.some((l) => l[0] === sign && l.slice(1).trim() === line);
		if (has("+")) writer ??= change;
		else if (has("-")) writer = null;
	}
	return writer;
}

/** The line to look for: the one with this number in the file here, or else the text given. */
async function lineOf(given: string, text: string): Promise<{ path: string; number: number | null; line: string }> {
	if (text) return { path: given, number: null, line: text };
	const [, path, digits] = given.match(/^(.+?):(\d+)(?::\d+)?$/) ?? [];
	if (path === undefined) throw new UsageError("say which line: extra-memory why src/main.ts:42, or extra-memory why src/main.ts <text of the line>");
	const number = Number(digits);
	const lines = (await readFile(path, "utf8").catch(() => { throw new InputError(`Cannot read ${path}. For a file that is not here, give the text of the line: extra-memory why ${path} <text>`); })).replace(/\r?\n$/, "").split(/\r?\n/);
	const line = lines[number - 1]?.trim();
	if (line === undefined) throw new InputError(`${path} has ${lines.length} lines.`);
	if (!/[\p{L}\p{N}]/u.test(line)) throw new InputError(`Line ${number} of ${path} has no words, so it cannot be told from others. Choose a line near it.`);
	return { path, number, line };
}

export async function why(config: ClientConfig, given: string, text: string, filter: { project?: string; cwd?: string }, fromRoot?: string) {
	const { path: typed, number, line } = await lineOf(given.trim(), text.trim());
	const path = fromRoot ?? pathInRepository(typed), wanted = isFile(path), place = `${path}${number === null ? "" : `:${number}`}`;
	const { results } = await api<{ results: { uuid: string }[] }>(config, "/x/search", { body: { query: line, exact: true, kind: "tool", limit: POOL, suggest: false, ...filter }, timeoutMs: TIMEOUT_MS });
	const pages = await Promise.all(results.map((r) => api<Page>(config, `/x/session?${new URLSearchParams({ around: r.uuid, limit: "1" })}`, { timeoutMs: TIMEOUT_MS })));
	const made: (Made & { session: Session })[] = pages.flatMap(({ session, events }) => events.flatMap((e) => madeBy(session, e)).filter((c) => wanted(c.path)).map((c) => ({ ...c, session })));
	const change = writerOf(made, line);
	if (!change) {
		return { data: { path, line: number, text: line, change: null, prompt: null, reply: null },
			text: [`No stored change added this line to ${path}:`, `  ${line}`, "", "It may be older than the memory, written by hand, or lie beyond the part of a long change that is stored.",
				`The sessions that changed the file: extra-memory file ${path} --changed`].join("\n") };
	}
	const id = change.session.session_id, at = Date.parse(change.ts);
	const [prompts = [], replies = []] = await Promise.all(["prompt", "reply"].map(async (kind) => ((await transcript(config, id, kind)).data as { events: Event[] }).events));
	const asked = prompts.filter((e) => Date.parse(e.ts) <= at).at(-1) ?? null, next = prompts.find((e) => Date.parse(e.ts) > at);
	// What the AI said at the end of that turn sums it up best.
	const answer = replies.filter((e) => Date.parse(e.ts) >= at && (!next || Date.parse(e.ts) <= Date.parse(next.ts))).at(-1) ?? null;
	const part = (title: string, e: Event | null, most: number) => (e ? ["", `${title}:`, ...clip(clean(e.text), most).split("\n").map((l) => `  ${l}`.trimEnd())] : []);
	const { session, ...changed } = change;
	return { data: { path, line: number, text: line, change: { ...changed, session_id: id, project: session.project, machine: session.machine, client: session.client ?? null }, prompt: asked && { event: asked.uuid, ts: asked.ts, text: asked.text }, reply: answer && { event: answer.uuid, ts: answer.ts, text: answer.text } },
		text: [place, `  ${line}`, "", `Written ${change.ts.slice(0, 16).replace("T", " ")} on ${session.machine}${session.client ? ` (${session.client})` : ""}, project ${session.project}`, `  session ${id}`, `  event ${change.event}`,
			...part("Asked", asked, 1000), ...part("Answered", answer, 1500)].join("\n") };
}

async function git(args: string[], cwd: string): Promise<string | null> {
	const proc = Bun.spawn(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
	const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
	return code === 0 ? out : null;
}

interface Maker { session_id: string; project: string; machine: string; client: string | null; last_ts: string; first_prompt: string | null }
/** How many files of a commit are looked up, and how many at once. */
const MAX_FILES = 200, AT_ONCE = 8;

/** The sessions whose work is in a commit: those that changed one of its files after the commit that changed the file before. */
export async function whyCommit(config: ClientConfig, rev: string, filter: { project?: string; cwd?: string }, cwd = process.cwd()) {
	const top = (await git(["rev-parse", "--show-toplevel"], cwd).catch(() => { throw new InputError("git is not installed"); }))?.trim();
	if (!top) throw new InputError("This folder is in no Git repository.");
	const sha = (await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], top))?.trim();
	if (!sha) throw new InputError(`This repository has no commit ${rev}.`);
	const [ts = "", subject = ""] = (await git(["log", "-1", "--format=%aI%x00%s", sha], top) ?? "").trim().split("\0");
	const all = (await git(["diff-tree", "-r", "--root", "--no-commit-id", "--name-only", "--no-renames", "-m", "--first-parent", "-z", sha], top) ?? "").split("\0").filter(Boolean);
	const files = all.filter((f) => !f.includes('"')).slice(0, MAX_FILES), made = new Map<string, Maker & { files: string[] }>();
	for (let i = 0; i < files.length; i += AT_ONCE) {
		await Promise.all(files.slice(i, i + AT_ONCE).map(async (path) => {
			// By the time of writing, which a rebase keeps. The last change of a file before this commit belongs to another one.
			const before = (await git(["log", "-1", "--format=%aI", `${sha}^`, "--", path], top))?.trim() || undefined;
			if (before && Date.parse(before) >= Date.parse(ts)) return;
			const query = new URLSearchParams({ path, changed: "true", limit: "100", until: new Date(Date.parse(ts) + 1000).toISOString(), ...(before ? { since: new Date(before).toISOString() } : {}), ...filter });
			for (const s of (await api<{ sessions: Maker[] }>(config, `/x/file?${query}`, { timeoutMs: TIMEOUT_MS })).sessions) {
				const known = made.get(s.session_id) ?? { session_id: s.session_id, project: s.project, machine: s.machine, client: s.client, last_ts: s.last_ts, first_prompt: s.first_prompt, files: [] };
				known.files.push(path);
				if (s.last_ts > known.last_ts) known.last_ts = s.last_ts;
				made.set(s.session_id, known);
			}
		}));
	}
	const sessions = [...made.values()].map((s) => ({ ...s, files: s.files.sort() })).sort((a, b) => b.files.length - a.files.length || b.last_ts.localeCompare(a.last_ts) || a.session_id.localeCompare(b.session_id));
	const data = { commit: sha, ts, subject, files: all.length, truncated: all.length > MAX_FILES, sessions }, count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
	const head = [`${sha.slice(0, 10)}  ${clean(subject)}`, `Written ${new Date(ts).toISOString().slice(0, 16).replace("T", " ")}, ${count(all.length, "file")}`];
	if (sessions.length === 0) return { data, text: [...head, "", "No stored session changed these files before the commit, since they were last committed."].join("\n") };
	return { data, text: [...head, ...sessions.flatMap((s) => ["", `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.machine}${s.client ? ` (${s.client})` : ""}  ${s.project}  ${s.files.length} of ${count(all.length, "file")}`,
		`  ${clip(clean(s.first_prompt ?? "").replace(/\s+/g, " "), 160)}`, `  session ${s.session_id}`, `  ${s.files.slice(0, 5).join(", ")}${s.files.length > 5 ? ` and ${s.files.length - 5} more` : ""}`]),
		...(data.truncated ? ["", `Only the first ${MAX_FILES} files were looked up.`] : [])].join("\n") };
}
