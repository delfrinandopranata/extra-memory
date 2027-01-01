import { expect, test } from "bun:test";
import { canRespell, closest, distance } from "./spelling";

test("counts letters that were added, left out, changed or swapped", () => {
	expect([["serach", "search"], ["tunel", "tunnel"], ["tunnell", "tunnel"], ["tunnal", "tunnel"], ["same", "same"], ["", "abc"], ["kitten", "sitting"]].map(([a, b]) => distance(a!, b!))).toEqual([1, 1, 1, 1, 0, 3, 3]);
});
test("takes the closest word with the same first letter, and then the most common one", () => {
	const known = [{ word: "search", ndoc: 5 }, { word: "starch", ndoc: 90 }, { word: "reach", ndoc: 99 }, { word: "serial", ndoc: 9 }];
	expect(closest("Serach", known)).toBe("search");
	expect(closest("searchh", [{ word: "searches", ndoc: 1 }, { word: "searche", ndoc: 2 }])).toBe("searche");
	expect([closest("zearch", known), closest("scratch", known), closest("seal", known), closest("x", [])]).toEqual([null, null, null, null]);
	expect(["search", "port", "a1b2c3", "src/a.ts", "x".repeat(41)].map(canRespell)).toEqual([true, false, false, false, false]);
});
