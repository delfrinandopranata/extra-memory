import { expect, test } from "bun:test";
import type { Db } from "./db";
import { listen } from "./main";

test("an answer that takes longer than Bun's usual 10 seconds still arrives", async () => {
	const slow = (async () => { await Bun.sleep(14_000); return [{ value: "yes" }]; }) as unknown as Db;
	const server = listen(slow, "t", "127.0.0.1", 0);
	try {
		const answer = await fetch(`http://127.0.0.1:${server.port}/x/restored`, { headers: { Authorization: "Bearer t" } });
		expect(await answer.json()).toEqual({ restored: "yes" });
	} finally { await server.stop(true); }
}, 30_000);
