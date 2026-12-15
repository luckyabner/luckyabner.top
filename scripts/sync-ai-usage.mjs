#!/usr/bin/env node
/** Sync aggregate token counts. Use --dry-run for JSON only, --force to bypass
 * unchanged checks, or --kv for direct remote + local writes via Wrangler. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import { aggregateT3UsageSummary, AI_USAGE_KV_KEY } from "../src/lib/ai-usage-summary.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const defaultUrl = "https://luckyabner.com/api/ai-usage";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function syncToken() {
	if (process.env.AI_USAGE_SYNC_TOKEN?.trim()) return process.env.AI_USAGE_SYNC_TOKEN.trim();
	const path = join(root, ".env");
	return existsSync(path) ? parseEnv(readFileSync(path, "utf8")).AI_USAGE_SYNC_TOKEN?.trim() : "";
}

function writeKv(payload) {
	const dir = mkdtempSync(join(tmpdir(), "cyberhome-ai-usage-"));
	try {
		const file = join(dir, "payload.json");
		writeFileSync(file, payload, { mode: 0o600 });
		const pnpm = join(homedir(), "Library/pnpm/pnpm");
		for (const target of ["--remote", "--local"]) {
			execFileSync(existsSync(pnpm) ? pnpm : "pnpm", [
				"exec", "wrangler", "kv", "key", "put", AI_USAGE_KV_KEY,
				"--binding", "CYBERHOME_KV", target, "--path", file,
			], { cwd: root, stdio: "inherit" });
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

async function main() {
	const { values: flags } = parseArgs({ options: {
		force: { type: "boolean" }, "dry-run": { type: "boolean" }, kv: { type: "boolean" },
		url: { type: "string", default: process.env.AI_USAGE_SYNC_URL || defaultUrl },
		cache: { type: "string", default: process.env.T3_USAGE_CACHE_PATH || join(homedir(), ".t3/userdata/usage-summary-cache-v1.json") },
	} });

	const { cache, url } = flags;
	if (!existsSync(cache)) throw new Error(`Cache not found: ${cache}`);
	// launchd may wake with no file changes. Skip reading/parsing a large source
	// only after a successful upload to this destination, within the same UTC day.
	const state = join(tmpdir(), `cyberhome-ai-usage-${sha256(flags.kv ? defaultUrl : url)}.sha256`);
	const { dev, ino, size, mtimeNs, ctimeNs } = statSync(cache, { bigint: true });
	const fingerprint = [AI_USAGE_KV_KEY, dev, ino, size, mtimeNs, ctimeNs, new Date().toISOString().slice(0, 10)].join(":");
	const canSkip = !flags.force && !flags.kv && !flags["dry-run"];
	const [previousHash, previousFile] = canSkip && existsSync(state) ? readFileSync(state, "utf8").split("\n") : [];
	const skipped = () => console.log("AI usage unchanged; skipped upload.");
	if (fingerprint === previousFile && /^[a-f\d]{64}$/.test(previousHash)) return skipped();

	const payload = aggregateT3UsageSummary(JSON.parse(readFileSync(cache, "utf8")));
	if (!payload) throw new Error("T3 usage cache has no valid summary buckets.");
	if (flags["dry-run"]) return console.log(JSON.stringify(payload, null, 2));
	const serialized = JSON.stringify(payload);
	const total = payload.totalTokens.toLocaleString("en-US");
	// A changed file may contain only an updated read timestamp.
	const digest = sha256(JSON.stringify({ ...payload, updatedAt: undefined }));
	const remember = () => writeFileSync(state, `${digest}\n${fingerprint}\n`, { mode: 0o600 });
	if (flags.kv) {
		writeKv(serialized);
		remember();
		return console.log(`Synced AI usage directly to Cloudflare KV remote + local (${total} tokens).`);
	}
	if (previousHash === digest) {
		remember();
		return skipped();
	}

	const token = syncToken();
	if (!token) throw new Error("Missing AI_USAGE_SYNC_TOKEN in .env or environment.");
	const response = await fetch(url, {
		method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
		body: serialized, redirect: "error", signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) throw new Error(`Sync failed (${response.status}).`);
	remember();
	console.log(`Synced AI usage to ${url} (${total} tokens, ${payload.days.length}d).`);
}

main().catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
