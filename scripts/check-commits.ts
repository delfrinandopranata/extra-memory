/**
 * Checks that commit subjects follow Conventional Commits 1.0.0. Merge commits are skipped.
 * Usage: bun scripts/check-commits.ts <range>      for example: bun scripts/check-commits.ts origin/main..HEAD
 */
const SUBJECT = /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([^()\s][^()]*\))?!?: \S/;

export const validSubject = (subject: string) => SUBJECT.test(subject);

if (import.meta.main) {
	const range = process.argv[2];
	if (!range || range.startsWith("-")) {
		console.error("Usage: bun scripts/check-commits.ts <range>, for example origin/main..HEAD");
		process.exit(2);
	}
	const log = (await Bun.$`git log --no-merges --format=%h%x09%s ${range}`.text()).trim();
	const commits = log ? log.split("\n").map((line) => line.split(/\t(.*)/s)) : [];
	const bad = commits.filter(([, subject]) => !validSubject(subject));
	for (const [hash, subject] of bad) console.error(`${hash}: not "type(scope): description": ${subject}`);
	console.log(`${commits.length} commits, ${bad.length} problems`);
	process.exit(bad.length === 0 ? 0 : 1);
}
