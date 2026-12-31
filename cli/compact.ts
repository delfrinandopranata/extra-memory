/** `extra-memory compact`: gives the disk space of deleted sessions back. */
import { api, type ClientConfig } from "../client/common";

/** All that is stored is written again, which takes a while in a large memory. */
const TIMEOUT_MS = 600_000;
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

export async function compact(config: ClientConfig) {
	const data = await api<{ bytes_before: number; bytes_after: number }>(config, "/x/compact", { body: {}, timeoutMs: TIMEOUT_MS });
	const freed = data.bytes_before - data.bytes_after;
	return { data, text: freed > 0 ? `The database is now ${mb(data.bytes_after)}, ${mb(freed)} less than before.` : `The database is ${mb(data.bytes_after)}. There was nothing to give back.` };
}
