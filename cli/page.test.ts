import { expect, test } from "bun:test";
import { webPage } from "./page";

const session = { session_id: "s1", project: "p&q", machine: "mac", client: "codex", first_ts: "2026-01-01T10:00:00.000Z", last_ts: "2026-01-01T10:05:00.000Z", first_prompt: "fix </title><script>x</script>" };
const at = (kind: string, text: string, tool: string | null = null) => ({ ts: "2026-01-01T10:01:00.000Z", kind, tool, text });

test("a page has every text in full, and none of it is markup", () => {
	const page = webPage(session, [at("prompt", "fix it\nnow"), at("tool", "<img src=https://evil.test onerror=x>\n\x1b[2Jend", "Bash"), at("reply", "<b>done</b> ".repeat(100))]);
	expect(page).toStartWith("<!DOCTYPE html>");
	expect(page).toContain('<section class="prompt"><h2>Prompt <time datetime="2026-01-01T10:01:00.000Z">2026-01-01 10:01</time></h2><p class="said" dir="auto">fix it\nnow</p></section>');
	expect(page).toContain("<summary><b>Bash</b> &#60;img src=https://evil.test onerror=x&#62; ");
	expect(page.match(/&#60;b&#62;done/g)).toHaveLength(100);
	expect(page).not.toMatch(/<script|<img|<\/title><s(?!tyle)|\x1b/);
	expect(page).toContain("p&#38;q, on mac (codex)");
	expect(page).toContain("default-src 'none'");
});
