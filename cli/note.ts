/** `extra-memory note`: stores a note of the user as a session of its own, so that search, context and recap find it. */
import { api, projectOf, type ClientConfig } from "../client/common";
import { MACHINE, MAX_PROMPT, type XmEvent } from "../client/events";
import { UsageError } from "./usage";

/** What the user can correct: the folder is private. */
export class NoteError extends Error {}

export async function note(config: ClientConfig, words: string[], named?: string, cwd = process.cwd(), input: () => Promise<string> = () => Bun.stdin.text()) {
	if (named !== undefined && (!named.trim() || named.trim() === "*")) throw new UsageError("--project must name one project");
	const text = (words.length === 1 && words[0] === "-" ? await input() : words.join(" ")).trim();
	if (!text) throw new UsageError("the note is empty");
	if (text.length > MAX_PROMPT) throw new UsageError(`the note has ${text.length} characters, and at most ${MAX_PROMPT} fit`);
	const id = `note:${crypto.randomUUID()}`;
	// A named project must not be replaced by that of the folder.
	const event: XmEvent = { uuid: `${id}:0`, session_id: id, ts: new Date().toISOString(), kind: "prompt", tool: null, text,
		...(named === undefined ? { project: projectOf(cwd), cwd } : { project: named.trim(), cwd: null }), machine: MACHINE, client: "note" };
	const stored = await api<{ inserted: number; private?: number }>(config, "/x/ingest", { body: { events: [event], cwd }, timeoutMs: 10_000 });
	if (stored.private) throw new NoteError("Nothing was stored: this folder is private.\nSee the private folders with: extra-memory private");
	return { data: { session_id: id }, text: `Stored. To delete it: extra-memory delete ${id}` };
}
