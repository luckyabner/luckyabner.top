import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { aggregateT3UsageSummary, fetchAiUsage, sanitizeAiUsagePayload, saveAiUsage } from "../../src/lib/ai-usage.ts";
import { POST } from "../../src/pages/api/ai-usage.ts";

const day = "2024-02-29";
const source = {
	untilDay: "2024-03-01", readAt: "2024-03-01T05:00:00+08:00",
	buckets: [
		{ day, provider: " Codex ", model: "a/b", sessions: 2, path: "/private", totals: {
			cachedInputTokens: 10, uncachedInputTokens: 20, outputTokens: 5, reasoningTokens: 3, cacheCreationTokens: 2,
		} },
		{ day, provider: "codex", model: "a/b", sessions: 1, totals: { outputTokens: 5 } },
		{ day: "2024-03-01", provider: "pi", model: "a/b", totals: { outputTokens: 45 } },
		{ day: "2024-02-27", totals: { outputTokens: 99 } }, null,
	],
};
const cache = (summary) => ({ entries: [{ summary }] });
const data = aggregateT3UsageSummary(cache(source), 3);

test("aggregation handles a leap day, zero days, ties, and model IDs shared across providers", () => {
	assert.deepEqual(data.days, [
		{ day: "2024-02-28", total: 0, byProvider: {} },
		{ day, total: 45, byProvider: { codex: 45 } },
		{ day: "2024-03-01", total: 45, byProvider: { pi: 45 } },
	]);
	assert.equal(data.updatedAt, "2024-02-29T21:00:00.000Z");
	assert.deepEqual(data.breakdown, { cachedInput: 10, uncachedInput: 20, cacheWrite: 2, output: 55, reasoning: 3 });
	assert.deepEqual(data.peakDay, { day, tokens: 45 });
	assert.equal(data.totalTokens, 90);
	assert.equal(data.totalSessions, 3);
	assert.equal(data.activeDays, 2);
	assert.deepEqual(data.models.map((m) => [m.provider, m.share]), [["codex", 50], ["pi", 50]]);
	assert.deepEqual(sanitizeAiUsagePayload(data), data);
});

test("invalid dates, duplicate days, reversed ranges and oversized windows cannot replace telemetry", () => {
	for (const length of [-1, 0, 1.5, 96, NaN, Infinity]) {
		assert.equal(aggregateT3UsageSummary(cache(source), length), null);
	}
	for (const untilDay of ["2023-02-29", "2024-13-01", "2024-03-00", "not a day"]) {
		assert.equal(aggregateT3UsageSummary(cache({ ...source, untilDay })), null);
		assert.equal(sanitizeAiUsagePayload({ ...data, untilDay }), null);
	}
	for (const days of [
		[], [null], [{ day: "2024-02-27", total: 0 }], [{ day, total: 0 }, { day, total: 0 }],
		[{ day, total: -1 }], [{ day, total: 1, byProvider: { pi: 2 } }], [{ day, total: { toString: null } }],
	]) {
		assert.equal(sanitizeAiUsagePayload({ ...data, days }), null);
	}
	assert.equal(sanitizeAiUsagePayload({ ...data, sinceDay: "2024-04-01" }), null);
});

test("only aggregate fields survive, including for unusual provider keys and local model paths", () => {
	const buckets = ["constructor", "__proto__", "/private/name"].map((provider) => ({
		day, provider, model: "/private/model", totals: { outputTokens: 2, cachedInputTokens: { toString: null } },
	}));
	const safe = aggregateT3UsageSummary(cache({ ...source, buckets }), 2);
	assert.deepEqual(safe.days[0].byProvider, { other: 6 });
	assert.equal(safe.models[0].id, "unknown");
	assert.deepEqual(sanitizeAiUsagePayload({ ...safe, cost: 20, totalTokens: 42, path: "/private" }), safe);
});

