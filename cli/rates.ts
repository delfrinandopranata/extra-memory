/** The amount for an hour of each tag, for example of a client. It is stored in the memory, so every machine knows it. */
import { api, type ClientConfig } from "../client/common";
import { rateOf } from "./hours";
import { InputError, UsageError } from "./usage";

const TIMEOUT_MS = 10_000;
const bare = (tag: string) => tag.trim().normalize("NFC").replace(/^#/, "").toLowerCase();

/** A memory from before 2.200.0 has none. */
export async function savedRates(config: ClientConfig): Promise<Map<string, number>> {
	try {
		return new Map((await api<{ rates: { tag: string; rate: number }[] }>(config, "/x/tags/rates", { timeoutMs: TIMEOUT_MS })).rates.map((r) => [r.tag, r.rate]));
	} catch (error) { if (/ 404: /.test(String(error))) return new Map(); throw error; }
}

export async function saveRate(config: ClientConfig, tag: string, text: string) {
	const rate = text === "none" ? null : rateOf(text);
	const data = await api<{ tag: string; rate: number | null }>(config, "/x/tags/rates", { body: { tag, rate }, timeoutMs: TIMEOUT_MS });
	return { data, text: data.rate === null ? `#${data.tag} has no rate any more.` : `#${data.tag} costs ${data.rate} an hour now. Use it with: extra-memory hours --tag ${data.tag} --rate saved` };
}

/** The rate that --rate names: an amount, or the saved one of the tag. */
export async function rateFor(config: ClientConfig, rate: string | undefined, tag: string | undefined): Promise<number | undefined> {
	if (rate !== "saved") return rate === undefined ? undefined : rateOf(rate);
	if (!tag?.trim()) throw new UsageError("--rate saved needs to know whose rate: add --tag <tag>, or --by tag for the rate of each");
	const found = (await savedRates(config)).get(bare(tag));
	if (found === undefined) throw new InputError(`The tag #${bare(tag)} has no saved rate.\nSave one with: extra-memory tag ${bare(tag)} --rate 90`);
	return found;
}
