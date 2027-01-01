import { expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { amountOf, comparedTokens, costLine, costs, savedPrices, pricesAt, readPrices, savePrices, short, tokenLine, tokens, withAmount } from "./tokens";

test("shows the tokens per model, day and project", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-tokens-")), sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	const post = (path: string, body: unknown) => fetch(`${config.url}${path}`, { method: "POST", body: JSON.stringify(body) });
	try {
		const filter = { since: "2026-04-01" };
		expect((await tokens(config, filter, false)).text).toContain("no tokens are stored");
		await post("/x/ingest", { events: [{ uuid: "a", session_id: "a", project: "shop", ts: "2026-05-01T12:00:00Z", kind: "prompt", text: "hi", machine: "m", client: "codex" }] });
		await post("/x/tokens", { counts: [{ uuid: "1", session_id: "a", ts: "2026-05-01T12:00:00Z", model: "gpt-x", input: 1234, output: 56, cache_read: 7_890_000, cache_write: 0 }] });
		const { text } = await tokens(config, filter, false);
		expect(text).toStartWith("Since 2026-04-01 00:00 UTC: 1 session\n\n   new input      output  from cache    to cache  all\n        1.2k          56        7.9M           0  together\n");
		for (const name of ["model\n", "gpt-x\n", "day\n", "2026-05-01\n", "project\n", "shop\n", "AI tool\n", "codex"]) expect(text).toContain(`  ${name}`);
		expect(text).not.toContain("machine"); // there is only one
		expect(text).not.toContain("session with most"); // the same
		await post("/x/ingest", { events: [{ uuid: "b", session_id: "0123456789", project: "shop", ts: "2026-05-01T12:00:00Z", kind: "prompt", text: "fix\nthe  tunnel", machine: "m", client: "codex" }] });
		await post("/x/tokens", { counts: [{ uuid: "2", session_id: "0123456789", ts: "2026-04-01T12:00:00Z", model: "gpt-x", input: 1, output: 560, cache_read: 0, cache_write: 0 }] });
		expect((await tokens(config, filter, false)).text).toMatch(/session with most output\n +1 +560 +0 +0  shop  fix the tunnel  0123456789\n +1\.2k +56 .* shop  hi  a$/);
		const prices = join(dir, "prices.json");
		await writeFile(prices, '{"gpt": {"input": 2, "output": 10, "cache_read": 0.5}}');
		const priced = await tokens(config, filter, false, prices);
		expect(priced.text).toContain("\n\n        cost  at your prices\n        3.95  gpt-x\n        3.95  together\n\n");
		expect(priced.data).toMatchObject({ cost: { models: [{ model: "gpt-x" }], without_price: [] } });
		await post("/x/ingest", { events: [{ uuid: "c", session_id: "c", project: "blog", ts: "2026-02-01T12:00:00Z", kind: "prompt", text: "hi", machine: "m", client: "codex" }] });
		await post("/x/tokens", { counts: [{ uuid: "3", session_id: "c", ts: "2026-02-01T12:00:00Z", model: "gpt-x", input: 5_000_000, output: 0, cache_read: 0, cache_write: 0 }, { uuid: "4", session_id: "c", ts: "2026-02-01T12:00:00Z", model: "other", input: 1, output: 0, cache_read: 0, cache_write: 0 }] });
		expect((await tokens(config, { since: "2026-01-01" }, false, prices)).text).toContain("missing: other\n\n        cost  project\n       10.00  blog, without other\n        3.95  shop\n\n");
		expect(priced.text).not.toContain("tag");
		await post("/x/session/tag", { id: "c", add: ["acme"] });
		await post("/x/session/tag", { id: "a", add: ["acme", "x"] });
		const tagged = (await tokens(config, { since: "2026-01-01" }, false, prices)).text;
		expect(tagged).toMatch(/shop {2}hi {2}a, cost 3\.95\n/);
		expect(tagged).toMatch(/blog {2}hi {2}c$/m); // a price is missing
		expect(tagged).toContain("\n\n        cost  tag\n       13.95  #acme, without other\n        3.95  #x\n\n");
		expect(tagged).toMatch(/ to cache {2}tag\n.* #acme\n.* #x\n {2}A session with two tags counts for each\n/);
		expect(tokens(config, filter, true, prices)).rejects.toThrow("--csv");
		expect((await tokens(config, filter, true)).text).toBe("day,input,output,cache_read,cache_write\n2026-05-01,1234,56,7890000,0\n2026-04-01,1,560,0,0");
		expect((await tokens(config, filter, true, undefined, "month")).text).toBe("month,input,output,cache_read,cache_write\n2026-05,1234,56,7890000,0\n2026-04,1,560,0,0");
		const weeks = (await tokens(config, filter, false, undefined, "week")).text;
		expect(weeks).toMatch(/week from\n.* 2026-04-27\n.* 2026-03-30\n/);
		expect(weeks).not.toContain("  day\n");
		const compared = await comparedTokens(config, { since: "2026-05-01", until: "2026-06-01" }, prices);
		expect(compared.text).toEndWith("\n\nCompared with 2026-04-01 00:00 to 2026-05-01 00:00 UTC\n   new input  1234 times as much, 1.2k instead of 1\n      output  90% less, 56 instead of 560\n  from cache  7.9M instead of 0\n    to cache  the same, 0\n        cost  705 times as much, 3.95 instead of 0.01");
		expect(compared.data.compared).toMatchObject({ since: "2026-04-01T00:00:00.000Z", totals: { output: 560 } });
	} finally { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); }
}, 30_000);
test("an older memory says so", async () => {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ error: "not found" }, { status: 404 }) });
	try { expect(tokens({ url: `http://127.0.0.1:${server.port}`, token: "t" }, {}, false)).rejects.toThrow(expect.objectContaining({ name: "Error" })); } finally { await server.stop(); }
});
test("one session fits in a line", () => { expect(tokenLine({ input: 1234, output: 56, cache_read: 7_890_000, cache_write: 0, models: ["a", "b"] })).toBe("1.2k new input, 56 output, 7.9M from cache, 0 to cache (a, b)"); });
test("numbers are short", () => { expect([0, 999, 1000, 1234, 99_949, 99_951, 999_700, 1_250_000, 250_000_000, 3_100_000_000].map(short)).toEqual(["0", "999", "1.0k", "1.2k", "99.9k", "100k", "1.0M", "1.3M", "250M", "3.1B"]); });
test("the longest name gives the price, and a missing one is told", () => {
	const m = (model: string, cache_write = 0) => ({ model, sessions: 1, input: 1_000_000, output: 2_000_000, cache_read: 0, cache_write });
	const prices = { claude: { input: 1, output: 1 }, "Claude-Opus": { input: 5, output: 25 } };
	expect(costs([m("claude-haiku"), m("claude-opus-5"), m("claude-x", 1), m("gpt")], prices)).toEqual({ total: 58, models: [{ model: "claude-opus-5", cost: 55 }, { model: "claude-haiku", cost: 3 }], without_price: ["claude-x", "gpt"] });
});
test("a wrong file of prices says what is wrong", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-prices-")), path = join(dir, "p.json");
	try {
		expect(readPrices(path)).rejects.toThrow("can't be read (ENOENT)");
		for (const [text, why] of [["{", "is no JSON"], ["[]", "names no model"], ["{}", "names no model"], ['{"a": 1}', "has no prices for a"], ['{"a": {"in": 1}}', 'has a wrong "in" for a'], ['{"a": {"input": -1}}', 'has a wrong "input" for a'], ['{"a": {"input": "1"}}', 'has a wrong "input" for a']]) {
			await writeFile(path, text);
			await expect(readPrices(path)).rejects.toThrow(why);
		}
	} finally { await rm(dir, { recursive: true }); }
});
test("saved prices count without being named, but not for a spreadsheet", async () => {
	const home = await mkdtemp(join(tmpdir(), "xm-saved-")), file = join(home, "p.json"), saved = join(home, ".extra-memory", "prices.json");
	const sum = { sessions: 1, input: 1_000_000, output: 0, cache_read: 0, cache_write: 0 }, counted = { since: "2026-01-01T00:00:00Z", totals: sum, day_count: 1, days: [{ ...sum, day: "2026-01-02" }], models: [{ ...sum, model: "gpt-x" }], projects: [], clients: [], machines: [] };
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => Response.json(request.url.includes("/x/session")
		? { session: { session_id: "s", project: "p", machine: "m", first_ts: "2026-01-02T00:00:00Z", last_ts: "2026-01-02T00:00:00Z", events: 0, first_prompt: null, tokens: { ...sum, models: ["gpt-x"], per_model: [{ ...sum, model: "gpt-x" }] } }, total: 0, next_offset: null, events: [] } : counted) });
	const run = async (...args: string[]) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), ...(args[0] === "session" ? [] : ["tokens"]), ...args], { env: { PATH: process.env.PATH!, HOME: home, XM_URL: `http://127.0.0.1:${server.port}`, XM_TOKEN: "t" }, stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	try {
		expect((await run()).out).not.toContain("cost");
		expect((await run("session", "ssss")).out).not.toContain("Cost");
		expect(() => pricesAt("saved", saved)).toThrow("no prices are saved");
		expect(await run("--save")).toMatchObject({ code: 2, err: expect.stringContaining("give both") });
		expect(await run("--budget", "5")).toMatchObject({ code: 2, err: expect.stringContaining("needs the prices") });
		await writeFile(file, "{");
		expect(await run("--prices", file, "--save")).toMatchObject({ code: 2 });
		expect(stat(saved)).rejects.toThrow(); // a wrong file is not kept
		await writeFile(file, '{"gpt": {"input": 2}}');
		expect(await run("--prices", file, "--save")).toMatchObject({ code: 0, out: expect.stringContaining(`delete ${saved}`) });
		expect((await stat(saved)).mode & 0o777).toBe(0o600);
		await rm(file);
		expect((await run()).out).toContain("2.00  gpt-x");
		expect((await run("session", "ssss")).out).toContain("to cache (gpt-x)\nCost: 2.00 at your prices\n");
		expect((await run("--budget", "5")).out).toStartWith("2.00 of 5.00 used (40%), 3.00 left\n\nSince ");
		expect((await run("--budget", "5", "--csv")).code).toBe(2);
		expect((await run("--csv")).out).toBe("day,input,output,cache_read,cache_write\n2026-01-02,1000000,0,0,0\n");
		expect(pricesAt("saved", saved)).toBe(saved);
		await savePrices(saved, saved);
		expect(await savedPrices(saved)).toEqual({ gpt: { input: 2 } });
		await writeFile(file, "{");
		expect([await savedPrices(file), await savedPrices(join(home, "none"))]).toEqual([undefined, undefined]);
		expect(await readPrices(saved)).toEqual({ gpt: { input: 2 } });
	} finally { await server.stop(true); await rm(home, { recursive: true }); }
}, 30_000);
test("a budget says what is used, left and to be expected", () => {
	expect([amountOf("50"), amountOf("99.5")]).toEqual([50, 99.5]);
	for (const wrong of ["0", "-5", "5€", "", "1e3"]) expect(() => amountOf(wrong)).toThrow("--budget must be");
	const month = (total: number, without_price: string[] = []) => ({ data: { since: "2026-06-01T00:00:00Z", until: "2026-07-01T00:00:00Z", cost: { total, without_price } }, text: "rest" }), on = (day: string) => new Date(`2026-${day}T00:00:00Z`);
	expect(withAmount(month(20), 50, on("06-11"))).toMatchObject({ data: { budget: { amount: 50, left: 30, expected: 60 } }, text: "20.00 of 50.00 used (40%), 30.00 left\nIf it goes on like this, 60.00 at the end of this time\n\nrest" });
	expect(withAmount(month(50.014, ["x"]), 50, on("07-02")).text).toBe("50.01 of 50.00 used (100%), 0.01 over, without x, as a price is missing\n\nrest");
	expect(withAmount(month(20), 50, new Date("2026-06-01T20:00:00Z")).text).not.toContain("like this");
	expect(withAmount({ ...month(20), data: { ...month(20).data, until: null } }, 50, on("06-11")).text).not.toContain("like this");
});
test("the cost of a session fits in a line, and needs a price that fits", () => {
	const m = (model: string) => ({ model, input: 1_000_000, output: 0, cache_read: 0, cache_write: 0 }), prices = { gpt: { input: 2 } };
	expect(costLine([m("gpt-x")], prices)).toBe("2.00 at your prices");
	expect(costLine([m("gpt-x"), m("other")], prices)).toBe("2.00 at your prices, without other, as a price is missing");
	expect([costLine([m("other")], prices), costLine(undefined, prices), costLine([m("gpt-x")], undefined)]).toEqual([null, null, null]);
});
