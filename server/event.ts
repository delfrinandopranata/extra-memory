/** How many tokens one answer of a model took. `input` is what was read anew, without what came from the cache of the provider or was written to it. */
export interface TokenCount { uuid: string; session_id: string; ts: string; model: string | null; input: number; output: number; cache_read: number; cache_write: number }

/** One stored event, as the clients send it and the API accepts it. */
export interface IngestEvent {
	uuid: string; session_id: string; ts: string; kind: "prompt" | "reply" | "tool";
	tool?: string | null; text: string; project: string; cwd?: string | null; machine: string; account?: string | null; client?: string | null;
	/** In exports, the first event of a session brings the token counts of the session. */
	tokens?: Omit<TokenCount, "session_id">[];
}

const text = (v: unknown, max = Infinity) => typeof v === "string" && v.length > 0 && v.length <= max;
const optional = (v: unknown, max = Infinity) => v === undefined || v === null || (typeof v === "string" && v.length <= max);
/** JavaScript also reads "1" as a date, Postgres does not. */
export const isTime = (v: unknown) => typeof v === "string" && /^[1-9]\d{3}-\d\d-\d\d/.test(v) && Number.isFinite(Date.parse(v));

const plain = (v: unknown, max: number) => text(v, max) && !(v as string).includes("\u0000") && (v as string).isWellFormed();
export const validCounts = (counts: unknown): counts is Omit<TokenCount, "session_id">[] => Array.isArray(counts) && counts.every((c) => typeof c === "object" && c !== null && plain(c.uuid, 300) && isTime(c.ts)
	&& (c.model === null || plain(c.model, 200)) && [c.input, c.output, c.cache_read, c.cache_write].every((n) => Number.isSafeInteger(n) && n >= 0));

/** What is wrong with an event, or null. */
export function eventProblem(e: IngestEvent): string | null {
	if (typeof e !== "object" || e === null) return "an event must be an object";
	if (!text(e.uuid, 100)) return "uuid must be a text of 1 to 100 characters";
	for (const field of ["session_id", "project", "machine"] as const) if (!text(e[field])) return `${field} must be a text that is not empty`;
	if (!isTime(e.ts)) return "ts must be a time such as 2026-12-31T09:30:00Z";
	if (!["prompt", "reply", "tool"].includes(e.kind)) return "kind must be prompt, reply or tool";
	if (typeof e.text !== "string") return "text must be a text";
	for (const [field, max] of [["tool", Infinity], ["cwd", Infinity], ["account", 320], ["client", 100]] as const) {
		if (!optional(e[field], max)) return `${field} must be a text${max === Infinity ? "" : ` of at most ${max} characters`} or null`;
	}
	if (e.tokens !== undefined && !validCounts(e.tokens)) return "tokens must be a list of token counts";
	return null;
}

/** The API refuses a batch with one event that is not valid, so the clients leave such events out before they send. */
export const validEvent = (e: IngestEvent): boolean => eventProblem(e) === null;
