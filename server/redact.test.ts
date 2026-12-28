import { describe, expect, test } from "bun:test";
import { redact } from "./redact";

// Built from parts so that no secret scanner mistakes this file for a leak.
const A = "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6";
const j = (...parts: string[]) => parts.join("");

describe("redact", () => {
	test.each([
		["github-token", j("gh", "p_", A)], ["github-token", j("github", "_pat_", A, "_", A)],
		["aws-key-id", j("AK", "IA", "ABCDEFGH12345678")], ["anthropic-key", j("sk-", "ant-", "api03-", A)],
		["api-key", j("sk-", "proj-", A)], ["slack-token", j("xo", "xb-", "123456789012-", A)],
		["google-key", j("AI", "za", A.slice(0, 35))], ["npm-token", j("np", "m_", A)],
		["stripe-key", j("sk", "_live_", A)], ["gitlab-token", j("gl", "pat-", A)],
		["jwt", j("ey", "JhbGciOiJIUzI1NiJ9.", "ey", "JzdWIiOiIxMjM0NTYifQ.", A)],
	])("removes a %s", (kind, secret) => {
		expect(redact(`use ${secret} now`)).toBe(`use [secret removed: ${kind}] now`);
	});
	test("removes a private key, also when its end was clipped", () => {
		const begin = j("-----BEGIN RSA ", "PRIVATE KEY-----"), end = j("-----END RSA ", "PRIVATE KEY-----");
		expect(redact(`a ${begin}\\nMIIE\n${end} b`)).toBe("a [secret removed: private-key] b");
		expect(redact(`a ${begin}\nMIIE…`)).toBe("a [secret removed: private-key]");
	});
	test("keeps the label of a labelled secret", () => {
		expect(redact("postgres://cm:hunter22@db:5432/x")).toBe("postgres://cm:[secret removed: password]@db:5432/x");
		expect(redact(`Authorization: Bearer ${A}`)).toBe("Authorization: Bearer [secret removed: token]");
		expect(redact(`export XM_TOKEN="${A}" && x`)).toBe('export XM_TOKEN="[secret removed: value]" && x');
		expect(redact(JSON.stringify({ c: `{"DB_PASSWORD":"${A}"}` }))).toBe('{"c":"{\\"DB_PASSWORD\\":\\"[secret removed: value]\\"}"}');
	});
	test("leaves ordinary text and code alone", () => {
		for (const text of [
			"XM_TOKEN=$XM_TOKEN", "API_TOKEN=getTokenFromStore()", "postgres://cm:${PG_PASSWORD}@pg:5432/x", "token: string; password = readPassword()",
			"https://example.com:8080/a@b", "git@github.com:owner/repo.git", "SYNC_TOKEN_SHA256 missing", "Authorization: Bearer <XM_TOKEN>",
			"task-list-with-a-very-long-kebab-name-for-2026-planning", "ssh://user@host:22/path", "0b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11", "MAX_TOKENS=200000",
		]) expect(redact(text)).toBe(text);
	});
	test("stays fast on long hostile text", () => {
		const started = performance.now();
		for (const s of ["A_TOKEN", "TOKEN=", "TOKEN=1", "sk-", "sk-a", "a://", "eyJ", "-----BEGIN PRIVATE KEY", "A", "x:"]) redact(s.repeat(200_000 / s.length));
		expect(performance.now() - started).toBeLessThan(1000);
	});
});
