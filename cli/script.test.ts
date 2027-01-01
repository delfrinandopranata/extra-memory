import { expect, test } from "bun:test";
import { sessionScript } from "./script";

test("the commands of a session become a script, in their order, and a cut one a comment", async () => {
	const call = (n: number, tool: string, input: unknown) => { const text = typeof input === "string" ? input : JSON.stringify(input); return { ts: `2026-01-01T10:0${n}:00.000Z`, kind: "tool", tool, text, length: text.length }; };
	let queried = "";
	const server = Bun.serve({ port: 0, fetch(req) {
		queried = new URL(req.url).search;
		return Response.json({ session: { session_id: "s-1", project: "shop", machine: "mac", client: "codex", first_prompt: "Set up\nthe shop", first_ts: "2026-01-01T10:00:00Z", last_ts: "2026-01-01T10:05:00Z" }, total: 5, next_offset: null, events: [
			call(1, "Bash", { command: "npm ci" }), call(2, "Edit", { file_path: "a.ts" }), call(3, "shell", { command: ["bash", "-lc", "cat <<X\n  hi\nX"] }), call(4, "Bash", { command: "npm ci" }), call(5, "Bash", '{"command":"echo one\\necho tw…')] });
	} });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "x" };
	try {
		const { data, text } = await sessionScript(config, "s-1", []);
		expect(queried).toContain("kind=tool");
		expect(data.commands.map((c) => c.cut)).toEqual([false, false, false, true]);
		expect(text).toStartWith("#!/usr/bin/env bash\n# Set up the shop\n# Session s-1, project shop, mac, times UTC.\n");
		expect(text).toContain("# The memory has only the start of 1 of them: it is a comment here.\n\n# 2026-01-01 10:01\nnpm ci\n\n# 2026-01-01 10:03\ncat <<X\n  hi\nX\n\n# 2026-01-01 10:04\nnpm ci\n");
		expect(text).toEndWith("# 2026-01-01 10:05, only the start\n# echo one\n# echo tw…");
		expect((await sessionScript(config, "s-1", ["NPM"])).data.commands).toHaveLength(2);
		expect((await sessionScript(config, "s-1", ["make\nall"])).text).toEndWith('\n\n# No command with "make all" was run in this session.');
	} finally { server.stop(true); }
});
