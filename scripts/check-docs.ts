/**
 * Checks the Markdown files: one title, no skipped heading levels, link texts that say where they lead, badges under
 * the title, images with a text alternative, and links to files and headings that exist. External links are not opened.
 * Usage: bun scripts/check-docs.ts
 */
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const VAGUE = /^(?:here|click here|this|link|this link|read more|more)$/i;

/** Text outside code blocks, with line numbers kept. */
const prose = (markdown: string) => markdown.replace(/^([ \t]*)(```|~~~)[\s\S]*?^\1\2[ \t]*$/gm, (block) => block.replace(/[^\n]/g, ""));

/** Heading anchors as GitHub makes them. */
export function anchors(markdown: string): Set<string> {
	const seen = new Map<string, number>();
	return new Set([...prose(markdown).matchAll(/^#{1,6} +(.+?) *$/gm)].map(([, title]) => {
		const slug = title.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
		const n = seen.get(slug) ?? 0;
		seen.set(slug, n + 1);
		return n === 0 ? slug : `${slug}-${n}`;
	}));
}

export function checkMarkdown(path: string, markdown: string, read: (path: string) => string | null): string[] {
	const problems: string[] = [];
	const text = prose(markdown);
	const report = (index: number, message: string) => problems.push(`${path}:${text.slice(0, index).split("\n").length}: ${message}`);
	let level = 0, titles = 0;
	for (const m of text.matchAll(/^(#{1,6}) +/gm)) {
		if (m[1].length === 1 && ++titles > 1) report(m.index, "more than one title (#)");
		if (m[1].length > level + 1) report(m.index, `heading level ${m[1].length} after level ${level}`);
		level = m[1].length;
	}
	if (titles === 0) report(0, "no title (#)");
	else if (!/^# .+\n\n\[!\[/m.test(text)) report(0, "no badges under the title");
	const withoutCode = text.replace(/`[^`\n]*`/g, (code) => "x".repeat(code.length))
		// A badge is an image in a link: its text alternative is the text of the link.
		.replace(/\[!\[([^\]]*)\]\([^)\s]+\)\]/g, (badge, alt: string) => `[${alt.padEnd(badge.length - 2)}]`);
	for (const m of withoutCode.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)) {
		const [, image, label, target] = m;
		if (image && !label.trim()) report(m.index, "image without a text alternative");
		if (!image && (!label.trim() || VAGUE.test(label.trim()))) report(m.index, `link text "${label.trim()}" does not say where it leads`);
		if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
		const [file, anchor] = target.split("#");
		const resolved = file ? normalize(join(dirname(path), file)) : path;
		const content = file ? read(resolved) : markdown;
		if (content === null) report(m.index, `link to a missing file: ${target}`);
		else if (anchor && !anchors(content).has(anchor)) report(m.index, `link to a missing heading: ${target}`);
	}
	return problems;
}

if (import.meta.main) {
	const files = (await Bun.$`git ls-files --cached --others --exclude-standard -- '*.md' ':!sync-api'`.text()).trim().split("\n").filter((f) => existsSync(f));
	const contents = new Map(await Promise.all(files.map(async (f) => [f, await Bun.file(f).text()] as const)));
	const read = (path: string) => contents.get(path) ?? (existsSync(path) ? "" : null);
	const problems = files.flatMap((f) => checkMarkdown(f, contents.get(f)!, read));
	for (const p of problems) console.error(p);
	console.log(`${files.length} Markdown files, ${problems.length} problems`);
	process.exit(problems.length === 0 ? 0 : 1);
}
