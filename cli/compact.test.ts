import { afterAll, expect, test } from "bun:test";
import { compact } from "./compact";

let after = 40_000_000;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ bytes_before: 90_500_000, bytes_after: after }) });
afterAll(() => { server.stop(true); });

test("says how much space came back", async () => {
	const run = async () => (await compact({ url: `http://127.0.0.1:${server.port}`, token: "t" })).text;
	expect(await run()).toBe("The database is now 40.0 MB, 50.5 MB less than before.");
	after = 90_500_000;
	expect(await run()).toBe("The database is 90.5 MB. There was nothing to give back.");
});
