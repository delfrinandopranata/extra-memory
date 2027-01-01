/** `extra-memory tokens`: how many tokens the AI tools used. */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { api, STATE_DIR, type ClientConfig } from "../client/common";
import { type Per, timeBefore } from "./hours";
import { OldMemoryError, UsageError } from "./usage";

export interface Sum { sessions: number; input: number; output: number; cache_read: number; cache_write: number }
export interface Tokens { since: string; until?: string | null; per?: Per; periods?: (Sum & { start: string })[]; totals: Sum; days: (Sum & { day: string })[]; day_count: number; models: (Sum & { model: string })[]; /** The models of each are missing in a memory from before 2.199.0. */
	projects: (Sum & { project: string; models?: (Sum & { model: string })[] })[]; /** Missing in a memory from before 2.205.0. */
	tags?: (Sum & { tag: string; models: (Sum & { model: string })[] })[]; clients: (Sum & { client: string })[]; machines: (Sum & { machine: string })[];
	/** The 10 whose models wrote most. Missing in a memory from before 2.173.0. */
	sessions?: (Omit<Sum, "sessions"> & { session_id: string; project: string; client: string | null; last_ts: string; first_prompt: string | null; /** Missing in a memory from before 2.207.0. */
		models?: PerModel })[] }
/** The tokens of each model, without the number of sessions. */
type PerModel = (Omit<Sum, "sessions"> & { model: string })[];
/** What one session took. The sums per model are missing in a memory from before 2.207.0. */
export type SessionTokens = Omit<Sum, "sessions"> & { models: string[]; per_model?: PerModel };

/** 1,234,567 as "1.2M": enough to compare, and short enough for a table. */
export function short(n: number): string {
	for (const [unit, size] of [["B", 1e9], ["M", 1e6], ["k", 1e3]] as const) if (n >= size * 0.9995) return `${(n / size).toFixed(n < 99.95 * size ? 1 : 0)}${unit}`;
	return String(n);
}

/** What one session took, in a line. */
export const tokenLine = (t: Omit<Sum, "sessions"> & { models: string[] }) => `${short(t.input)} new input, ${short(t.output)} output, ${short(t.cache_read)} from cache, ${short(t.cache_write)} to cache${t.models.length > 0 ? ` (${t.models.join(", ")})` : ""}`;

const COLUMNS = [["new input", "input"], ["output", "output"], ["from cache", "cache_read"], ["to cache", "cache_write"]] as const;

function table(title: string, rows: [string, Omit<Sum, "sessions">][]): string[] {
	if (rows.length === 0) return [];
	const line = (cells: string[], name: string) => `  ${cells.map((c) => c.padStart(10)).join("  ")}  ${name}`;
	return ["", line(COLUMNS.map(([head]) => head), title), ...rows.map(([name, sum]) => line(COLUMNS.map(([, key]) => short(sum[key])), name))];
}

type Price = Partial<Record<(typeof COLUMNS)[number][1], number>>;
export type Prices = Record<string, Price>;

/** Reads the prices of models, for a million tokens: {"claude-opus": {"input": 5, "output": 25}}. */
export async function readPrices(path: string): Promise<Prices> {
	const wrong = (why: string) => new UsageError(`${path} ${why}. It must be JSON such as {"claude-opus": {"input": 5, "output": 25, "cache_read": 0.5, "cache_write": 6.25}}, with prices for a million tokens`);
	const text = await readFile(path, "utf8").catch((error) => { throw wrong(`can't be read (${error.code ?? error.message})`); });
	let given: unknown;
	try { given = JSON.parse(text); } catch { throw wrong("is no JSON"); }
	const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
	if (!isObject(given) || Object.keys(given).length === 0) throw wrong("names no model");
	const keys: string[] = COLUMNS.map(([, key]) => key);
	for (const [model, price] of Object.entries(given)) {
		if (!isObject(price)) throw wrong(`has no prices for ${model}`);
		for (const [key, value] of Object.entries(price)) if (!keys.includes(key) || typeof value !== "number" || !(value >= 0)) throw wrong(`has a wrong "${key}" for ${model}`);
	}
	return given as Prices;
}

/** The prices that `tokens --save` keeps on this machine. */
export const SAVED_PRICES = join(STATE_DIR, "prices.json");

/** Which file `--prices` means: "saved" is the one that was kept. */
export function pricesAt(given: string | undefined, saved = SAVED_PRICES): string | undefined {
	if (given !== "saved") return given;
	if (!existsSync(saved)) throw new UsageError("no prices are saved on this machine. Save them with: extra-memory tokens --prices prices.json --save");
	return saved;
}

/** Keeps the prices of a file, so that `tokens` shows the cost without being told where they are. */
export async function savePrices(path: string, saved = SAVED_PRICES): Promise<void> {
	const text = `${JSON.stringify(await readPrices(path), null, 2)}\n`;
	await mkdir(dirname(saved), { recursive: true, mode: 0o700 });
	await writeFile(`${saved}.new`, text, { mode: 0o600 });
	await rename(`${saved}.new`, saved);
}

