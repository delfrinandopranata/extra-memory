/** `extra-memory pin`: sessions and notes that every new session of their project gets to see. */
import { api, type ClientConfig } from "../client/common";

interface Pinned { session_id: string; project: string; machine: string; client: string | null; last_ts: string; first_prompt: string }

export async function pin(config: ClientConfig, id: string | undefined, remove: boolean, filter: Record<string, string>): Promise<{ data: unknown; text: string }> {
	if (id !== undefined) {
		const data = await api<{ session_id: string; project: string; pinned: boolean }>(config, "/x/pins", { body: { id, pinned: !remove }, timeoutMs: 10_000 });
		return { data, text: data.pinned ? `Pinned. Every new session of project ${data.project} sees it. To take it off: extra-memory pin ${data.session_id} --remove`
			: `The pin is off. The session stays stored: ${data.session_id}` };
	}
	const data = await api<{ project: string | null; pinned: Pinned[] }>(config, `/x/pins?${new URLSearchParams(filter)}`, { timeoutMs: 10_000 });
	if (data.pinned.length === 0) return { data, text: `Nothing is pinned${data.project === null ? "" : ` in project ${data.project}`}.` };
	return { data, text: data.pinned.map((s) => {
		const line = s.first_prompt.replace(/\s+/g, " ").trim();
		return `${s.last_ts.slice(0, 16).replace("T", " ")}  ${s.client ? `${s.machine} (${s.client})` : s.machine}  ${s.project}  ${line.length > 160 ? `${line.slice(0, 160)}…` : line}\n  session ${s.session_id}`;
	}).join("\n") };
}
