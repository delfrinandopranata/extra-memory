import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuiltIn, type Db } from "../server/db";
import { handleXm, migrateXm } from "../server/xm";
import { why, writerOf } from "./why";

test("the writer of a line is the first that added it since it was last taken away", () => {
	const at = (n: number, diff: string) => ({ ts: `2026-01-01T10:0${n}:00Z`, diff });
	expect(writerOf([at(2, "+\tx = 1;\n+y"), at(1, "+x = 1;")], "x = 1;")?.ts).toContain("10:01");
	expect(writerOf([at(1, "+x = 1;"), at(2, "-x = 1;\n+x = 2;"), at(3, "-x = 2;\n+x = 1;")], "x = 1;")?.ts).toContain("10:03");
	expect(writerOf([at(1, "+x = 1;"), at(2, "-x = 1;\n y\n+  x = 1;")], "x = 1;")?.ts).toContain("10:01"); // only moved
	expect(writerOf([at(1, " x = 1;\n+x = 10;"), at(2, "-x = 1;")], "x = 1;")).toBeNull();
});

let dir: string, sql: Db;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handleXm(sql, request, new URL(request.url).pathname) });
const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
const LINE = 'say("hä\\n", 1);';
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "xm-why-"));
	sql = await openBuiltIn(join(dir, "db"));
	await migrateXm(sql);
	await Bun.write(join(dir, "src/a.ts"), `one\n\n\t${LINE}\n}\nby hand();\n`);
	const write = (path: string, text: string) => JSON.stringify({ file_path: path, content: text });
	const rows: [string, string, string, object?][] = [["s-1", "prompt", "start the work"], ["s-1", "reply", "Started."], ["s-1", "prompt", "greet\nthe user"], ["s-1", "reply", "I will write it."],
		["s-1", "tool", write("/w/shop/src/a.ts", `one\n\t${LINE}`), { tool: "Write" }], ["s-1", "reply", "It greets now."], ["s-1", "prompt", "thanks"], ["s-1", "reply", "Welcome."],
		["s-2", "prompt", "write a again"], ["s-2", "tool", write("/w/shop/src/a.ts", `one\n\n${LINE}`), { tool: "Write" }], ["s-2", "tool", write("/w/shop/src/b.ts", LINE), { tool: "Write" }], ["s-2", "tool", `echo '${LINE}' by hand(); src/a.ts`, { tool: "Bash" }]];
	await fetch(`${config.url}/x/ingest`, { method: "POST", body: JSON.stringify({ events: rows.map(([session_id, kind, text, more], n) => ({ uuid: `u-${n}`, session_id, project: "shop", cwd: "/w/shop", client: "codex", ts: `2026-01-01T10:${10 + n}:00Z`, kind, text, machine: "m", ...more })) }) });
}, 30_000);
afterAll(async () => { await server.stop(true); await sql.close(); await rm(dir, { recursive: true }); });

test("names the session that wrote a line, what was asked and what came of it", async () => {
	const found = await why(config, "src/a.ts", ` ${LINE} `, { project: "shop" });
	expect(found.text).toBe(`src/a.ts\n  ${LINE}\n\nWritten 2026-01-01 10:14 on m (codex), project shop\n  session s-1\n  event u-4\n\nAsked:\n  greet\n  the user\n\nAnswered:\n  It greets now.`);
	expect(found.data).toMatchObject({ path: "src/a.ts", line: null, text: LINE, change: { event: "u-4", session_id: "s-1", machine: "m" }, prompt: { event: "u-2" }, reply: { event: "u-5" } });
	expect((await why(config, "b.ts", LINE, {})).data).toMatchObject({ change: { event: "u-10" }, prompt: { event: "u-8" }, reply: null });
});
test("reads the line in the file, and says what is wrong with it", async () => {
	const file = join(dir, "src/a.ts");
	await expect(why(config, `${file}:2`, "", {})).rejects.toThrow("no words");
	await expect(why(config, `${file}:99`, "", {})).rejects.toThrow("has 5 lines");
	await expect(why(config, join(dir, "gone.ts:1"), "", {})).rejects.toThrow("Cannot read");
	await expect(why(config, file, "", {})).rejects.toThrow("say which line");
	const { data, text } = await why(config, `${file}:5:3`, "", {});
	expect(data).toMatchObject({ line: 5, text: "by hand();", change: null });
	expect(text).toContain("No stored change added this line");
});
