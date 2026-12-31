/** `extra-memory follow`: what every AI session does, as it is stored, until Ctrl+C. */
import { api, type ClientConfig } from "../client/common";
import { plainJson, print, warn } from "./print";

interface Event { uuid: string; session_id: string; ts: string; kind: string; tool: string | null; text: string; project: string; machine: string; client: string | null }

const PAUSE_MS = 2000;
/** Machines send their work a little late, so each look goes back this far. */
const LOOK_BACK = "1h", MOST = 500;

export function line(e: Event): string {
	const text = e.text.replace(/\s+/g, " ").trim();
	return `${new Date(e.ts).toLocaleTimeString("en-GB")}  ${e.client ? `${e.machine} (${e.client})` : e.machine}  ${e.project}  ${e.tool ? `${e.kind}:${e.tool}` : e.kind}  ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`;
}

interface Options { json?: boolean; show?: number; pause?: number; signal?: AbortSignal; out?: (text: string) => void; problem?: (text: string) => void }

/** Prints the newest events, then each new one. The first look fails like any other command; a later one is tried again. */
export async function follow(config: ClientConfig, filter: Record<string, string | undefined>, { json = false, show = 10, pause = PAUSE_MS, signal, out, problem = warn }: Options = {}): Promise<void> {
	const wanted = Object.entries(filter).filter((e): e is [string, string] => e[1] !== undefined);
	const look = async (more: Record<string, string>) => (await api<{ events: Event[] }>(config, `/x/events?${new URLSearchParams([...wanted, ...Object.entries(more)])}`, { timeoutMs: 10_000 })).events;
	const write = out ?? (json ? console.log : print), show1 = (e: Event) => write(json ? plainJson(e, 0) : line(e));
	const newest = await look({ limit: String(Math.max(show, 1)) });
	const seen = new Set([...newest, ...await look({ since: LOOK_BACK, limit: String(MOST) })].map((e) => e.uuid));
	newest.slice(newest.length - show).forEach(show1);
	let lost = false;
	while (!signal?.aborted) {
		await Bun.sleep(pause);
		try {
			for (const e of await look({ since: LOOK_BACK, limit: String(MOST) })) {
				if (seen.has(e.uuid)) continue;
				seen.add(e.uuid);
				show1(e);
			}
			if (lost) problem("The memory answers again.");
			lost = false;
		} catch {
			if (!lost) problem("The memory does not answer. Trying again until it does. Ctrl+C stops this.");
			lost = true;
		}
	}
}
