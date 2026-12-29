import { expect, test } from "bun:test";
import { note } from "./note";

test("a note is one prompt of its own session, in the project of the folder or the one named", async () => {
	const sent: any[] = [];
	let answer: object = { inserted: 1 };
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { sent.push(await request.json()); return Response.json(answer); } });
	const config = { url: `http://127.0.0.1:${server.port}`, token: "t" };
	const failure = (...args: Parameters<typeof note> extends [any, ...infer R] ? R : never) => note(config, ...args).then(() => "ok", (e: Error) => e.constructor.name);
	try {
		const { data, text } = await note(config, ["port", "8082", "is", "taken"], undefined, "/home/u/shop/api");
		expect(text).toBe(`Stored. To delete it: extra-memory delete ${data.session_id}`);
		expect(sent[0]).toMatchObject({ cwd: "/home/u/shop/api", events: [{ session_id: data.session_id, kind: "prompt", text: "port 8082 is taken", project: "shop", cwd: "/home/u/shop/api", client: "note" }] });
		await note(config, ["-"], "web", "/home/u/shop", async () => "line 1\nline 2\n");
		expect(sent[1]).toMatchObject({ cwd: "/home/u/shop", events: [{ text: "line 1\nline 2", project: "web", cwd: null }] });
		expect(await failure([" "])).toBe("UsageError");
		expect(await failure(["x".repeat(20_001)])).toBe("UsageError");
		expect(await failure(["x"], "*")).toBe("UsageError");
		expect(sent).toHaveLength(2);
		answer = { inserted: 0, private: 1 };
		expect(await failure(["x"])).toBe("InputError");
	} finally { await server.stop(true); }
});
