import { expect, test } from "bun:test";
import { codeBlocks, languageOf } from "./code";

test.each([
	["Do this:\n```ts\nconst a = 1;\n\nb();\n```\nand\n~~~\nplain\n~~~", [["typescript", "const a = 1;\n\nb();"], [null, "plain"]]],
	["1. First\n   ```bash\n   ls\n     -l\n   ```\n- ```sh\n  pwd\n  ```", [["bash", "ls\n  -l"], ["bash", "pwd"]]],
	["````md\n```js\nx\n```\n````", [["markdown", "```js\nx\n```"]]],
	["```python title=\"a.py\"\r\nx = 1\r\n", [["python", "x = 1"]]],
	["```\n\n```\nuse ```x``` or `y`", []],
	["```{.json}\n{}\n```", [[null, "{}"]]],
] as [string, [string | null, string][]][])("%j", (text, blocks) => { expect(codeBlocks(text).map((b) => [b.language, b.code])).toEqual(blocks as any); });
test("a language has one name", () => { expect(["TS", "yml", "Rust", "elm"].map(languageOf)).toEqual(["typescript", "yaml", "rust", "elm"]); });
