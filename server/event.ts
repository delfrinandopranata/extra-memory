/** One stored event, as the clients send it and the API accepts it. */
export interface IngestEvent {
	uuid: string; session_id: string; ts: string; kind: "prompt" | "reply" | "tool";
	tool?: string | null; text: string; project: string; cwd?: string | null; machine: string; account?: string | null; client?: string | null;
}

/** The API refuses a batch with one event that is not valid, so the clients leave such events out before they send. */
export function validEvent(e: IngestEvent): boolean {
	return typeof e?.uuid === "string" && e.uuid.length > 0 && e.uuid.length <= 100
		&& typeof e.session_id === "string" && e.session_id.length > 0
		// JavaScript also reads "1" as a date, Postgres does not.
		&& typeof e.ts === "string" && /^[1-9]\d{3}-\d\d-\d\d/.test(e.ts) && Number.isFinite(Date.parse(e.ts))
		&& ["prompt", "reply", "tool"].includes(e.kind)
		&& typeof e.text === "string" && typeof e.project === "string" && e.project.length > 0
		&& typeof e.machine === "string" && e.machine.length > 0
		&& [e.tool, e.cwd].every((v) => v === undefined || v === null || typeof v === "string")
		&& (e.account === undefined || e.account === null || (typeof e.account === "string" && e.account.length <= 320))
		&& (e.client === undefined || e.client === null || (typeof e.client === "string" && e.client.length <= 100));
}
