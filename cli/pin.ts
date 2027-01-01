/** `extra-memory pin`: sessions and notes that every new session of their project gets to see. */
import { api, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

interface Pinned { session_id: string; project: string; machine: string; client: string | null; last_ts: string; first_prompt: string; /** Missing before 2.118.0. */ until?: string | null }

const HOUR = 3_600_000, UNIT: Record<string, number> = { h: HOUR, d: 24 * HOUR, w: 7 * 24 * HOUR };
/** In the time of this machine. */
export const shown = (ts: string) => new Date(ts).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });

/** When a pin ends: some time from now, or at the end of a day on this machine. */
export function endOf(given: string, now = new Date()): string {
	const ahead = given.match(/^(\d{1,4})([hdw])$/), day = given.match(/^(\d{4})-(\d\d)-(\d\d)$/);
	const midnight = given === "today" || given === "tomorrow" ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + (given === "today" ? 1 : 2))
		: day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1) : null;
	// Date turns 2026-02-30 into a day of March.
	const exists = !day || Number(day[3]) <= new Date(Number(day[1]), Number(day[2]), 0).getDate() && Number(day[2]) >= 1 && Number(day[2]) <= 12 && Number(day[3]) >= 1;
	const end = ahead ? now.getTime() + Number(ahead[1]) * UNIT[ahead[2]!]! : exists ? midnight?.getTime() : undefined;
	if (end === undefined) throw new UsageError(`--until must be like today, tomorrow, 12h, 3d, 2w or 2027-01-31, not "${given}"`);
	if (end <= now.getTime()) throw new UsageError(`--until must be in the future, and ${given} is over`);
	return new Date(end).toISOString();
}

export async function pin(config: ClientConfig, id: string | undefined, remove: boolean, filter: Record<string, string>, until?: string): Promise<{ data: unknown; text: string }> {
	if (id !== undefined) {
		const data = await api<{ session_id: string; project: string; pinned: boolean; until?: string }>(config, until === undefined ? "/x/pins" : "/x/pins/until", { body: { id, pinned: !remove, until }, timeoutMs: 10_000 });
		return { data, text: data.pinned ? `Pinned. Every new session of project ${data.project} sees it${data.until ? ` until ${shown(data.until)}` : ""}. To take it off: extra-memory pin ${data.session_id} --remove`
			: `The pin is off. The session stays stored: ${data.session_id}` };
	}
	const data = await api<{ project: string | null; pinned: Pinned[] }>(config, `/x/pins?${new URLSearchParams(filter)}`, { timeoutMs: 10_000 });
	if (data.pinned.length === 0) return { data, text: `Nothing is pinned${data.project === null ? "" : ` in project ${data.project}`}.` };
	return { data, text: data.pinned.map((s) => {
		const line = s.first_prompt.replace(/\s+/g, " ").trim();
		return `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.client ? `${s.machine} (${s.client})` : s.machine}  ${s.project}  ${line.length > 160 ? `${line.slice(0, 160)}…` : line}\n  session ${s.session_id}${s.until ? `\n  until ${shown(s.until)}` : ""}`;
	}).join("\n") };
}
