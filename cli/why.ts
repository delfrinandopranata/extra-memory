/** `extra-memory why`: which session wrote a line of a file, what was asked there and what the AI answered. */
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

export async function why(config: ClientConfig, given: string, text: string, filter: { project?: string; cwd?: string }) {
	const { path: typed, number, line } = await lineOf(given.trim(), text.trim());
	const path = pathInRepository(typed), wanted = isFile(path), place = `${path}${number === null ? "" : `:${number}`}`;
	const { results } = await api<{ results: { uuid: string }[] }>(config, "/x/search", { body: { query: line, exact: true, kind: "tool", limit: POOL, suggest: false, ...filter }, timeoutMs: TIMEOUT_MS });
	const pages = await Promise.all(results.map((r) => api<Page>(config, `/x/session?${new URLSearchParams({ around: r.uuid, limit: "1" })}`, { timeoutMs: TIMEOUT_MS })));
	const made: (Made & { session: Session })[] = pages.flatMap(({ session, events }) => events.flatMap((e) => madeBy(session, e)).filter((c) => wanted(c.path)).map((c) => ({ ...c, session })));
	const change = writerOf(made, line);
	if (!change) {
		return { data: { path, line: number, text: line, change: null, prompt: null, reply: null },
			text: [`No stored change added this line to ${path}:`, `  ${line}`, "", "It may be older than the memory, written by hand, or lie beyond the first 1,500 characters that the memory keeps of a change.",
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
