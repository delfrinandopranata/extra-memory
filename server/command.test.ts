import { expect, test } from "bun:test";
import { shellCommand } from "./command";

test.each([
	['{"command":"bun test","description":"Run"}', "bun test"],
	['{"cmd":" git status\\n","workdir":"/a"}', "git status"],
	['{"command":["bash","-lc","make all"]}', "make all"],
	['{"type":"exec","action":{"command":["git","log"]}}', "git log"],
	['{"commands":["git status","bun test"]}', "git status\nbun test"],
	['{"commands":["bun test --only lon…', "bun test --only lon…"],
	['"ls -l"', "ls -l"],
	["ls -l", "ls -l"],
	['{"description":"x","command":"echo \\"a\\" && cat > f <<E\\nlong…', 'echo "a" && cat > f <<E\nlong…'],
	['{"description":"cut off', null],
	['{"command":7}', null],
	['{"command":""}', null],
	["null", null],
])("%s runs %p", (text, command) => { expect(shellCommand(text)).toBe(command); });
