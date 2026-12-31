import { expect, test } from "bun:test";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkWaiting } from "./waiting";

test("turns and sessions that stay unsent are problems, new ones are not", async () => {
	const dir = await mkdtemp(join(tmpdir(), "xm-waiting-")), now = Date.parse("2026-01-01T12:00:00Z");
	const put = async (name: string, ago: number, text = "[]") => {
		await Bun.write(join(dir, name), text);
		await utimes(join(dir, name), (now - ago) / 1000, (now - ago) / 1000);
	};
	const minute = 60_000;
	expect(await checkWaiting(dir, now)).toEqual({ turns: 0, problems: [], fixes: [] });
	await put("outbox/a.json", minute);
	await put("recent.stamp", minute);
	expect(await checkWaiting(dir, now)).toEqual({ turns: 1, problems: [], fixes: [] });
	await put("outbox/b.json", 60 * minute);
	await put("recent.stamp", 30 * minute);
	await put("recent.ok", 0, String(now - 90 * minute));
	const { turns, problems, fixes } = await checkWaiting(dir, now);
	expect(turns).toBe(2);
	expect(fixes).toEqual(["--outbox", "--recent"]);
	expect(problems).toEqual([expect.stringContaining("2 finished turns wait to be stored, the oldest since 2026-01-01 11:00 UTC"), expect.stringContaining("Not all sessions were stored at 2026-01-01 11:30 UTC")]);
	await put("recent.ok", 0, String(now - 30 * minute + 3));
	expect((await checkWaiting(dir, now)).problems).toHaveLength(1);
	await rm(dir, { recursive: true });
});
