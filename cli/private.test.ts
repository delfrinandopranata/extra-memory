import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { namesOf, privacy } from "./private";

test("add keeps the other folders, takes a link and its target, and refuses a folder that is not there", async () => {
	const dir = await realpath(await mkdtemp(join(tmpdir(), "xm-private-")));
	await mkdir(join(dir, "real"));
	await symlink(join(dir, "real"), join(dir, "link"));
	let folders = ["work/secret"];
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
		if (request.method === "POST") ({ folders } = await request.json() as { folders: string[] });
		return Response.json({ folders, stored_sessions: ["s1"] });
	} });
	const run = (...args: string[]) => privacy({ url: `http://127.0.0.1:${server.port}`, token: "t" }, args);
	try {
		expect(namesOf(join(dir, "link"))).toEqual([join(dir, "link"), join(dir, "real")]);
		for (const wrong of [["add", join(dir, "nope")], ["add"], ["hide", dir], ["remove", dir], ["add", "/"]]) {
			expect(await run(...wrong).then(() => "ok", (e: Error) => e.constructor.name)).toBe("UsageError");
		}
		expect(folders).toEqual(["work/secret"]);
		expect((await run("add", join(dir, "link"))).text).toContain("1 sessions from private folders are stored already");
		expect(folders).toEqual(["work/secret", join(dir, "link"), join(dir, "real")]);
		expect((await run()).text).toContain("  ~/work/secret\n");
		await run("remove", join(dir, "link"));
		expect(folders).toEqual(["work/secret"]);
	} finally { await server.stop(true); await rm(dir, { recursive: true }); }
});
