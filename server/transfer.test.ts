import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { databases } from "../test/databases";
import { openBuiltIn, type Db } from "./db";
import { isSetting, backupsToKeep, dailyBackup, exportPage, readExport, writeExport } from "./transfer";
import { handleXm, migrateXm } from "./xm";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "xm-transfer-")); });
afterAll(() => rm(dir, { recursive: true, force: true }));

const call = async (sql: Db, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
	const request = new Request(`http://x${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
	const response = await handleXm(sql, request, new URL(request.url).pathname);
	return { status: response.status, body: await response.json() as any };
};
const event = (n: number, session_id: string) => ({ uuid: `t${String(n).padStart(5, "0")}`, session_id, ts: new Date(1.7e12 + n * 1000).toISOString(),
	kind: n % 2 ? "reply" : "prompt", tool: null, text: `text 😀 ${n}`, project: "p", cwd: null, machine: "m", account: null, client: "codex" });

describe.each(databases)("export and import on %s", (name, open) => {
	let sql: Db, other: Db;
	beforeAll(async () => {
		[sql, other] = [await open(), await databases[0][1]()];
		await sql.unsafe("DROP SCHEMA IF EXISTS xm CASCADE");
		for (const db of [sql, other]) await migrateXm(db);
	});
	afterAll(async () => { await sql?.close(); await other?.close(); });

	test("everything arrives, twice changes nothing, and deleted sessions stay deleted", async () => {
		await call(sql, "/x/ingest", { events: Array.from({ length: 1500 }, (_, n) => event(n, n < 1498 ? "keep" : "gone")) });
		await call(sql, "/x/session?id=gone", undefined, "DELETE");
		for (const fields of [{ task: "a", status: "todo" }, { task: "a", status: "doing" }, { note: "n" }]) await call(sql, "/x/work-state", { project: "p", list: "l", fields });
		const file = join(dir, `${name}.gz`);
		expect(await writeExport(file, (part, after) => exportPage(sql, part, after))).toEqual({ deleted: 1, lists: 3, events: 1498 });
		expect((await stat(file)).mode & 0o777).toBe(0o600);

		for (const added of [{ deleted: 1, lists: 3, events: 1498 }, { deleted: 0, lists: 0, events: 0 }]) {
			const sum = { deleted: 0, lists: 0, events: 0 };
			for await (const { part, rows } of readExport(file)) {
				if (isSetting(part)) continue;
				const { status, body } = part === "events" ? await call(other, "/x/ingest", { events: rows }) : await call(other, "/x/import", { part, rows });
				expect(status).toBe(200);
				sum[part] += body.inserted;
			}
			expect(sum).toEqual(added);
		}
		for (const path of ["/x/session?id=keep&limit=1000", "/x/work-state?project=p", "/x/context?project=p"]) {
			const [a, b] = [await call(sql, path), await call(other, path)];
			// JavaScript times have milliseconds, Postgres has microseconds.
			expect(b).toEqual(a);
		}
		expect((await call(other, "/x/ingest", { events: [event(1499, "gone")] })).body.inserted).toBe(0);
	}, 20_000);
	test("export, import and export again gives the same lines and the same sessions", async () => {
		const [from, to] = [await databases[0][1](), await databases[0][1]()];
		const source = name === databases[0][0] ? from : sql;
		await source.unsafe("DROP SCHEMA IF EXISTS xm CASCADE");
		for (const db of [source, to]) await migrateXm(db);
		// Ids are random, so a file is not in the order in which things happened. The session moves to another project halfway.
		const ids = Array.from({ length: 2400 }, () => crypto.randomUUID());
		const events = ids.map((uuid, n) => ({ ...event(n, n % 3 ? "moves" : "stays"), uuid, project: n % 3 && n > 1200 ? "a" : "p", cwd: n % 3 && n > 1200 ? "/w/a" : "/w/p",
			tool: n % 2 ? null : "Bash", kind: n % 2 ? "reply" : "tool", account: n % 5 ? null : "me",
			text: ["  spaces \n", "\u2028 é 😀 \\ \" \t", `export TOKEN=${"ghp_" + "a1B2".repeat(9)}`, "password=hunter2hunter2 and --password hunter2hunter2", "\r\nend\r"][n % 5] }));
		for (let i = 0; i < events.length; i += 200) await call(source, "/x/ingest", { events: events.slice(i, i + 200) });
		for (const note of ["1", "2", "3"]) await call(source, "/x/work-state", { project: "p", list: "l", fields: { task: note, b: { z: 1, a: [null, "😀"] } } });
		await source`DELETE FROM xm.work_state WHERE fields->>'task' = '2'`;
		const lines = async (db: Db, file: string) => {
			await writeExport(join(dir, file), (part, after) => exportPage(db, part, after));
			return Buffer.from(Bun.gunzipSync(await Bun.file(join(dir, file)).bytes())).toString().split("\n").slice(1);
		};
		const first = await lines(source, `${name}-1.gz`);
		for await (const { part, rows } of readExport(join(dir, `${name}-1.gz`))) {
			expect((part === "events" ? await call(to, "/x/ingest", { events: rows }) : await call(to, "/x/import", { part, rows })).status).toBe(200);
		}
		expect(await lines(to, `${name}-2.gz`)).toEqual(first);
		const sessions = (db: Db) => db`SELECT session_id, project, cwd, first_ts, last_ts, first_prompt, last_reply, events FROM xm.sessions ORDER BY session_id`;
		expect(await sessions(to)).toEqual(await sessions(source));
		await from.close(); await to.close();
	}, 30_000);
	test("wrong requests are refused", async () => {
		for (const path of ["/x/export", "/x/export?part=x"]) expect((await call(sql, path)).status).toBe(400);
		for (const body of [{ part: "events", rows: [] }, { part: "lists", rows: [{}] }, { part: "deleted", rows: [null] }, { part: "lists" }]) {
			expect((await call(sql, "/x/import", body)).status).toBe(400);
		}
	});
	test("an empty memory is not backed up", async () => {
		const empty = await databases[0][1]();
		await migrateXm(empty);
		expect(await dailyBackup(empty, join(dir, "empty"))).toBeNull();
		await empty.close();
	}, 20_000);
	test("one backup a day, and the newest 7 are kept", async () => {
		const folder = join(dir, `backups-${name}`);
		const day = Date.parse("2026-01-01T00:00:00Z");
		await Bun.write(join(folder, "mine.txt"), "x");
		for (let i = 0; i < 9; i++) expect(await dailyBackup(sql, folder, day + i * 86_400_000)).not.toBeNull();
		expect(await dailyBackup(sql, folder, day + 8.5 * 86_400_000)).toBeNull();
		const names = (await readdir(folder)).sort();
		expect(names).toHaveLength(8);
		expect(names[0]).toBe("extra-memory-20260103T000000Z.jsonl.gz");
		await dailyBackup(sql, folder, day + 9 * 86_400_000, 2);
		expect((await readdir(folder)).sort()).toEqual(["extra-memory-20260109T000000Z.jsonl.gz", "extra-memory-20260110T000000Z.jsonl.gz", "mine.txt"]);
		// An unreadable password stops the backup. It must not be written in the open, nor delete an older one.
		await expect(dailyBackup(sql, folder, day + 10 * 86_400_000, 2, join(dir, "no-password"))).rejects.toThrow("password file");
		expect(await readdir(folder)).toHaveLength(3);
		await Bun.write(join(dir, "daily-password"), "correct horse battery");
		await dailyBackup(sql, folder, day + 10 * 86_400_000, 2, join(dir, "daily-password"));
		expect((await readdir(folder)).sort()).toEqual(["extra-memory-20260110T000000Z.jsonl.gz", "extra-memory-20260111T000000Z.jsonl.gz.enc", "mine.txt"]);
	}, 20_000);
});

test("an encrypted export needs its password, and any change is an error", async () => {
	const file = join(dir, "secret.enc"), password = join(dir, "password"), wrong = join(dir, "wrong");
	await Bun.write(password, "correct horse battery\n");
	await Bun.write(wrong, "another password");
	const ids = Array.from({ length: 10_000 }, () => ({ session_id: crypto.randomUUID(), deleted_at: "2026-01-01T00:00:00.000Z" }));
	await writeExport(file, async (part) => ({ rows: part === "deleted" ? ids : [], next: null }), [], "correct horse battery");
	const read = async (path: string, passwordFile?: string) => (await Array.fromAsync(readExport(path, passwordFile))).flatMap(({ rows }) => rows as unknown[]);
	expect(await read(file, password)).toEqual(ids);
	await expect(read(file)).rejects.toThrow("--password-file");
	await expect(read(file, wrong)).rejects.toThrow("wrong password");
	await expect(read(file, join(dir, "none"))).rejects.toThrow("Cannot read the password file");
	const bytes = await Bun.file(file).bytes(), chunk = 65_536 + 16, head = 24;
	expect(bytes.length).toBeGreaterThan(head + 2 * chunk);
	const changed = { cut: bytes.slice(0, head + chunk), flipped: bytes.with(head + chunk + 5, bytes[head + chunk + 5] ^ 1),
		swapped: Buffer.concat([bytes.slice(0, head), bytes.slice(head + chunk, head + 2 * chunk), bytes.slice(head, head + chunk), bytes.slice(head + 2 * chunk)]) };
	for (const [name, content] of Object.entries(changed)) {
		await Bun.write(join(dir, name), content);
		await expect(read(join(dir, name), password)).rejects.toThrow("the file was changed");
	}
}, 30_000);
test("encryption keeps every length whole, also as a filter", async () => {
	const password = join(dir, "filter-password");
	await Bun.write(password, "correct horse battery\n");
	const filter = async (mode: string, input: Uint8Array, env: Record<string, string>) => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "encrypt.ts"), mode], { env, stdin: input, stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(proc.stdout).bytes(), new Response(proc.stderr).text(), proc.exited]);
		return { out, err, code };
	};
	for (const length of [0, 1, 65_536, 65_537, 300_000]) {
		const input = crypto.getRandomValues(new Uint8Array(Math.min(length, 65_536))), data = Buffer.concat(Array(Math.ceil(length / 65_536)).fill(input)).subarray(0, length);
		// The container gets the password itself, the host reads the file.
		const closed = await filter("encrypt", data, { XM_BACKUP_PASSWORD: "correct horse battery" });
		expect(closed).toMatchObject({ code: 0, err: "" });
		const opened = await filter("decrypt", closed.out, { XM_BACKUP_PASSWORD_FILE: password });
		expect(opened).toMatchObject({ code: 0, err: "" });
		expect(Buffer.from(opened.out).equals(data)).toBe(true);
	}
	expect(await filter("encrypt", Buffer.from("x"), { XM_BACKUP_PASSWORD: "short" })).toMatchObject({ code: 1, err: expect.stringContaining("at least 12") });
	expect(await filter("encrypt", Buffer.from("x"), {})).toMatchObject({ code: 1, err: expect.stringContaining("not set") });
	expect(await filter("decrypt", Buffer.from("x"), { XM_BACKUP_PASSWORD_FILE: password })).toMatchObject({ code: 1, err: expect.stringContaining("not a file") });
}, 60_000);
test("a wrong number of backups to keep is refused", () => {
	expect([backupsToKeep(undefined), backupsToKeep(""), backupsToKeep("3")]).toEqual([7, 7, 3]);
	for (const wrong of ["0", "-1", "2.5", "all"]) expect(() => backupsToKeep(wrong)).toThrow("XM_BACKUP_KEEP");
});
test("the folders that hold projects, the private ones and the pins come first", async () => {
	const file = join(dir, "folders.gz");
	await writeExport(file, async () => ({ rows: [], next: null }), ["a/b"], undefined, ["c"], ["s1"], ["2027-01-01T00:00:00Z s1"], ["acme a b"]);
	expect(await Array.fromAsync(readExport(file))).toEqual([{ part: "project_folders", rows: ["a/b"] }, { part: "private_folders", rows: ["c"] }, { part: "pinned_sessions", rows: ["s1"] }, { part: "pin_ends", rows: ["2027-01-01T00:00:00Z s1"] }, { part: "project_tags", rows: ["acme a b"] }]);
});
test("a cut or foreign file is an error", async () => {
	const file = join(dir, "whole.gz"), read = async (path: string) => { for await (const _ of readExport(path)); };
	await writeExport(file, async (part) => ({ rows: part === "deleted" ? [{ session_id: crypto.randomUUID(), deleted_at: "2026-01-01T00:00:00.000Z" }] : [], next: null }));
	await read(file);
	const bytes = await Bun.file(file).bytes();
	await Bun.write(join(dir, "cut.gz"), bytes.slice(0, bytes.length - 20));
	await expect(read(join(dir, "cut.gz"))).rejects.toThrow();
	await Bun.write(join(dir, "other.gz"), Bun.gzipSync('{"a":1}\n'));
	await expect(read(join(dir, "other.gz"))).rejects.toThrow("not an extra-memory file");
	await Bun.write(join(dir, "text.gz"), "hello");
	await expect(read(join(dir, "text.gz"))).rejects.toThrow();
});
test("the example of the format's reference is a valid file, also without compression", async () => {
	const example = (await Bun.file(join(import.meta.dir, "..", "docs", "reference", "memory-file.md")).text()).match(/```json\n([^]*?)```/)![1];
	const lines = example.trimEnd().split("\n"), read = async (text: string) => {
		const file = join(dir, "example.jsonl");
		await Bun.write(file, text);
		return (await Array.fromAsync(readExport(file))).map(({ part, rows }) => [part, rows.length]);
	};
	expect(await read(example)).toEqual([["project_folders", 1], ["private_folders", 1], ["pinned_sessions", 1], ["deleted", 1], ["lists", 1], ["events", 3]]);
	const [head, deleted, list, event, , , end] = lines;
	for (const [text, message] of [
		[[head, deleted, list], '"end", is missing'], [[head, event, end], "should hold 1 lines of deleted, and holds 0"], [[head, "{", end], "line 2 is not valid JSON"],
		[[head, "null", end], "line 2 is not a JSON object"], [[head, deleted, event.replace("2026-", "in "), end], "line 3: ts must"], [[head, event.replace('"prompt"', '"question"')], "line 2: kind must"],
		[[head, event.replace('"events"', '"notes"')], "line 2: part must"], [[head, list.replace(/"fields":\{.*?\}/, '"fields":[]')], "line 2: fields must"], [[head, '{"end":{}}', event], "line 3 comes after"],
		[[head.replace(":1,", ":2,"), end], "from a newer version"], [[event], "not an extra-memory file"],
	] as const) await expect(read(text.join("\n"))).rejects.toThrow(message);
});
test("a failed export leaves no file behind", async () => {
	const file = join(dir, "failed.gz");
	await expect(writeExport(file, async () => { throw new Error("no"); })).rejects.toThrow("no");
	expect((await readdir(dir)).filter((n) => n.startsWith("failed"))).toEqual([]);
});
test("the built-in database refuses a second user, and survives a killed process", async () => {
	const folder = join(dir, "db");
	const child = Bun.spawn([process.execPath, "-e", `const { openBuiltIn } = await import(${JSON.stringify(join(import.meta.dir, "db.ts"))});
		const db = await openBuiltIn(${JSON.stringify(folder)});
		await db.unsafe("CREATE TABLE t (n int)");
		await db\`INSERT INTO t VALUES (\${42})\`;
		console.log("ready"); await Bun.sleep(60_000);`], { stdout: "pipe" });
	const { value } = await child.stdout.getReader().read();
	expect(new TextDecoder().decode(value)).toContain("ready");
	await expect(openBuiltIn(folder)).rejects.toThrow("already in use");
	child.kill("SIGKILL");
	await child.exited;
	const db = await openBuiltIn(folder);
	expect(await db`SELECT n FROM t`).toEqual([{ n: 42 }]);
	await db.close();
}, 30_000);
