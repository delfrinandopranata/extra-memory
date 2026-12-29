import { describe, expect, test } from "bun:test";
import { keywords, rank, renderRecall, toQueries, MAX_RECALL, type SearchHit } from "./recall";

const hit = (session_id: string, text: string, ts = "2026-11-27T01:00:00Z"): SearchHit =>
	({ uuid: `${session_id}:1`, session_id, ts, kind: "prompt", tool: null, text, machine: "mac" });

describe("keywords", () => {
	test("puts identifiers first and drops stopwords, numbers and short words", () => {
		expect(keywords("please rerun the stack for shop-editor, BE never binds 3017 on AB-1234")).toEqual(
			["shop-editor", "ab-1234", "stack", "binds"]);
	});
	test("words of other languages stay whole", () => {
		expect(keywords("la réservation du cafe\u0301 échoue")).toEqual(["réservation", "échoue", "café"]);
		expect(keywords("исправь туннель")).toEqual(["исправь", "туннель"]);
		expect(keywords("터널 시간초과")).toEqual(["시간초과", "터널"]);
	});
	test("finds the words in text without spaces, and leaves out grammar", () => {
		expect(keywords("请帮我检查一下隧道为什么断开 cloudflared")).toEqual(["cloudflared", "检查", "隧道", "断开"]);
		expect(keywords("データベースの接続を修正してください")).toEqual(["データベース", "接続"]);
		expect(keywords("แก้ไขฐานข้อมูล").length).toBeGreaterThanOrEqual(2);
	});
	test("dedupes and caps at 8", () => {
		expect(keywords("alpha alpha bravo charlie delta echoes foxtrot golfer hotel indigo juliet")).toHaveLength(8);
	});
	test("a vague prompt yields too few words to search", () => {
		expect(keywords("yes, do it now").length).toBeLessThan(2);
	});
});

test("toQueries builds quoted ANDs, widest first, no duplicates", () => {
	expect(toQueries(["shop-editor", "stack", "binds", "port"])).toEqual([
		{ text: '"shop-editor" "stack" "binds" "port"', words: 4 },
		{ text: '"shop-editor" "stack" "binds"', words: 3 },
		{ text: '"shop-editor" "stack"', words: 2 }]);
	expect(toQueries(["shop-editor", "stack"])).toEqual([{ text: '"shop-editor" "stack"', words: 2 }]);
	expect(toQueries(["solo"])).toEqual([]);
});

describe("rank", () => {
	const words = ["shop-editor", "feature-start", "binds"];
	test("needs 2 matching words, skips own session, one hit per session, best first", () => {
		const out = rank([
			hit("own", "shop-editor feature-start binds"),
			hit("a", "shop-editor only"),
			hit("b", "shop-editor feature-start", "2026-11-26T00:00:00Z"),
			hit("b", "shop-editor feature-start binds", "2026-11-25T00:00:00Z"),
			hit("c", "feature-start binds", "2026-11-27T05:00:00Z"),
		], words, "own");
		expect(out.map((h) => h.session_id)).toEqual(["b", "c"]);
		expect(out[0].text).toBe("shop-editor feature-start binds");
	});
});

test("rank trusts the words a query matched, even past the clipped snippet", () => {
	const clipped = { ...hit("long", "only the first 400 characters"), matched: 2 };
	expect(rank([clipped], ["shop-editor", "binds"]).map((h) => h.session_id)).toEqual(["long"]);
});

test("renderRecall stays under the cap", () => {
	const hits = Array.from({ length: 5 }, (_, i) => hit(`${i}b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11`, "x".repeat(1000)));
	const text = renderRecall(hits, ["alpha", "bravo"]);
	expect(text.length).toBeLessThanOrEqual(MAX_RECALL);
	expect(text).toContain("event 4b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11:1");
	expect(text).toEndWith("what followed."); // not cut off
});
