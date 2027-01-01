/**
 * Replaces secrets with "[secret removed: <kind>]" before anything is stored. Only shapes that are almost certainly
 * secrets are matched: a missed one can still be deleted, but a wrongly removed text is gone from memory.
 * Repeats that can start anywhere have a limit, or a long repetitive text takes minutes.
 */
const mark = (kind: string) => `[secret removed: ${kind}]`;

/** Whole match is the secret. */
const TOKENS: [string, RegExp][] = [
	// Text can be clipped before the END line: then everything after BEGIN goes.
	["private-key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g],
	["aws-key-id", /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g],
	["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g],
	["gitlab-token", /\b(?:glpat|gloas|gldt|glrtr?|glcbt|gljsrt|glptt|glft|glimt|glagent|glwt|glsoat|glffct|glhcat)-(?=[A-Za-z_.-]{0,100}\d)[A-Za-z0-9_.-]{20,}/g],
	["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
	["api-key", /\bsk-(?=[A-Za-z_-]{0,100}\d)[A-Za-z0-9_-]{32,}/g],
	["stripe-key", /\b(?:[sr]k_(?:live|test)_|whsec_)[A-Za-z0-9]{16,}/g],
	["slack-token", /\bxox[a-z]-[A-Za-z0-9-]{20,}/g],
	["slack-token", /\bxapp-\d-[A-Z0-9]{8,}-\d{8,}-[A-Za-z0-9]{32,}/g],
	["slack-webhook", /\bhttps:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{20,}/g],
	["discord-webhook", /\bhttps:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{15,}\/[A-Za-z0-9_-]{40,}/g],
	["google-key", /\bAIza[A-Za-z0-9_-]{35}/g],
	["google-secret", /\bGOCSPX-[A-Za-z0-9_-]{20,}/g],
	["npm-token", /\bnpm_[A-Za-z0-9]{36}\b/g],
	["pypi-token", /\bpypi-[A-Za-z0-9_-]{50,}/g],
	["huggingface-token", /\bhf_[A-Za-z0-9]{30,}/g],
	["groq-key", /\bgsk_[A-Za-z0-9]{40,}/g],
	["xai-key", /\bxai-[A-Za-z0-9]{60,}/g],
	["docker-token", /\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{20,}/g],
	["digitalocean-token", /\bdo[opr]_v1_[a-f0-9]{64}/g],
	["sendgrid-key", /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{32,64}/g],
	["notion-token", /\bntn_[A-Za-z0-9]{40,}/g],
	["linear-key", /\blin_(?:api|oauth)_[A-Za-z0-9]{32,}/g],
	["shopify-token", /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}/g],
	["supabase-key", /\bsb(?:p|_secret)_[A-Za-z0-9_-]{30,}/g],
	["tailscale-key", /\btskey-[a-z]{2,20}-[A-Za-z0-9]{8,}-[A-Za-z0-9]{16,}/g],
	["telegram-token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g],
	["age-key", /\bAGE-SECRET-KEY-1[0-9A-Z]{58}/g],
	["cloudflare-token", /\bcf(?:k|ut|at|oat)_[A-Za-z0-9_-]{40,}/g],
	["vercel-token", /\bvc[piark]_(?=[A-Za-z_-]{0,100}\d)[A-Za-z0-9_-]{24,}/g],
	["databricks-token", /\bdapi[a-f0-9]{32}(?:-\d)?\b/g],
	["atlassian-token", /\bATATT3[A-Za-z0-9_=-]{50,}/g],
	["doppler-token", /\bdp\.(?:pt|st|ct|sa|scim|audit)\.(?:[a-z0-9_-]{1,40}\.)?[A-Za-z0-9]{40,}/g],
	["vault-token", /\bhv[sbr]\.(?=[A-Za-z_-]{0,100}\d)[A-Za-z0-9_-]{24,}/g],
	["grafana-token", /\bglsa_[A-Za-z0-9]{32}_[a-fA-F0-9]{8}\b/g],
	["postman-key", /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}\b/g],
	["planetscale-token", /\bpscale_(?:tkn|pw|oauth)_[A-Za-z0-9_.=-]{32,}/g],
	["figma-token", /\bfig[dour]_[A-Za-z0-9_-]{38,}/g],
	["replicate-token", /\br8_[A-Za-z0-9]{37}\b/g],
	["perplexity-key", /\bpplx-[A-Za-z0-9]{40,}/g],
	["rubygems-key", /\brubygems_[a-f0-9]{48}\b/g],
	["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
];

/** Group 1 is kept: it says what the secret was for. Values starting with $, < or { are placeholders and stay. */
const LABELLED: [string, RegExp][] = [
	["password", /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>]{0,100}:)(?![$<{[*])[^\s/@"'<>]{3,200}(?=@[\w[])/gi],
	["token", /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)[A-Za-z0-9+/_=.~-]{16,}/gi],
	["token", /(\bx-(?:api-key|auth-token)["']?\s{0,5}[:=]\s{0,5}["']?)(?![$<{[*])(?=[A-Za-z_.-]{0,200}\d)[A-Za-z0-9+/_=.~-]{16,}/gi],
	// NAME_TOKEN=value and NAME_TOKEN: value. The value needs a digit and a letter, so code such as API_TOKEN=getToken stays.
	["value", /(\b[A-Z0-9_]{0,100}(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]{0,100}\\?["']?\s?[=:]\s?\\?["']?)(?=[A-Za-z+/_=~-]{0,200}\d)(?=[\d+/_=~-]{0,200}[A-Za-z])[A-Za-z0-9+/_=~-]{12,}/g],
];

/**
 * Removes one chosen text, in each way that it can be written: as it is, and as JSON writes it inside the input of a tool call.
 * There a quote, a backslash or a line break is escaped, also twice when JSON holds JSON, and some tools write ö as \\u00f6.
 */
export function textRemover(chosen: string): (text: string) => string {
	const json = (s: string) => JSON.stringify(s).slice(1, -1);
	const ascii = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
	const once = json(chosen);
	// The longest first: a shorter one can be a part of it, and would leave the rest.
	const forms = [...new Set([chosen, once, ascii(once), json(once), json(ascii(once))])].sort((a, b) => b.length - a.length);
	return (text) => forms.reduce((out, form) => out.replaceAll(form, () => "[removed]"), text);
}

export function redact(text: string): string {
	let out = text;
	for (const [kind, pattern] of TOKENS) out = out.replace(pattern, mark(kind));
	for (const [kind, pattern] of LABELLED) out = out.replace(pattern, (_m, label: string) => label + mark(kind));
	return out;
}
