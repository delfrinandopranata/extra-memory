/**
 * Prints the changelog section of the version in package.json: the notes of its release. Fails when there is none, so
 * that a version cannot be merged without saying what changed.
 * Usage: bun scripts/release-notes.ts
 */
import { version } from "../package.json";

const RELEASE = /^\d+\.\d+\.\d+$/;

/** The text under "## <version>", up to the next version. Null when it is missing or empty. */
export function notesOf(changelog: string, wanted: string): string | null {
	const lines = changelog.split("\n");
	const start = lines.indexOf(`## ${wanted}`);
	if (start < 0) return null;
	const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## "));
	return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join("\n").trim() || null;
}

if (import.meta.main) {
	const notes = notesOf(await Bun.file(new URL("../CHANGELOG.md", import.meta.url)).text(), version);
	if (!RELEASE.test(version) || notes === null) {
		console.error(`package.json has version ${version}, which needs the form 1.2.3 and a "## ${version}" section in CHANGELOG.md`);
		process.exit(1);
	}
	console.log(notes);
}
