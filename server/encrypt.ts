/**
 * Encrypts exports and backups with a password. Also a filter for backup.sh and for reading its files:
 *   XM_BACKUP_PASSWORD_FILE=<file> bun server/encrypt.ts encrypt|decrypt < in > out
 *
 * Format: 8 bytes "XMENC001", 16 bytes salt, then chunks of 64 KiB, each followed by its 16-byte tag.
 * The key is scrypt(password, salt) with N=2^17, r=8, p=1. Each chunk is AES-256-GCM. Its nonce is the number of the chunk
 * (11 bytes, big endian) and one byte that is 1 only for the last chunk, so chunks cannot be moved, dropped or cut off.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { readFile } from "node:fs/promises";

const MAGIC = Buffer.from("XMENC001");
const SALT = 16, TAG = 16, CHUNK = 65_536;
export const MIN_PASSWORD = 12;
export const isEncrypted = (start: Uint8Array) => MAGIC.equals(start.subarray(0, MAGIC.length));

/** Without the line end that editors add. */
export function checkPassword(text: string, from: string): string {
	const password = text.replace(/[\r\n]+$/, "");
	if (password.length < MIN_PASSWORD) throw new Error(`The password in ${from} needs at least ${MIN_PASSWORD} characters`);
	return password;
}
export async function passwordFrom(file: string): Promise<string> {
	const text = await readFile(file, "utf8").catch((error) => { throw new Error(`Cannot read the password file ${file} (${error.code ?? error.message})`); });
	return checkPassword(text, file);
}

const keyOf = (password: string, salt: Uint8Array) => new Promise<Buffer>((resolve, reject) =>
	scrypt(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }, (error, key) => (error ? reject(error) : resolve(key))));

function nonceOf(n: number, last: boolean): Buffer {
	const nonce = Buffer.alloc(12);
	nonce.writeUIntBE(n, 5, 6);
	nonce[11] = last ? 1 : 0;
	return nonce;
}

/** Pieces of exactly `size` bytes. The last one is shorter or as long, and marked; there always is one. */
async function* pieces(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<{ piece: Buffer; last: boolean }> {
	let rest = Buffer.alloc(0);
	for await (const data of source) {
		rest = rest.length > 0 ? Buffer.concat([rest, data]) : Buffer.from(data);
		let at = 0;
		for (; rest.length - at > size; at += size) yield { piece: rest.subarray(at, at + size), last: false };
		rest = rest.subarray(at);
	}
	yield { piece: rest, last: true };
}

export async function* encrypt(source: AsyncIterable<Uint8Array>, password: string): AsyncGenerator<Buffer> {
	const salt = randomBytes(SALT), key = await keyOf(password, salt);
	yield Buffer.concat([MAGIC, salt]);
	let n = 0;
	for await (const { piece, last } of pieces(source, CHUNK)) {
		const cipher = createCipheriv("aes-256-gcm", key, nonceOf(n++, last));
		yield Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]);
	}
}

/** Yields only bytes that were checked. Throws on a wrong password and on any change, also a missing end. */
export async function* decrypt(source: AsyncIterable<Uint8Array>, password: string): AsyncGenerator<Buffer> {
	const input = source[Symbol.asyncIterator]();
	let head = Buffer.alloc(0);
	while (head.length < MAGIC.length + SALT) {
		const { value, done } = await input.next();
		if (done) break;
		head = Buffer.concat([head, value]);
	}
	if (!isEncrypted(head) || head.length < MAGIC.length + SALT) throw new Error("not a file that extra-memory encrypted");
	const key = await keyOf(password, head.subarray(MAGIC.length, MAGIC.length + SALT));
	async function* body() {
		yield head.subarray(MAGIC.length + SALT);
		for (;;) {
			const { value, done } = await input.next();
			if (done) return;
			yield value;
		}
	}
	let n = 0;
	for await (const { piece, last } of pieces(body(), CHUNK + TAG)) {
		let plain: Buffer;
		try {
			const end = piece.length - TAG;
			const decipher = createDecipheriv("aes-256-gcm", key, nonceOf(n, last), { authTagLength: TAG });
			decipher.setAuthTag(piece.subarray(end));
			plain = Buffer.concat([decipher.update(piece.subarray(0, end)), decipher.final()]);
		} catch {
			throw new Error(n === 0 ? "wrong password, or the file was changed" : "the file was changed or cut short");
		}
		n++;
		yield plain;
	}
}

if (import.meta.main) {
	try {
		const convert = { encrypt, decrypt }[process.argv[2]];
		if (!convert || process.argv.length > 3) throw new Error("usage: XM_BACKUP_PASSWORD_FILE=<file> bun server/encrypt.ts encrypt|decrypt < in > out");
		// backup.sh gives the password itself to the container, which cannot see the file.
		const { XM_BACKUP_PASSWORD: given, XM_BACKUP_PASSWORD_FILE: file } = process.env;
		if (!given && !file) throw new Error("XM_BACKUP_PASSWORD_FILE is not set");
		const password = given ? checkPassword(given, "XM_BACKUP_PASSWORD") : await passwordFrom(file!);
		const out = Bun.stdout.writer();
		for await (const data of convert(Bun.stdin.stream(), password)) { out.write(data); await out.flush(); }
		await out.end();
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
