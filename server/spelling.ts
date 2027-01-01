/** Words of the memory that are close to one that was mistyped. */
const MIN_LETTERS = 5, TWO_FROM = 8;

/** How many letters to add, leave out, change or swap with the next one make one word of the other. */
export function distance(a: string, b: string): number {
	const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) {
			row[j] = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + Number(a[i - 1] !== b[j - 1]));
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, rows[i - 2]![j - 2]! + 1);
		}
		rows.push(row);
	}
	return rows[a.length]![b.length]!;
}

/** A plain word, long enough that one other letter does not make a quite different one. */
export const canRespell = (word: string) => word.length >= MIN_LETTERS && word.length <= 40 && /^\p{L}+$/u.test(word);

/** How many letters may differ. */
export const allowed = (word: string) => (word.length < TWO_FROM ? 1 : 2);

/** The closest word, and of those as close the most common one. The first letter is rarely the wrong one, so it has to fit. */
export function closest(word: string, known: { word: string; ndoc: number }[]): string | null {
	const typed = word.toLowerCase(), near = known.filter((k) => k.word !== typed && k.word[0] === typed[0] && Math.abs(k.word.length - typed.length) <= allowed(typed))
		.map((k) => ({ ...k, far: distance(typed, k.word) })).filter((k) => k.far <= allowed(typed)).sort((a, b) => a.far - b.far || b.ndoc - a.ndoc || a.word.localeCompare(b.word));
	return near[0]?.word ?? null;
}
