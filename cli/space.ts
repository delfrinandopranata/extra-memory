/** `extra-memory space`: what takes the disk space of the memory. */
import { api, type ClientConfig } from "../client/common";

interface Part { bytes: number; sessions: number }
export interface Space { database_bytes: number; text_bytes: number; projects: (Part & { project: string })[]; clients: (Part & { client: string | null })[]; kinds: { kind: string; bytes: number }[];
	largest: { session_id: string; project: string; last_ts: string; bytes: number; first_prompt: string | null }[] }

const KINDS: Record<string, string> = { prompt: "prompts", reply: "replies", tool: "tool calls" };
export const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} kB`);

export async function space(config: ClientConfig, limit: number) {
	const data = await api<Space>(config, `/x/space?${new URLSearchParams({ limit: String(limit) })}`, { timeoutMs: 120_000 });
	const share = (bytes: number) => `${size(bytes).padStart(8)}  ${`${data.text_bytes === 0 ? 0 : Math.round((bytes / data.text_bytes) * 100)}%`.padStart(4)}`;
	const count = (n: number) => `${n} session${n === 1 ? "" : "s"}`;
	const part = (title: string, rows: string[]) => (rows.length === 0 ? [] : ["", title, ...rows.map((r) => `  ${r}`)]);
	return { data, text: [`The database takes ${size(data.database_bytes)}. The stored texts are ${size(data.text_bytes)} of it, and the rest is the index for search and what the database itself needs.`,
		...part("Projects", data.projects.map((p) => `${share(p.bytes)}  ${p.project}, ${count(p.sessions)}`)),
		...part("AI tools", data.clients.map((c) => `${share(c.bytes)}  ${c.client ?? "unknown"}, ${count(c.sessions)}`)),
		...part("Kinds of text", data.kinds.map((k) => `${share(k.bytes)}  ${KINDS[k.kind] ?? k.kind}`)),
		...part("Largest sessions", data.largest.map((s) => `${share(s.bytes)}  ${s.last_ts.slice(0, 10)}  ${s.project}  ${(s.first_prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 80)}\n                  session ${s.session_id}`)),
		"", "To make room: extra-memory delete, extra-memory keep, and then extra-memory compact."].join("\n") };
}