/** What each model cost. The longest name that a model starts with gives its price, and a kind of token that was used and has no price leaves the model without a cost. */
export function costs(models: PerModel, prices: Prices) {
	const names = Object.keys(prices).sort((a, b) => b.length - a.length), known: { model: string; cost: number }[] = [], unknown: string[] = [];
	for (const m of models) {
		const name = names.find((n) => m.model.toLowerCase().startsWith(n.toLowerCase())), price = name === undefined ? {} : prices[name];
		if (COLUMNS.some(([, key]) => m[key] > 0 && price[key] === undefined)) unknown.push(m.model);
		else known.push({ model: m.model, cost: COLUMNS.reduce((sum, [, key]) => sum + m[key] * (price[key] ?? 0), 0) / 1e6 });
	}
	known.sort((a, b) => b.cost - a.cost);
	return { total: known.reduce((sum, m) => sum + m.cost, 0), models: known, without_price: unknown };
}

const dearest = <T extends { models?: Tokens["models"] }, N>(list: T[], prices: Prices, name: (x: T) => N) => list.flatMap((x) => {
	if (x.models === undefined) return [];
	const { total, without_price } = costs(x.models, prices);
	return [{ ...name(x), cost: total, without_price }];
}).sort((a, b) => b.cost - a.cost);

/** The saved prices, or undefined where there are none or the file is wrong: `tokens` says what is wrong with it. */
export const savedPrices = async (saved = SAVED_PRICES): Promise<Prices | undefined> => (existsSync(saved) ? readPrices(saved).catch(() => undefined) : undefined);

/** "3.95 at your prices", or null where no price fits. */
export function costLine(models: PerModel | undefined, prices: Prices | undefined): string | null {
	if (models === undefined || prices === undefined) return null;
	const { total, models: known, without_price } = costs(models, prices);
	return known.length === 0 ? null : `${total.toFixed(2)} at your prices${without_price.length > 0 ? `, without ${without_price.join(", ")}, as a price is missing` : ""}`;
}

/** What each project cost, the dearest first. */
export const projectCosts = (projects: Tokens["projects"], prices: Prices) => dearest(projects, prices, ({ project }) => ({ project }));
/** What each tag cost, the dearest first. A session with two tags counts for each. */
export const tagCosts = (tags: Tokens["tags"], prices: Prices) => dearest(tags ?? [], prices, ({ tag }) => ({ tag }));

/** ", 3.95", for a line that is long enough already. */
function sessionCost(models: PerModel, prices: Prices): string {
	const { total, without_price } = costs(models, prices);
	return without_price.length > 0 ? "" : `, cost ${total.toFixed(2)}`;
}

/** "20% more, 1.2M instead of 1.0M". */
function change(is: number, was: number, show: (n: number) => string): string {
	if (is === was) return `the same, ${show(is)}`;
	const percent = Math.round(Math.abs(is - was) / was * 100);
	return `${was === 0 ? "" : is >= was * 10 ? `${Math.round(is / was)} times as much, ` : `${percent === 0 ? "less than 1" : percent}% ${is > was ? "more" : "less"}, `}${show(is)} instead of ${show(was)}`;
}

/** The same tokens, and how they differ from those of the time before. */
export async function comparedTokens(config: ClientConfig, filter: Record<string, string | undefined>, pricesPath?: string, per?: Per, now = new Date()) {
	const { data, text } = await tokens(config, filter, false, pricesPath, per), before = timeBefore(data.since, data.until ?? null, now);
	const { data: past } = await tokens(config, { ...filter, ...before }, false, pricesPath), moment = (ts: string) => ts.slice(0, 16).replace("T", " ");
	const rows = COLUMNS.map(([name, key]) => [name, change(data.totals[key], past.totals[key], short)]);
	if (data.cost && past.cost) rows.push(["cost", change(data.cost.total, past.cost.total, (n) => n.toFixed(2))]);
	return { data: { ...data, compared: { ...before, totals: past.totals, ...(past.cost && { cost: past.cost }) } },
		text: [text, "", `Compared with ${moment(before.since)} to ${moment(before.until)} UTC`, ...rows.map(([name, said]) => `  ${name!.padStart(10)}  ${said}`)].join("\n") };
}

export function amountOf(text: string): number {
	if (!/^\d{1,7}(\.\d{1,2})?$/.test(text) || Number(text) === 0) throw new UsageError(`--budget must be an amount, such as 50 or 99.50, not "${text}"`);
	return Number(text);
}

