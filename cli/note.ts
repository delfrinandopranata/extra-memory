/** `extra-memory note`: stores a note of the user as a session of its own, so that search, context and recap find it. */
import { api, projectOf, type ClientConfig } from "../client/common";
import { MACHINE, MAX_PROMPT, type XmEvent } from "../client/events";
import { checkTag, looked } from "./history";
import { shown } from "./pin";
import { InputError, UsageError } from "./usage";

const TIMEOUT_MS = 10_000;

async function textOf(words: string[], input: () => Promise<string>): Promise<string> {
	const text = (words.length === 1 && words[0] === "-" ? await input() : words.join(" ")).trim();
	if (!text) throw new UsageError("the note is empty");
	if (text.length > MAX_PROMPT) throw new UsageError(`the note has ${text.length} characters, and at most ${MAX_PROMPT} fit`);
	return text;
}

/** Puts another text in a note, which keeps its id, its time and its pin. */
export async function editNote(config: ClientConfig, id: string, words: string[], input: () => Promise<string> = () => Bun.stdin.text()) {
	const data = await api<{ session_id: string; project: string }>(config, "/x/note", { body: { id, text: await textOf(words, input) }, timeoutMs: TIMEOUT_MS });
	return { data, text: `Changed the note ${data.session_id}. Its old text is gone.` };
}

interface Note { session_id: string; ts: string; project: string; text: string }

/** The notes of a project or of all, the newest first, or those with some words. */
export async function notes(config: ClientConfig, words: string[], filter: Record<string, string | undefined>, limit: number) {
	// The name and the tags of a note are events of it too, and only the prompt is its text.
	const query = words.join(" ").trim(), chosen = Object.fromEntries(Object.entries({ ...filter, client: "note", kind: "prompt" }).filter((e): e is [string, string] => e[1] !== undefined));
	const data = query
		? await api<{ project: string | null; tag?: string; results: Note[] }>(config, "/x/search", { body: { ...chosen, query, limit }, timeoutMs: TIMEOUT_MS }).then((d) => ({ project: d.project, ...(d.tag ? { tag: d.tag } : {}), notes: d.results }))
		: await api<{ project: string | null; tag?: string; events: Note[] }>(config, `/x/events?${new URLSearchParams({ ...chosen, limit: String(limit) })}`, { timeoutMs: TIMEOUT_MS }).then((d) => ({ project: d.project, ...(d.tag ? { tag: d.tag } : {}), notes: d.events.toReversed() }));
	checkTag(filter.tag, data);
	if (data.notes.length === 0) return { data, text: `No note ${query ? `with "${query}" ` : ""}in ${looked(data)}.` };
	return { data, text: data.notes.map((e) => `${e.ts.slice(0, 16).replace("T", " ")}  ${data.project === null ? `${e.project}  ` : ""}${e.session_id}\n${e.text.trim().split("\n").map((line) => `  ${line}`).join("\n")}`).join("\n") };
}

export async function note(config: ClientConfig, words: string[], named?: string, pin = false, cwd = process.cwd(), input: () => Promise<string> = () => Bun.stdin.text(), until?: string, tags: string[] = []) {
	if (named !== undefined && (!named.trim() || named.trim() === "*")) throw new UsageError("--project must name one project");
	const text = await textOf(words, input);
	// Before the note is stored: a memory that has no pins must not keep half of what was asked.
	if (pin) await api(config, "/x/pins", { timeoutMs: 10_000 });
	const id = `note:${crypto.randomUUID()}`;
	// A named project must not be replaced by that of the folder.
	const event: XmEvent = { uuid: `${id}:0`, session_id: id, ts: new Date().toISOString(), kind: "prompt", tool: null, text,
		...(named === undefined ? { project: projectOf(cwd), cwd } : { project: named.trim(), cwd: null }), machine: MACHINE, client: "note" };
	const stored = await api<{ inserted: number; private?: number }>(config, "/x/ingest", { body: { events: [event], cwd }, timeoutMs: 10_000 });
	if (stored.private) throw new InputError("Nothing was stored: this folder is private.\nSee the private folders with: extra-memory private");
	if (pin) await api(config, until === undefined ? "/x/pins" : "/x/pins/until", { body: { id, until }, timeoutMs: 10_000 }).catch((error: Error) => { throw new InputError(`The note is stored, but not pinned: ${error.message}\nTry again with: extra-memory pin ${id}`); });
	const given = tags.length === 0 ? [] : (await api<{ tags: string[] }>(config, "/x/session/tag", { body: { id, add: tags }, timeoutMs: 10_000 }).catch((error: Error) => { throw new InputError(`The note is stored, but without the tag: ${error.message}\nTry again with: extra-memory tag ${id} <tag>`); })).tags;
	return { data: { session_id: id, pinned: pin, ...(given.length > 0 ? { tags: given } : {}) }, text: `${pin ? `Stored and pinned${until === undefined ? "" : ` until ${shown(until)}`}` : "Stored"}${given.length > 0 ? ` with ${given.map((t) => `#${t}`).join(" ")}` : ""}. To change it: extra-memory note --edit ${id} <text>. To delete it: extra-memory delete ${id}` };
}
