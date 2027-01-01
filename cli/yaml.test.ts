import { expect, test } from "bun:test";
import { cutYaml, cutYamlItems, putYaml } from "./yaml";

const ours = (item: unknown) => String((item as { command?: string }).command).includes("ours");
const put = (text: string) => putYaml(text, "hooks", "stop", { command: "ours", timeout: 5 }, true);
const back = (text: string) => cutYamlItems(text, "hooks", ours);
const ITEM = '- command: "ours"\n      timeout: 5\n';

test("an item is added to a list, in each form that the file can have, and taken out again", () => {
	for (const [before, after, cut = before] of [
		["", `hooks:\n  stop:\n    ${ITEM}`, "hooks: {}\n"],
		["a: 1 # a\n", `a: 1 # a\nhooks:\n  stop:\n    ${ITEM}`, "a: 1 # a\nhooks: {}\n"],
		["hooks: {} # none\nb: 2\n", `hooks: # none\n  stop:\n    ${ITEM}b: 2\n`],
		["hooks:\n  stop:\n    # mine\n    - command: x\nb: 2\n", `hooks:\n  stop:\n    # mine\n    - command: x\n    ${ITEM}b: 2\n`],
		["hooks:\n  stop:\n  - command: x\n    timeout: 1\n  start: []\n", 'hooks:\n  stop:\n  - command: x\n    timeout: 1\n  - command: "ours"\n    timeout: 5\n  start: []\n'],
		["hooks:\n    start:\n        - command: x\n", 'hooks:\n    stop:\n      - command: "ours"\n        timeout: 5\n    start:\n        - command: x\n'],
	] as const) {
		expect(put(before)).toBe(after);
		expect(Bun.YAML.parse(after)).toMatchObject({ hooks: { stop: expect.arrayContaining([{ command: "ours", timeout: 5 }]) } });
		expect(back(after)).toBe(cut);
	}
});
test("an item that another program wrote over two lines is found", () => {
	expect(back("hooks:\n  stop:\n  - command: '\"/b/bun\" \"/r/ours/hook.ts\"\n      stop'\n    timeout: 5\n  - command: x\nb: 1\n")).toBe("hooks:\n  stop:\n  - command: x\nb: 1\n");
	expect(back("b: 1\n")).toBe("b: 1\n");
});
test("an entry is added and taken out again", () => {
	const add = (text: string) => putYaml(text, "servers", "extra-memory", { command: "b", args: ["s"] }, false);
	expect(add("servers:\n  other:\n    command: o\n")).toBe('servers:\n  extra-memory:\n    command: "b"\n    args: ["s"]\n  other:\n    command: o\n');
	expect(cutYaml(add("servers:\n  other:\n    command: o\n"), "servers", "extra-memory")).toBe("servers:\n  other:\n    command: o\n");
	expect(cutYaml(add("servers: null\n"), "servers", "extra-memory")).toBe("servers: {}\n");
	expect(cutYaml("a: 1\n", "servers", "extra-memory")).toBe("a: 1\n");
});