/** Puts first how much of an amount is used. In a time that still runs, also what it comes to when it goes on like this. */
export function withAmount<T extends { data: { since: string; until?: string | null; cost?: { total: number; without_price: string[] } }; text: string }>(result: T, amount: number, now = new Date()) {
	const { since, until, cost } = result.data;
	if (cost === undefined) return result; // without prices it was refused before
	// In whole cents, so that what is used and what is left add up.
	const used = Math.round(cost.total * 100), left = Math.round(amount * 100) - used, money = (cents: number) => (cents / 100).toFixed(2);
	const from = Date.parse(since), gone = now.getTime() - from, end = until ? Date.parse(until) : 0;
	// The first day says too little about the rest.
	const expected = end > now.getTime() && gone >= 86_400_000 ? Math.round(used * (end - from) / gone) : undefined;
	return { data: { ...result.data, budget: { amount, left: left / 100, ...(expected !== undefined && { expected: expected / 100 }) } },
		text: [`${money(used)} of ${amount.toFixed(2)} used (${Math.floor(used / amount)}%), ${left < 0 ? `${money(-left)} over` : `${money(left)} left`}${cost.without_price.length > 0 ? `, without ${cost.without_price.join(", ")}, as a price is missing` : ""}`,
			...(expected === undefined ? [] : [`If it goes on like this, ${money(expected)} at the end of this time`]), "", result.text].join("\n") };
}

export async function tokens(config: ClientConfig, filter: Record<string, string | undefined>, csv: boolean, pricesPath?: string, per?: Per) {
	if (csv && pricesPath !== undefined) throw new UsageError("--csv has no models, so it can't be used with --prices");
	const prices = pricesPath === undefined ? undefined : await readPrices(pricesPath);
	const query = new URLSearchParams(Object.entries({ ...filter, per, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).filter((e): e is [string, string] => e[1] !== undefined));
	const counted = await api<Tokens>(config, `/x/tokens?${query}`, { timeoutMs: 120_000 }).catch((error) => { throw / 404: /.test(String(error)) ? new OldMemoryError() : error; });
	if (per !== undefined && counted.periods === undefined) throw new OldMemoryError();
	const cost = prices && { ...costs(counted.models, prices), projects: projectCosts(counted.projects, prices), ...(counted.tags && { tags: tagCosts(counted.tags, prices) }) }, data = { ...counted, ...(cost && { cost }) };
	const periods = data.periods?.map(({ start, ...sum }) => ({ day: start, ...sum }));
	if (csv) return { data, text: [`${per ?? "day"},input,output,cache_read,cache_write`, ...(periods ?? data.days).map((d) => [d.day, d.input, d.output, d.cache_read, d.cache_write].join(","))].join("\n") };
	const since = `Since ${data.since.slice(0, 16).replace("T", " ")} UTC${filter.until === undefined ? "" : `, until ${filter.until}`}`;
	if (data.totals.sessions === 0) return { data, text: `${since}: no tokens are stored. Only sessions of Claude Code, Cline, CodeBuddy Code, Codex CLI, Copilot CLI, Deep Agents Code, Factory droid, Gemini CLI, gptme, Grok Build, Hermes Agent, Kilo Code, Kimi Code, Letta Code, Mastra Code, Mistral Vibe, Oh My Pi, Open Interpreter, OpenClaw, opencode, OpenHands CLI, Pi and Qwen Code have them.\nRead those of earlier sessions on each machine with: bun client/ingest.ts --all` };
	const perPart = (title: string, list: { name: string; cost: number; without_price: string[] }[]) => ["", `  ${"cost".padStart(10)}  ${title}`, ...list.map((p) => `  ${p.cost.toFixed(2).padStart(10)}  ${p.name}${p.without_price.length > 0 ? `, without ${p.without_price.join(", ")}` : ""}`)];
	const { totals } = data, tags = data.tags ?? [], older = data.day_count - data.days.length;
	return { data, text: [`${since}: ${totals.sessions} session${totals.sessions === 1 ? "" : "s"}`, ...table("all", [["together", totals]]),
		...(cost ? ["", `  ${"cost".padStart(10)}  at your prices`, ...[...cost.models, { model: "together", cost: cost.total }].map((m) => `  ${m.cost.toFixed(2).padStart(10)}  ${m.model}`),
			...(cost.without_price.length > 0 ? [`  Not in it, as a price is missing: ${cost.without_price.join(", ")}`] : []),
			...(cost.projects.length > 1 ? perPart("project", cost.projects.map((p) => ({ ...p, name: p.project }))) : []),
			...(cost.tags && cost.tags.length > 0 ? perPart("tag", cost.tags.map((t) => ({ ...t, name: `#${t.tag}` }))) : [])] : []),
		...table("model", data.models.map((m) => [m.model, m])), ...(periods ? table(per === "week" ? "week from" : "month", periods.map((p) => [p.day, p])) : table("day", data.days.map((d) => [d.day, d]))),
		...(older > 0 && !periods ? [`  ${older} earlier days are not shown. See them with --until`] : []),
		...table("project", data.projects.map((p) => [p.project, p])), ...table("tag", tags.map((t) => [`#${t.tag}`, t])), ...(tags.length > 1 ? ["  A session with two tags counts for each"] : []), ...table("AI tool", data.clients.map((c) => [c.client, c])),
		...(data.machines.length > 1 ? table("machine", data.machines.map((m) => [m.machine, m])) : []),
		...(totals.sessions > 1 ? table("session with most output", (data.sessions ?? []).map((s) => [`${s.project}  ${(s.first_prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}  ${s.session_id}${prices && s.models ? sessionCost(s.models, prices) : ""}`, s])) : [])].join("\n") };
}
