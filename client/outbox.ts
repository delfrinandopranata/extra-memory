/**
 * Events of tools whose hooks hand over the text itself (Gemini CLI). They wait in a file until the API has them, so
 * nothing is lost while the host is asleep.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { api, projectOf, STATE_DIR, type ClientConfig } from "./common";
import { clip, MACHINE, MAX_PROMPT, MAX_REPLY, type XmEvent } from "./events";

export const OUTBOX = join(STATE_DIR, "outbox");

export interface GeminiTurn { session_id?: string; cwd?: string; timestamp?: string; prompt?: string; prompt_response?: string }

/** One finished turn of Gemini CLI -> its prompt and its reply. */
export function geminiEvents(turn: GeminiTurn): XmEvent[] {
	if (!turn.session_id) return [];
	const ended = Date.parse(turn.timestamp ?? "") || Date.now();
	const id = createHash("sha256").update(`${turn.session_id}\n${ended}\n${turn.prompt}`).digest("hex").slice(0, 40);
	const base = { session_id: turn.session_id, tool: null, project: projectOf(turn.cwd), cwd: turn.cwd ?? null, machine: MACHINE, client: "gemini" };
	// Gemini CLI puts the text of our own hooks before the prompt.
	const prompt = (turn.prompt ?? "").replace(/<hook_context>[\s\S]*?<\/hook_context>/g, "").trim();
	const reply = (turn.prompt_response ?? "").trim();
	const events: XmEvent[] = [];
	// The hook only knows when the turn ended. One millisecond keeps the prompt before its reply.
	if (prompt) events.push({ ...base, uuid: `gemini:${id}:0`, ts: new Date(ended - 1).toISOString(), kind: "prompt", text: clip(prompt, MAX_PROMPT) });
	if (reply) events.push({ ...base, uuid: `gemini:${id}:1`, ts: new Date(ended).toISOString(), kind: "reply", text: clip(reply, MAX_REPLY) });
	return events;
}

export async function putInOutbox(events: XmEvent[], dir = OUTBOX): Promise<void> {
	if (events.length === 0) return;
	await mkdir(dir, { recursive: true, mode: 0o700 });
	await writeFile(join(dir, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify(events), { mode: 0o600 });
}

/** Sends everything that waits. Throws on the first failure; what was not sent stays for the next time. */
export async function sendOutbox(config: ClientConfig, dir = OUTBOX): Promise<number> {
	let sent = 0;
	for (const name of (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json")).sort()) {
		const file = join(dir, name);
		// Another run may have sent this file in the meantime. A half-written one is left for later.
		const events = await Bun.file(file).json().catch(() => null) as XmEvent[] | null;
		if (events === null) continue;
		await api(config, "/x/ingest", { body: { events, own: true } });
		await unlink(file).catch(() => {});
		sent += events.length;
	}
	return sent;
}
