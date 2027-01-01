/** What came just before and after each result of `search --around`. */
import { api, type ClientConfig } from "../client/common";
import { UsageError } from "./usage";

interface Event { uuid: string; ts: string; kind: string; tool: string | null; text: string }
interface Around { before: Event[]; after: Event[] }

const AT_ONCE = 5, MAX_AROUND = 10;

export function aroundOf(text: string): number {
	if (!/^\d{1,2}$/.test(text) || Number(text) < 1 || Number(text) > MAX_AROUND) throw new UsageError(`--around must be a number from 1 to ${MAX_AROUND}, not "${text}"`);
	return Number(text);
}

/** Adds up to `n` events of the same session before each result, and as many after it. */
export async function withAround<T extends { uuid?: string }>(config: ClientConfig, hits: T[], n: number, timeoutMs: number): Promise<(T & Around)[]> {
	const found: (T & Around)[] = [];
	for (let i = 0; i < hits.length; i += AT_ONCE) found.push(...await Promise.all(hits.slice(i, i + AT_ONCE).map(async (hit) => {
		if (hit.uuid === undefined) return { ...hit, before: [], after: [] };
		const { events } = await api<{ events: Event[] }>(config, `/x/session?${new URLSearchParams({ around: hit.uuid, limit: String(2 * n + 1) })}`, { timeoutMs });
		const at = events.findIndex((e) => e.uuid === hit.uuid);
		return { ...hit, before: events.slice(Math.max(0, at - n), Math.max(0, at)), after: at < 0 ? [] : events.slice(at + 1, at + 1 + n) };
	})));
	return found;
}
