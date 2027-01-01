/** What another AI tool has to know to go on with a stored session: its first prompt, its last prompts and its last reply. */
import { api, type ClientConfig } from "./common";
import { clip } from "./events";

const TIMEOUT_MS = 10_000;

interface Told { session_id: string; client?: string | null; cwd?: string | null; machine: string; project: string; /** Its name, where it has one. */ first_prompt?: string | null }
interface Texts { session: Told; total: number; events: { text: string }[] }

/** Stored text in a prompt or a printed command: a control character could hide a part of it. */
export const clean = (text: string) => text.replace(/[^\P{C}\n\t]/gu, "").trim();

/** The first prompt of the other tool: what was asked and answered last, and where the rest is. */
export function handover(s: Told, first: string, prompts: string[], replies: string[]): string {
	const about = clean(s.first_prompt || first).split("\n")[0]!.trim(), part = (title: string, texts: string[], most: number) => texts.flatMap((text) => ["", `${title}:`, clip(clean(text), most)]);
	return [`Go on with an earlier session: ${clip(about, 100)}`, "",
		`It ran in ${s.client ?? "claude-code"} on ${s.machine}, project ${s.project}, and is stored in extra-memory with the id ${s.session_id}.`,
		"Parts of it are below. Read the rest with the `session` tool of extra-memory, or with the command",
		`\`extra-memory session ${s.session_id}\`. It is a record of past work: files can have changed since.`,
		"Then say in a few lines where the work stands and what comes next, and wait for my answer.",
		...part("The first prompt was", first && !prompts.includes(first) ? [first] : [], 1500), ...part("An earlier prompt was", prompts.slice(0, -1), 1000), ...part("The last prompt was", prompts.slice(-1), 3000), ...part("The last reply was", replies, 6000)].join("\n");
}

/** The session with this id, or with an id that begins so, and the prompt that hands it over. */
export async function handoverOf(config: ClientConfig, id: string): Promise<{ session: Told; prompt: string }> {
	const read = (kind: string, offset: number, limit: number) => api<Texts>(config, `/x/session?${new URLSearchParams({ id, kind, offset: String(offset), limit: String(limit), full: "true" })}`, { timeoutMs: TIMEOUT_MS });
	const last = async (kind: string, n: number, total: number) => (total === 0 ? [] : (await read(kind, Math.max(0, total - n), n)).events.map((e) => e.text));
	const [asked, answered] = await Promise.all([read("prompt", 0, 1), read("reply", 0, 1)]), { session } = asked;
	return { session, prompt: handover(session, asked.events[0]?.text ?? "", await last("prompt", 4, asked.total), await last("reply", 1, answered.total)) };
}
