import { expect, test } from "bun:test";
import { isAutomatic, isPrivate, privateFolder, projectFolder, projectOf } from "./project";

test("the first folder under home, or the one inside a folder that holds projects", () => {
	const folders = ["Code", "Code/me"];
	expect(["/Users/a/shop/api", "/home/a", "/srv/app", null].map((cwd) => projectOf(cwd, folders))).toEqual(["shop", "home", "app", "unknown"]);
	expect(["/Users/a/Code/me/shop/api", "/home/a/Code/x/y", "/home/a/Code/me", "/home/a/Codes/x"].map((cwd) => projectOf(cwd, folders))).toEqual(["shop", "x", "me", "Codes"]);
});
test("folders are stored relative to home, so they fit every machine", () => {
	expect(["/Users/a/Code/me/", "/home/b/x", "/home/b", "/srv/x"].map(projectFolder)).toEqual(["Code/me", "x", null, null]);
	expect([isAutomatic("Code", "/home/a/Code/x"), isAutomatic("mine", "/home/a/Code/x")]).toEqual([true, false]);
});
test("a private folder covers what is in it, on every machine, and nothing beside it", () => {
	expect(["/Users/a/work/secret/", "/srv/x//y", "/home/a", "/", "x", "/home/a/../b"].map(privateFolder)).toEqual(["work/secret", "/srv/x/y", "/home/a", null, null, null]);
	const folders = ["work/secret", "/srv/x", "caf\u00e9"];
	for (const cwd of ["/Users/a/work/secret", "/home/b/work/secret/api", "/Users/a/Work/Secret/", "/srv/x/y", "/Users/a/cafe\u0301"]) expect(isPrivate(cwd, folders)).toBe(true);
	for (const cwd of ["/Users/a/work/secrets", "/Users/a/work", "/srv/xy", "/srv/work/secret", "", null]) expect(isPrivate(cwd, folders)).toBe(false);
	expect(isPrivate("/Users/a/x", [])).toBe(false);
});
