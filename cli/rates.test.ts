import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { dailyBackup, readExport } from "../server/transfer";
import { handleXm, migrateXm } from "../server/xm";
import { exportTo, importFrom } from "./files";
import { hoursBy } from "./hours";
import { rateFor, savedRates, saveRate } from "./rates";
import { renameTag, tag, tags } from "./tag";

let dir: string, sql: Db, other: Db;
const serve = (db: () => Db) => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(db(), request, new URL(request.url).pathname) });
const server = serve(() => sql), second = serve(() => other);
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" }, copy = { url: `http://127.0.0.1:${second.port}`, token: "t" };

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-rates-"));
	[sql, other] = await Promise.all([openBuiltIn(join(dir, "a")), openBuiltIn(join(dir, "b"))]);
	await Promise.all([migrateXm(sql), migrateXm(other)]);
	const events = ["one", "two", "three"].flatMap((id, i) => [0, 10].map((minute) => ({ uuid: `${id}-${minute}`, session_id: `${id}-session`, project: "p", ts: `2026-01-05T1${i}:${String(minute).padStart(2, "0")}:00Z`, kind: "prompt", text: id, machine: "m" })));
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events }) });
	await tag(config, "one-session", ["acme"], false);
	await tag(config, "two-session", ["shop"], false);
}, 60_000);
afterAll(async () => { await server.stop(true); await second.stop(true); await sql.close(); await other.close(); await rm(dir, { recursive: true }); });

test("saves a rate for each tag, and takes it off", async () => {
	expect((await saveRate(config, "#Acme", "90")).text).toBe("#acme costs 90 an hour now. Use it with: extra-memory hours --tag acme --rate saved");
	await saveRate(config, "later", "60.5");
	await saveRate(config, "gone", "1");
	expect((await saveRate(config, "gone", "none")).text).toBe("#gone has no rate any more.");
	expect([...await savedRates(config)]).toEqual([["acme", 90], ["later", 60.5]]);
	expect((await tags(config, undefined)).text).toMatch(/^#acme  1 session, last on 2026-01-05, 90 an hour\n#shop  1 session, last on 2026-01-05\n#later  no session yet, 60.5 an hour$/m);
	for (const body of [{ tag: "acme" }, { rate: 5 }, { tag: "a b", rate: 5 }, ...[0, -1, 1.234, 1e9, "90"].map((rate) => ({ tag: "acme", rate }))]) expect((await fetch(`${config.url}/x/tags/rates`, { method: "POST", body: JSON.stringify(body) })).status).toBe(400);
	await expect(saveRate(config, "acme", "ten")).rejects.toThrow("--rate must be");
});
test("--rate saved takes the rate of the tag, and --by tag that of each", async () => {
	expect([await rateFor(config, "saved", "ACME"), await rateFor(config, "12", undefined), await rateFor(config, undefined, "acme")]).toEqual([90, 12, undefined]);
	await expect(rateFor(config, "saved", "shop")).rejects.toThrow("#shop has no saved rate");
	await expect(rateFor(config, "saved", undefined)).rejects.toThrow("whose rate");
	const range = { since: "2026-01-05", until: "2026-01-06" }, { data, text } = await hoursBy(config, range, "tag", false, await savedRates(config));
	expect(data.groups).toEqual([{ name: "acme", seconds: 600, sessions: 1, prompts: 2, rate: 90, amount: 15 }, { name: "shop", seconds: 600, sessions: 1, prompts: 2 }, { name: null, seconds: 600, sessions: 1, prompts: 2 }] as any);
	expect(text).toStartWith("0h 30m in all. Pauses of more than 15 minutes are not counted.\n\n  0h 10m  15.00  #acme  1 session, 2 prompts\n  0h 10m         #shop");
	expect((await hoursBy(config, range, "tag", true, await savedRates(config))).text).toBe("tag,hours,sessions,prompts,amount\nacme,0.17,1,2,15.00\nshop,0.17,1,2,\n,0.17,1,2,");
});
test("exports, backups and a new name of the tag keep the rate", async () => {
	const file = join(dir, "all.gz");
	await exportTo(config, file, false);
	await saveRate(copy, "later", "70");
	await importFrom(copy, file);
	expect([...await savedRates(copy)]).toEqual([["acme", 90], ["later", 70]]);
	const backup = (await dailyBackup(sql, dir))!, parts = await Array.fromAsync(readExport(backup));
	expect(parts.find((p) => p.part === "tag_rates")?.rows).toEqual(["acme 90", "later 60.5"] as any);
	await renameTag(config, "acme", "acme-inc");
	await renameTag(config, "later", "acme-inc");
	expect([...await savedRates(config)]).toEqual([["acme-inc", 90]]);
});
test("an older memory has no rates", async () => {
	const old = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ error: "not found" }, { status: 404 }) });
	try { expect((await savedRates({ url: `http://127.0.0.1:${old.port}`, token: "t" })).size).toBe(0); } finally { await old.stop(true); }
});
