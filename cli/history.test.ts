import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileHistory, pathInRepository } from "./history";

let home: string;
beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "xm-history-"));
	await mkdir(join(home, "shop", ".git"), { recursive: true });
	await mkdir(join(home, "shop", "src"));
});
afterAll(() => rm(home, { recursive: true }));

test("a path is taken from the root of its repository, also when the file is gone", () => {
	const src = join(home, "shop", "src");
	expect(pathInRepository("main.ts", src, home)).toBe("src/main.ts");
	expect(pathInRepository("../README.md", src, home)).toBe("README.md");
	expect(pathInRepository(join(src, "a.ts"), "/", home)).toBe("src/a.ts");
	expect(pathInRepository("./notes/a.md", home, home)).toBe("./notes/a.md");
	expect(pathInRepository(join(home, "notes", "a.md"), "/", home)).toBe("notes/a.md");
	expect(pathInRepository("/etc/hosts", home, home)).toBe("/etc/hosts");
});

test("says what each session did, and where to look when there is none", async () => {
	const session = { session_id: "s1", project: "shop", machine: "mac", client: "codex", last_ts: "2026-01-01T10:20:00Z", calls: 3, changes: 1, event: "e1", first_prompt: "fix\nit" };
	let sessions: unknown[] = [session, { ...session, changes: 0, client: null }];
	const queries: string[] = [];
	const server = Bun.serve({ port: 0, fetch(req) {
		queries.push(new URL(req.url).search);
		return Response.json({ path: "/etc/hosts", project: "shop", truncated: false, sessions });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { text } = await fileHistory(config, "/etc/hosts", { project: "shop", changed: undefined });
		expect(queries).toEqual(["?path=%2Fetc%2Fhosts&project=shop"]);
		expect(text).toBe("2026-01-01 10:20  mac (codex)  shop  changed it 1 time\n  fix it\n  session s1\n  event e1\n2026-01-01 10:20  mac  shop  named it in 3 calls\n  fix it\n  session s1\n  event e1");
		sessions = [];
		expect((await fileHistory(config, "/etc/hosts", { changed: "true" })).text).toBe("No session changed /etc/hosts in project shop. Look in every project with --project '*'.");
	} finally { server.stop(true); }
});
