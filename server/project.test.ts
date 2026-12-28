import { expect, test } from "bun:test";
import { isAutomatic, projectFolder, projectOf } from "./project";

test("the first folder under home, or the one inside a folder that holds projects", () => {
	const folders = ["Code", "Code/me"];
	expect(["/Users/a/shop/api", "/home/a", "/srv/app", null].map((cwd) => projectOf(cwd, folders))).toEqual(["shop", "home", "app", "unknown"]);
	expect(["/Users/a/Code/me/shop/api", "/home/a/Code/x/y", "/home/a/Code/me", "/home/a/Codes/x"].map((cwd) => projectOf(cwd, folders))).toEqual(["shop", "x", "me", "Codes"]);
});
test("folders are stored relative to home, so they fit every machine", () => {
	expect(["/Users/a/Code/me/", "/home/b/x", "/home/b", "/srv/x"].map(projectFolder)).toEqual(["Code/me", "x", null, null]);
	expect([isAutomatic("Code", "/home/a/Code/x"), isAutomatic("mine", "/home/a/Code/x")]).toEqual([true, false]);
});
