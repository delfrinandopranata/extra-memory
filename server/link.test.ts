import { expect, test } from "bun:test";
import { webAddresses } from "./link";

test.each([
	["see https://bun.sh/docs.", ["https://bun.sh/docs"]],
	["[docs](https://bun.sh/a) and (https://bun.sh/b).", ["https://bun.sh/a", "https://bun.sh/b"]],
	["https://en.wikipedia.org/wiki/Bun_(food)", ["https://en.wikipedia.org/wiki/Bun_(food)"]],
	['{"url":"https://a.io/x?y=1&z=2","prompt":"read\\nhttp://b.io\\nnow"}', ["https://a.io/x?y=1&z=2", "http://b.io"]],
	["**https://a.io** `https://a.io` <https://a.io>", ["https://a.io"]],
	["http://localhost:8082/x http://127.0.0.1/ https://api.example.com/v1 http://db/ https://", []],
	["ssh://git@a.io/b file:///etc", []],
])("%p holds %p", (text, links) => { expect(webAddresses(text)).toEqual(links); });
