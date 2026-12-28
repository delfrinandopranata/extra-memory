import { describe, expect, test } from "bun:test";
import { validSubject } from "./check-commits";
import { anchors, checkMarkdown } from "./check-docs";
import { notesOf } from "./release-notes";

test("validSubject", () => {
	for (const s of ["feat: x", "fix(ingest): x", "feat(api)!: x", "docs!: x"]) expect(validSubject(s)).toBe(true);
	for (const s of ["Fix bug", "feat:x", "feat(): x", "feature: x", "feat: "]) expect(validSubject(s)).toBe(false);
});

test("notesOf takes one version's section, and nothing from a missing or empty one", () => {
	const log = "# Changelog\n\n## 1.10.0\n\n### Added\n\n- ten\n\n## 1.1.0\n\n- one\n\n## 1.0.0\n";
	expect(notesOf(log, "1.10.0")).toBe("### Added\n\n- ten");
	expect(notesOf(log, "1.1.0")).toBe("- one");
	expect(notesOf(log, "1.0.0")).toBeNull();
	expect(notesOf(log, "1.1")).toBeNull();
});

describe("checkMarkdown", () => {
	const check = (markdown: string) => checkMarkdown("docs/a.md", markdown, (p) => (p === "docs/b.md" ? "# B\n## Two words" : null));
	test("accepts a good page, and ignores code", () => {
		expect(check("# A\n\n[![Docs](https://x.y/a.svg)](b.md)\n\n## S\n\n[page B](b.md#two-words) [site](https://x.y)\n\n```bash\n# comment\n# comment\n```\n")).toEqual([]);
	});
	test("finds each problem with its line", () => {
		expect(check("# A\n\n### S\n# Again\n[here](b.md)\n![](b.md)\n[gone](c.md)\n[no heading](b.md#nope)")).toEqual([
			"docs/a.md:3: heading level 3 after level 1", "docs/a.md:4: more than one title (#)", "docs/a.md:1: no badges under the title", 'docs/a.md:5: link text "here" does not say where it leads',
			"docs/a.md:6: image without a text alternative", "docs/a.md:7: link to a missing file: c.md", "docs/a.md:8: link to a missing heading: b.md#nope"]);
	});
	test("a badge needs a text alternative and a link that works", () => {
		expect(check("# A\n\n[![](https://x.y/a.svg)](b.md)\n[![Docs](https://x.y/a.svg)](c.md)")).toEqual([
			'docs/a.md:3: link text "" does not say where it leads', "docs/a.md:4: link to a missing file: c.md"]);
	});
	test("anchors match GitHub's", () => { expect([...anchors("# A `b.c`: d\n## Same\n## Same")]).toEqual(["a-bc-d", "same", "same-1"]); });
});
