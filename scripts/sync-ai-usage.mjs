#!/usr/bin/env node
/**
 * Syncs sanitized 30-day AI token telemetry from T3 Code's local summary cache
 * (~/.t3/userdata/usage-summary-cache-v1.json) to Abner's CyberHome Cloudflare KV.
 *
 * Privacy guarantee:
 * - Zero conversation text, zero prompts, zero local file paths, zero USD cost.
 * - Exits immediately (<10ms) if the aggregated payload hash has not changed.
 *
 * Usage:
 *   node scripts/sync-ai-usage.mjs               # POST to https://luckyabner.com/api/ai-usage
 *   node scripts/sync-ai-usage.mjs --force       # Force upload even if hash matches
 *   node scripts/sync-ai-usage.mjs --kv          # Push directly via wrangler KV (--remote)
 *   node scripts/sync-ai-usage.mjs --dry-run     # Print sanitized JSON without uploading
 *   node scripts/sync-ai-usage.mjs --url http://localhost:4321/api/ai-usage
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");

const DEFAULT_CACHE_PATH = join(
	homedir(),
	".t3",
	"userdata",
	"usage-summary-cache-v1.json",
);
const DEFAULT_SYNC_URL = "https://luckyabner.com/api/ai-usage";
const HASH_STATE_PATH = join(tmpdir(), "cyberhome-ai-usage-sync.sha256");

const PROVIDER_LABELS = {
	claude: "Claude Code",
	antigravity: "Antigravity",
	codex: "Codex",
	pi: "Pi",
	cursor: "Cursor",
	opencode: "OpenCode",
};

function parseArgs(argv) {
	const flags = {
		force: false,
		dryRun: false,
		kv: false,
		url: process.env.AI_USAGE_SYNC_URL || DEFAULT_SYNC_URL,
		cachePath: process.env.T3_USAGE_CACHE_PATH || DEFAULT_CACHE_PATH,
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--force") flags.force = true;
		else if (arg === "--dry-run") flags.dryRun = true;
		else if (arg === "--kv") flags.kv = true;
		else if (arg === "--url" && argv[i + 1]) {
			flags.url = argv[i + 1];
			i += 1;
		} else if (arg === "--cache" && argv[i + 1]) {
			flags.cachePath = argv[i + 1];
			i += 1;
		}
	}
	return flags;
}

function readEnvToken() {
	if (process.env.AI_USAGE_SYNC_TOKEN?.trim()) {
		return process.env.AI_USAGE_SYNC_TOKEN.trim();
	}
	const envPath = join(REPO_ROOT, ".env");
	if (!existsSync(envPath)) return "";
	const raw = readFileSync(envPath, "utf8");
	const match = raw.match(/^AI_USAGE_SYNC_TOKEN=(.+)$/m);
	return match ? match[1].trim().replace(/^["']|["']$/g, "") : "";
}

function toNonNegInt(value) {
	const num = Number(value);
	return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

function formatProviderLabel(id) {
	return PROVIDER_LABELS[id] ?? (id ? id[0].toUpperCase() + id.slice(1) : "Other");
}

function aggregateSummary(rawCache, windowDays = 30) {
	const summary = rawCache?.entries?.[0]?.summary;
	if (!summary || !Array.isArray(summary.buckets)) {
		throw new Error("T3 usage cache has no summary buckets.");
	}

	const untilDay =
		typeof summary.untilDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(summary.untilDay)
			? summary.untilDay
			: new Date().toISOString().slice(0, 10);

	const endMs = Date.parse(`${untilDay}T00:00:00Z`);
	const dayList = [];
	for (let i = windowDays - 1; i >= 0; i -= 1) {
		dayList.push(new Date(endMs - i * 86_400_000).toISOString().slice(0, 10));
	}
	const sinceDay = dayList[0];

	const dayMap = new Map();
	for (const day of dayList) {
		dayMap.set(day, { day, total: 0, byProvider: {} });
	}

	const providerTotals = new Map();
	const modelTotals = new Map();
	let totalTokens = 0;
	let totalSessions = 0;
	const breakdown = {
		cachedInput: 0,
		uncachedInput: 0,
		cacheWrite: 0,
		output: 0,
		reasoning: 0,
	};

	for (const bucket of summary.buckets) {
		if (!bucket?.day || !dayMap.has(bucket.day)) continue;
		const t = bucket.totals ?? {};
		const uncached = toNonNegInt(t.uncachedInputTokens);
		const cached = toNonNegInt(t.cachedInputTokens);
		const cacheWrite = toNonNegInt(t.cacheCreationTokens);
		const output = toNonNegInt(t.outputTokens);
		const reasoning = toNonNegInt(t.reasoningTokens);
		const tokens = uncached + cached + cacheWrite + output + reasoning;
		const sessions = toNonNegInt(bucket.sessions);
		if (tokens <= 0) continue;

		const provider = String(bucket.provider || "other").trim().toLowerCase().slice(0, 32);
		const model = String(bucket.model || "unknown").trim().slice(0, 80);

		totalTokens += tokens;
		totalSessions += sessions;
		breakdown.uncachedInput += uncached;
		breakdown.cachedInput += cached;
		breakdown.cacheWrite += cacheWrite;
		breakdown.output += output;
		breakdown.reasoning += reasoning;

		const dayPoint = dayMap.get(bucket.day);
		dayPoint.total += tokens;
		dayPoint.byProvider[provider] = (dayPoint.byProvider[provider] ?? 0) + tokens;

		const p = providerTotals.get(provider) ?? { tokens: 0, sessions: 0 };
		p.tokens += tokens;
		p.sessions += sessions;
		providerTotals.set(provider, p);

		const modelKey = `${provider}::${model}`;
		const m = modelTotals.get(modelKey) ?? { provider, tokens: 0 };
		m.tokens += tokens;
		modelTotals.set(modelKey, m);
	}

	const days = dayList.map((day) => dayMap.get(day));
	const activeDays = days.filter((d) => d.total > 0).length;

	let peakDay = null;
	for (const d of days) {
		if (d.total > 0 && (!peakDay || d.total > peakDay.tokens)) {
			peakDay = { day: d.day, tokens: d.total };
		}
	}

	const providers = [...providerTotals.entries()]
		.sort((a, b) => b[1].tokens - a[1].tokens)
		.map(([id, stats]) => ({
			id,
			label: formatProviderLabel(id),
			tokens: stats.tokens,
			share: totalTokens > 0 ? Math.round((stats.tokens / totalTokens) * 1000) / 10 : 0,
			sessions: stats.sessions,
		}));

	const models = [...modelTotals.entries()]
		.sort((a, b) => b[1].tokens - a[1].tokens)
		.slice(0, 5)
		.map(([key, stats]) => ({
			id: key.slice(key.indexOf("::") + 2),
			provider: stats.provider,
			tokens: stats.tokens,
			share: totalTokens > 0 ? Math.round((stats.tokens / totalTokens) * 1000) / 10 : 0,
		}));

	const updatedAt =
		typeof summary.readAt === "string" && !Number.isNaN(Date.parse(summary.readAt))
			? new Date(summary.readAt).toISOString()
			: new Date().toISOString();

	return {
		version: 1,
		updatedAt,
		sinceDay,
		untilDay,
		windowDays,
		totalTokens,
		totalSessions,
		activeDays,
		peakDay,
		breakdown,
		providers,
		models,
		days,
	};
}

async function main() {
	const flags = parseArgs(process.argv.slice(2));
	if (!existsSync(flags.cachePath)) {
		console.error(`Cache not found: ${flags.cachePath}`);
		process.exit(1);
	}

	const raw = JSON.parse(readFileSync(flags.cachePath, "utf8"));
	const payload = aggregateSummary(raw, 30);
	const serialized = JSON.stringify(payload);

	if (flags.dryRun) {
		console.log(JSON.stringify(payload, null, 2));
		return;
	}

	const hashTarget = JSON.stringify({ ...payload, updatedAt: undefined });
	const digest = createHash("sha256").update(hashTarget).digest("hex");

	if (!flags.force && !flags.kv && existsSync(HASH_STATE_PATH)) {
		const prev = readFileSync(HASH_STATE_PATH, "utf8").trim();
		if (prev === digest) {
			console.log("AI usage unchanged; skipped upload.");
			return;
		}
	}

	if (flags.kv) {
		const tmpFile = join(tmpdir(), "cyberhome-ai-usage-payload.json");
		writeFileSync(tmpFile, serialized, { mode: 0o600 });
		const pnpmBin = existsSync("/Users/abner/Library/pnpm/pnpm")
			? "/Users/abner/Library/pnpm/pnpm"
			: "pnpm";
		for (const targetFlag of ["--remote", "--local"]) {
			execFileSync(
				pnpmBin,
				[
					"exec",
					"wrangler",
					"kv",
					"key",
					"put",
					"ai-usage:v1",
					"--binding",
					"CYBERHOME_KV",
					targetFlag,
					"--path",
					tmpFile,
				],
				{ cwd: REPO_ROOT, stdio: "inherit" },
			);
		}
		writeFileSync(HASH_STATE_PATH, `${digest}\n`, { mode: 0o600 });
		console.log(
			`Synced AI usage directly to Cloudflare KV remote + local (${payload.totalTokens.toLocaleString("en-US")} tokens).`,
		);
		return;
	}

	const token = readEnvToken();
	if (!token) {
		console.error("Missing AI_USAGE_SYNC_TOKEN in .env or environment.");
		process.exit(1);
	}

	const res = await fetch(flags.url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
		},
		body: serialized,
	});

	if (!res.ok) {
		const text = await res.text().catch(() => "");
		console.error(`Sync failed (${res.status}): ${text.slice(0, 200)}`);
		process.exit(1);
	}

	writeFileSync(HASH_STATE_PATH, `${digest}\n`, { mode: 0o600 });
	console.log(
		`Synced AI usage to ${flags.url} (${payload.totalTokens.toLocaleString("en-US")} tokens, ${payload.days.length}d).`,
	);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
