/** Which web addresses a text holds. */

/** Up to a space, a quote, a bracket that Markdown or HTML closes with, or a backslash, with which JSON writes a line end. */
const ADDRESS = /https?:\/\/[^\s"'<>\\`|{}\[\]…]+/gi;
/** This machine, and examples that name no real site. */
const NO_SITE = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|(?:.*\.)?example\.(?:com|org|net))$/i;

export function webAddresses(text: string): string[] {
	const found = new Set<string>();
	for (const [raw] of text.matchAll(ADDRESS)) {
		let address = raw.replace(/[.,;:!?*_]+$/, "");
		// A closing bracket belongs to the address only when it was opened in it, as in Wikipedia's names.
		while (address.endsWith(")") && address.split(")").length > address.split("(").length) address = address.slice(0, -1).replace(/[.,;:!?*_]+$/, "");
		if (!URL.canParse(address)) continue;
		const { hostname } = new URL(address);
		if (hostname.includes(".") && !NO_SITE.test(hostname)) found.add(address);
	}
	return [...found];
}
