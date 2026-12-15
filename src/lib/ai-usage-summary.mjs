// Shared by the local Node sync job and the Worker. Only aggregate fields leave this module.
export const AI_USAGE_KV_KEY = "ai-usage:v1";
export const MAX_WINDOW_DAYS = 95;
export const DAY_MS = 86_400_000;

const labels = {
	claude: "Claude Code", antigravity: "Antigravity", codex: "Codex",
	pi: "Pi", cursor: "Cursor", opencode: "OpenCode",
};

export function formatProviderLabel(id) {
	const key = id.trim().toLowerCase();
	if (Object.hasOwn(labels, key)) return labels[key];
	return key ? key[0].toUpperCase() + key.slice(1) : "Other";
}

export function shortName(value, limit = 80) {
	if (typeof value !== "string") return "";
	const text = value.trim();
	// Local model runners sometimes use a file path in place of a model ID.
	if (/^(?:[~/\\]|[A-Za-z]:[\\/]|file:)|(?:^|[\\/])\.\.(?:[\\/]|$)|[\r\n]/i.test(text)) return "";
	return text.slice(0, limit);
}

export function providerId(value) {
	const id = shortName(value, 32).toLowerCase();
	return Object.hasOwn(Object.prototype, id) ? "" : id;
}

export function count(value) {
	const n = typeof value === "string" ? Number(value) : value;
	return typeof n === "number" && n > 0 && n <= Number.MAX_SAFE_INTEGER ? Math.round(n) : 0;
}

export function share(tokens, total) {
	return total > 0 ? Math.min(100, Math.round((tokens / total) * 1000) / 10) : 0;
}

/** @returns {value is string} */
export function isDay(value) {
	return typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
		&& Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

export function timestamp(value) {
	const ms = typeof value === "string" ? Date.parse(value) : NaN;
	return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();
}

export function dayStats(days) {
	let totalTokens = 0;
	let activeDays = 0;
	let peakDay = null;
	for (const { day, total } of days) {
		if (!total) continue;
		totalTokens += total;
		activeDays++;
		if (!peakDay || total > peakDay.tokens) peakDay = { day, tokens: total };
	}
	return { totalTokens, activeDays, peakDay };
}

/** @returns {import("./ai-usage.ts").AiUsageData | null} */
export function aggregateT3UsageSummary(cache, windowDays = 30) {
	const summary = cache?.entries?.[0]?.summary;
	if (!Array.isArray(summary?.buckets) || !Number.isInteger(windowDays)
		|| windowDays < 1 || windowDays > MAX_WINDOW_DAYS) return null;
	const untilDay = summary.untilDay ?? new Date().toISOString().slice(0, 10);
	if (!isDay(untilDay)) return null;
	const end = Date.parse(untilDay);
	const dayMap = new Map();
	for (let offset = windowDays - 1; offset >= 0; offset--) {
		const day = new Date(end - offset * DAY_MS).toISOString().slice(0, 10);
		if (!isDay(day)) return null;
		dayMap.set(day, { day, total: 0, byProvider: {} });
	}

	const providers = new Map();
	const models = new Map();
	const breakdown = { cachedInput: 0, uncachedInput: 0, cacheWrite: 0, output: 0, reasoning: 0 };
	let totalSessions = 0;
	for (const bucket of summary.buckets) {
		const point = dayMap.get(bucket?.day);
		if (!point) continue;
		const totals = bucket.totals ?? {};
		const cached = count(totals.cachedInputTokens);
		const uncached = count(totals.uncachedInputTokens);
		const write = count(totals.cacheCreationTokens);
		const output = count(totals.outputTokens);
		const reasoning = count(totals.reasoningTokens);
		const tokens = cached + uncached + write + output + reasoning;
		if (!tokens) continue;

		breakdown.cachedInput += cached;
		breakdown.uncachedInput += uncached;
		breakdown.cacheWrite += write;
		breakdown.output += output;
		breakdown.reasoning += reasoning;
		const sessions = count(bucket.sessions);
		totalSessions += sessions;
		const provider = providerId(bucket.provider) || "other";
		const id = shortName(bucket.model) || "unknown";
		point.total += tokens;
		point.byProvider[provider] = (point.byProvider[provider] ?? 0) + tokens;

		if (!providers.has(provider)) {
			providers.set(provider, { id: provider, label: formatProviderLabel(provider), tokens: 0, sessions: 0 });
		}
		const row = providers.get(provider);
		row.tokens += tokens;
		row.sessions += sessions;
		const key = JSON.stringify([provider, id]);
		if (!models.has(key)) models.set(key, { id, provider, tokens: 0 });
		models.get(key).tokens += tokens;
	}

	const days = [...dayMap.values()];
	const stats = dayStats(days);
	if (!Number.isSafeInteger(stats.totalTokens) || !Number.isSafeInteger(totalSessions)) return null;
	const ranked = (items, limit) => [...items.values()]
		.sort((a, b) => b.tokens - a.tokens).slice(0, limit)
		.map((item) => ({ ...item, share: share(item.tokens, stats.totalTokens) }));
	return {
		version: 1, updatedAt: timestamp(summary.readAt), sinceDay: days[0].day, untilDay, windowDays,
		...stats, totalSessions, breakdown, providers: ranked(providers), models: ranked(models, 5), days,
	};
}
