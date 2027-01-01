/** Changes parts of a YAML file as text, so that comments and order stay. The caller reads the result back, to see that nothing else changed. */
const indentOf = (line: string) => line.search(/\S/);
const isText = (line: string) => /\S/.test(line) && !/^\s*#/.test(line);
const nameOf = (line: string) => line.match(/^\s*(?:"([^"]*)"|'([^']*)'|([^\s#"'-][^:]*?))\s*:(?:\s|$)/)?.slice(1).find((name) => name !== undefined);
const EMPTY = /:\s*(?:\{\s*\}|\[\s*\]|null|~)?\s*(#.*)?$/;
const open = (line: string) => line.replace(EMPTY, (_, comment?: string) => `:${comment ? ` ${comment}` : ""}`);

/** The line after the block that starts at `at`. A list may stand as far left as the key above it. */
function endOf(lines: string[], at: number): number {
	const indent = indentOf(lines[at]), isItem = /^\s*- /.test(lines[at]);
	let end = at + 1;
	for (let i = at + 1; i < lines.length; i++) {
		if (!isText(lines[i])) continue;
		if (indentOf(lines[i]) < indent || (indentOf(lines[i]) === indent && (isItem || !/^\s*-(\s|$)/.test(lines[i])))) break;
		end = i + 1;
	}
	return end;
}
function childOf(lines: string[], parent: number, name: string): number {
	const end = endOf(lines, parent), first = lines.findIndex((line, i) => i > parent && i < end && isText(line));
	if (first < 0) return -1;
	return lines.findIndex((line, i) => i >= first && i < end && isText(line) && indentOf(line) === indentOf(lines[first]) && nameOf(line) === name);
}
const topOf = (lines: string[], name: string) => lines.findIndex((line) => /^\S/.test(line) && isText(line) && nameOf(line) === name);

/** Puts `entry` under `top`, as `name`, or as one more item of the list `name`. JSON is valid YAML. */
export function putYaml(text: string, top: string, name: string, entry: Record<string, unknown>, asItem: boolean): string {
	const lines = text.replace(/\n$/, "").split("\n"), rows = Object.entries(entry).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	const item = (indent: string) => rows.map((row, i) => `${indent}${i === 0 ? "- " : "  "}${row}`);
	const block = (indent: string) => [`${indent}${name}:`, ...(asItem ? item(`${indent}  `) : rows.map((row) => `${indent}  ${row}`))];
	const at = topOf(lines, top);
	if (at < 0) return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${top}:\n${block("  ").join("\n")}\n`;
	lines[at] = open(lines[at]);
	const list = asItem ? childOf(lines, at, name) : -1;
	if (list >= 0) {
		lines[list] = open(lines[list]);
		const first = lines.slice(list + 1, endOf(lines, list)).find(isText);
		lines.splice(endOf(lines, list), 0, ...item(" ".repeat(first ? indentOf(first) : indentOf(lines[list]) + 2)));
	} else {
		const first = lines.slice(at + 1, endOf(lines, at)).find(isText);
		lines.splice(at + 1, 0, ...block(" ".repeat(first ? indentOf(first) : 2)));
	}
	return `${lines.join("\n")}\n`;
}

/** Cuts the entry `name` out from under `top`. */
export function cutYaml(text: string, top: string, name: string): string {
	const lines = text.split("\n"), at = topOf(lines, top), child = at < 0 ? -1 : childOf(lines, at, name);
	if (child < 0) return text;
	lines.splice(child, endOf(lines, child) - child);
	return close(lines, at, "{}").join("\n");
}
/** A key that holds nothing any more would be null. */
function close(lines: string[], at: number, empty: string): string[] {
	if (EMPTY.test(lines[at]) && !lines.slice(at + 1, endOf(lines, at)).some(isText)) lines[at] = lines[at].replace(EMPTY, (_, comment?: string) => `: ${empty}${comment ? ` ${comment}` : ""}`);
	return lines;
}

/** Cuts the items that `isOurs` knows out of every list under `top`. A list that held nothing else goes too. */
export function cutYamlItems(text: string, top: string, isOurs: (item: unknown) => boolean): string {
	const lines = text.split("\n"), at = topOf(lines, top);
	if (at < 0) return text;
	let changed = false;
	for (let list = at + 1; list < endOf(lines, at); list++) {
		if (!isText(lines[list]) || nameOf(lines[list]) === undefined || /^\s*-/.test(lines[list])) continue;
		let cut = false;
		for (let i = list + 1; i < endOf(lines, list);) {
			const end = /^\s*- /.test(lines[i]) ? endOf(lines, i) : i + 1;
			let value: unknown;
			if (end > i + 1 || /^\s*- /.test(lines[i])) { try { value = (Bun.YAML.parse(lines.slice(i, end).map((l) => l.slice(indentOf(lines[i]))).join("\n")) as unknown[])[0]; } catch { /* not an item */ } }
			if (value !== undefined && isOurs(value)) { lines.splice(i, end - i); cut = true; } else i = end;
		}
		if (cut && !lines.slice(list + 1, endOf(lines, list)).some(isText)) lines.splice(list, endOf(lines, list) - list);
		if (cut) { changed = true; list--; }
	}
	return changed ? close(lines, at, "{}").join("\n") : text;
}

/** Sets a setting at the top to one plain value. */
export function setTop(text: string, name: string, value: string | boolean): string {
	const lines = text.replace(/\n$/, "").split("\n"), at = topOf(lines, name), line = `${name}: ${JSON.stringify(value)}`;
	if (at < 0) return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
	lines.splice(at, endOf(lines, at) - at, line);
	return `${lines.join("\n")}\n`;
}
/** Cuts a setting out of the top. */
export function cutTop(text: string, name: string): string {
	const lines = text.split("\n"), at = topOf(lines, name);
	if (at >= 0) lines.splice(at, endOf(lines, at) - at);
	return lines.join("\n");
}
