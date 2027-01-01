import { describe, expect, test } from "bun:test";
import { redact, textRemover } from "./redact";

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
		["slack-webhook", j("https://hooks.sl", "ack.com/services/T00000000/B00000000/", A.slice(0, 24))],
		["discord-webhook", j("https://disc", "ord.com/api/webhooks/123456789012345678/", A, A)],
		["google-secret", j("GOC", "SPX-", A)], ["pypi-token", j("py", "pi-", A, A)], ["huggingface-token", j("h", "f_", A)],
		["groq-key", j("gs", "k_", A, A)], ["xai-key", j("xa", "i-", A, A)], ["docker-token", j("dck", "r_pat_", A)],
		["digitalocean-token", j("do", "p_v1_", "0123456789abcdef".repeat(4))], ["sendgrid-key", j("S", "G.", A.slice(0, 22), ".", A, "abcdefg")],
		["notion-token", j("nt", "n_", A, "abcdefghij")], ["linear-key", j("li", "n_api_", A)], ["shopify-token", j("shp", "at_", "0123456789abcdef".repeat(2))],
		["supabase-key", j("sb", "p_", A)], ["supabase-key", j("sb", "_secret_", A)], ["tailscale-key", j("ts", "key-auth-", A.slice(0, 12), "-", A)],
		["telegram-token", j("123456789", ":AA", A.slice(0, 33))], ["age-key", j("AGE-", "SECRET-KEY-1", A.toUpperCase(), A.toUpperCase().slice(0, 22))],
		["cloudflare-token", j("cf", "ut_", A, "12345678")], ["cloudflare-token", j("cf", "k_", A, "12345678")], ["vercel-token", j("vc", "p_", A)],
		["gitlab-token", j("gl", "rt-", "t1_", A)], ["gitlab-token", j("gl", "agent-", A)], ["slack-token", j("xa", "pp-1-", "A0123456789-", "1234567890123-", "0123456789abcdef".repeat(4))],
		["databricks-token", j("da", "pi", "0123456789abcdef".repeat(2), "-2")], ["atlassian-token", j("ATA", "TT3", A, A, "=1A2B3C4D")],
		["doppler-token", j("dp", ".pt.", A, "abcdefg")], ["doppler-token", j("dp", ".st.dev_main.", A, "abcdefg")], ["vault-token", j("hv", "s.", A)],
		["grafana-token", j("gl", "sa_", A.slice(0, 32), "_0a1b2c3d")], ["postman-key", j("PM", "AK-", "0123456789ab".repeat(2), "-", "0123456789abcdef".repeat(2), "01")],
		["planetscale-token", j("psc", "ale_tkn_", A)], ["figma-token", j("fi", "gd_", A, "abcd")], ["replicate-token", j("r", "8_", A, "a")],
		["perplexity-key", j("pp", "lx-", A, A)], ["rubygems-key", j("ruby", "gems_", "0123456789abcdef".repeat(3))],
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
		expect(redact(`curl -H "X-Api-Key: ${A}"`)).toBe('curl -H "X-Api-Key: [secret removed: token]"');
		expect(redact(`export XM_TOKEN="${A}" && x`)).toBe('export XM_TOKEN="[secret removed: value]" && x');
		expect(redact(JSON.stringify({ c: `{"DB_PASSWORD":"${A}"}` }))).toBe('{"c":"{\\"DB_PASSWORD\\":\\"[secret removed: value]\\"}"}');
	});
	test("leaves ordinary text and code alone", () => {
		for (const text of [
			"XM_TOKEN=$XM_TOKEN", "API_TOKEN=getTokenFromStore()", "postgres://cm:${PG_PASSWORD}@pg:5432/x", "token: string; password = readPassword()",
			"https://example.com:8080/a@b", "git@github.com:owner/repo.git", "SYNC_TOKEN_SHA256 missing", "Authorization: Bearer <XM_TOKEN>",
			"task-list-with-a-very-long-kebab-name-for-2026-planning", "ssh://user@host:22/path", "0b9c2f6e-1c1e-4b52-9d53-0f8f5a5d8f11", "MAX_TOKENS=200000",
			"x-api-key: ${API_KEY}", "x-api-key: your-api-key-goes-here", "https://hooks.slack.com/services/...", "hf_hub_download(repo_id)", "10:30:AA", "pypi-publish-action", "https://discord.com/api/webhooks/<id>",
			"glagent-configuration-for-the-cluster", "vcp_connection_pool_settings_default", "dapi", "hvs.example", "rubygems_mirror", "figd_token", "cfut_<40 characters>", "glft-feed-token-goes-here-please",
		]) expect(redact(text)).toBe(text);
	});
	test("stays fast on long hostile text", () => {
		const started = performance.now();
		for (const s of ["A_TOKEN", "TOKEN=", "TOKEN=1", "sk-", "sk-a", "a://", "eyJ", "-----BEGIN PRIVATE KEY", "A", "x:", "x-api-key: ", "x-api-key:a", "SG.a", "tskey-a", "https://hooks.slack.com/", "1", "sb_secret_", "glrt-", "glrt-a", "vcp_", "hvs.a", "dp.st.a.", "dp.st.", "ATATT3", "xapp-1-A", "dapi0"]) redact(s.repeat(200_000 / s.length));
		expect(performance.now() - started).toBeLessThan(1000);
	});
});

test("a chosen text goes in every way that a tool call can write it", () => {
	const chosen = 'pa"ss\\wö\nrd$&', remove = textRemover(chosen), json = JSON.stringify({ command: `login '${chosen}'` });
	const ascii = json.replace("ö", "\\u00f6");
	expect(remove(`${chosen} x ${chosen}`)).toBe("[removed] x [removed]");
	for (const text of [json, ascii]) {
		expect(remove(text)).toBe(`{"command":"login '[removed]'"}`);
		expect(remove(JSON.stringify({ input: text }))).toBe(JSON.stringify({ input: `{"command":"login '[removed]'"}` }));
	}
	expect(remove("pa ss")).toBe("pa ss");
});