test("a slow KV read cannot overwrite a later POST or share data across bindings", async () => {
	const pending = Promise.withResolvers();
	const env = { CYBERHOME_KV: { get: () => pending.promise, put: async () => {} } };
	const first = fetchAiUsage(env);
	assert.equal(await saveAiUsage(env, data), true);
	pending.resolve(null);
	assert.equal(await first, data);
	assert.equal(await fetchAiUsage(env), data);
	assert.equal(await fetchAiUsage(), null);
	assert.equal(await fetchAiUsage({ CYBERHOME_KV: { ...env.CYBERHOME_KV, get: async () => { throw Error(); } } }), null);
});

test("the POST endpoint authenticates before parsing and handles KV write failures and retry", async () => {
	let stored;
	const env = { AI_USAGE_SYNC_TOKEN: "test", CYBERHOME_KV: { get: () => stored, put: async () => { throw Error(); } } };
	const send = (body, token = "test") => POST({
		locals: { runtime: { env } },
		request: new Request("https://example.invalid/", { method: "POST", body, headers: { Authorization: `Bearer ${token}` } }),
	});
	assert.equal((await send("?", "fail")).status, 401);
	assert.equal((await send("😊".repeat(131073))).status, 413);
	assert.equal((await send(null)).status, 400);
	assert.equal((await send("?")).status, 400);
	assert.equal((await send("{}")).status, 400);
	assert.equal((await send(JSON.stringify(data))).status, 503);
	assert.equal(await fetchAiUsage(env), null);
	env.CYBERHOME_KV.put = async (_, body) => { stored = JSON.parse(body); };
	const result = await send(JSON.stringify({ ...data, extra: "private" }));
	assert.deepEqual(await result.json(), { ok: true, updatedAt: data.updatedAt, totalTokens: 90, days: 3 });
	assert.deepEqual(stored, data);
});

test("CLI deduplicates per URL, retries failures, and respects --dry-run, --force and --kv", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "cyberhome-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "cache.json");
	const script = fileURLToPath(new URL("../sync-ai-usage.mjs", import.meta.url));
	const stub = `
		import child from "node:child_process";
		import { syncBuiltinESMExports } from "node:module";
		child.execFileSync = (_, args) => console.log("KV", args.includes("--remote") ? "remote" : "local");
		syncBuiltinESMExports();
		globalThis.fetch = async (url, { body }) => {
			console.log("POST", JSON.parse(body).totalTokens);
			return new Response(null, { status: url.endsWith("/fail") ? 503 : 200 });
		};
	`;
	const run = (...flags) => {
		const result = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(stub), script, "--cache", file, ...flags], {
			encoding: "utf8", env: { HOME: dir, TMPDIR: dir, AI_USAGE_SYNC_URL: "https://example.invalid", AI_USAGE_SYNC_TOKEN: "test" },
		});
		assert.equal(result.status, flags.includes("https://example.invalid/fail") ? 1 : 0, result.stderr);
		return result.stdout;
	};
	const write = (overrides = {}) => writeFileSync(file, JSON.stringify(cache({ ...source, ...overrides })));
	write();
	assert.deepEqual(JSON.parse(run("--dry-run")), aggregateT3UsageSummary(cache(source)));
	assert.match(run(), /POST 189/);
	assert.match(run(), /unchanged/);
	write({ readAt: "2024-03-02" });
	assert.match(run(), /unchanged/);
	assert.match(run("--force"), /POST 189/);
	assert.match(run("--url", "https://example.invalid/other"), /POST 189/);
	for (let i = 0; i < 2; i++) assert.match(run("--url", "https://example.invalid/fail"), /POST 189/);
	write({ untilDay: "2024-04-01" });
	assert.match(run(), /POST 0/);
	assert.match(run("--kv"), /KV remote\nKV local/);
	assert.equal(readdirSync(dir, { withFileTypes: true }).some((file) => file.isDirectory()), false);
});
