import { expect, test } from "bun:test";
import { plain, plainJson } from "./print";

test("control codes of a terminal do nothing, and colors go", () => {
	expect(plain("\x1b[1;31mred\x1b[0m\tok\r\nnext 😀 é")).toBe("red\tok\nnext 😀 é");
	expect(plain("a\x1b]52;c;aGk=\x07b\x1b[2Jc\rd\x9b2Je\x7f")).toBe("a␛]52;c;aGk=␇b␛[2Jc␍d\ufffd2Je␡");
	expect(plain("\x1b\x1b[0m[2J")).toBe("␛[2J"); // what is left after a color goes must not become a code
});
test("JSON keeps the text and holds no control character", () => {
	const data = { text: "a\x1b[2J\x9b\x7f\n\x85" }, json = plainJson(data);
	expect(json).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
	expect(JSON.parse(json)).toEqual(data);
});
