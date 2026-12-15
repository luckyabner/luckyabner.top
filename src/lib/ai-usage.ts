export interface AiUsageProviderItem {
	id: string;
	label: string;
	tokens: number;
	share: number;
	sessions: number;
}

export interface AiUsageModelItem {
	id: string;
	provider: string;
	tokens: number;
	share: number;
}

export interface AiUsageDayPoint {
	day: string;
	total: number;
	byProvider: Record<string, number>;
}

export interface AiUsageData {
	version: 1;
	updatedAt: string;
	sinceDay: string;
	untilDay: string;
	windowDays: number;
	totalTokens: number;
	totalSessions: number;
	activeDays: number;
	peakDay: { day: string; tokens: number } | null;
	breakdown: {
		cachedInput: number;
		uncachedInput: number;
		cacheWrite: number;
		output: number;
		reasoning: number;
	};
	providers: AiUsageProviderItem[];
	models: AiUsageModelItem[];
	days: AiUsageDayPoint[];
}

export const AI_USAGE_KV_KEY = "ai-usage:v1";

const PROVIDER_LABELS: Record<string, string> = {
	claude: "Claude Code",
	antigravity: "Antigravity",
	codex: "Codex",
	pi: "Pi",
	cursor: "Cursor",
	opencode: "OpenCode",
};

const CACHE_TTL_MS = 2 * 60 * 1000;
let cachedAiUsage: { data: AiUsageData; expiresAt: number } | null = null;

export function formatProviderLabel(id: string): string {
	const key = id.trim().toLowerCase();
	if (PROVIDER_LABELS[key]) return PROVIDER_LABELS[key];
	return key ? key.charAt(0).toUpperCase() + key.slice(1) : "Other";
}

export function formatCompactTokens(value: number): string {
	if (!Number.isFinite(value) || value <= 0) return "0";
	if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
	if (value >= 1e8) return `${Math.round(value / 1e6)}M`;
	if (value >= 1e7) return `${(value / 1e6).toFixed(1)}M`;
	if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
	if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
	if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
	return String(Math.round(value));
}

function toNonNegInt(value: unknown): number {
	const num = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(num) || num <= 0) return 0;
	return Math.round(num);
}

function toShare(value: unknown): number {
	const num = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(num) || num <= 0) return 0;
	return Math.min(100, Math.round(num * 10) / 10);
}

function isIsoDay(value: unknown): value is string {
	return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function cleanShortString(value: unknown, maxLen = 80): string {
	if (typeof value !== "string") return "";
	return value.trim().slice(0, maxLen);
}

/**
 * Strictly validates and strips any unexpected fields (costs, local paths, etc.)
 * before storing or serving AI usage telemetry.
 */
export function sanitizeAiUsagePayload(input: unknown): AiUsageData | null {
	if (!input || typeof input !== "object") return null;
	const raw = input as Record<string, unknown>;

	const sinceDay = isIsoDay(raw.sinceDay) ? raw.sinceDay : null;
	const untilDay = isIsoDay(raw.untilDay) ? raw.untilDay : null;
	if (!sinceDay || !untilDay) return null;

	const rawDays = Array.isArray(raw.days) ? raw.days : [];
	if (rawDays.length === 0 || rawDays.length > 95) return null;

	const days: AiUsageDayPoint[] = [];
	for (const entry of rawDays) {
		if (!entry || typeof entry !== "object") continue;
		const item = entry as Record<string, unknown>;
		if (!isIsoDay(item.day)) continue;

		const byProvider: Record<string, number> = {};
		if (item.byProvider && typeof item.byProvider === "object") {
			for (const [k, v] of Object.entries(item.byProvider as Record<string, unknown>)) {
				const key = cleanShortString(k, 32).toLowerCase();
				const tokens = toNonNegInt(v);
				if (key && tokens > 0) byProvider[key] = tokens;
			}
		}

		days.push({
			day: item.day,
			total: toNonNegInt(item.total),
			byProvider,
		});
	}

	if (days.length === 0) return null;
	days.sort((a, b) => a.day.localeCompare(b.day));

	const rawProviders = Array.isArray(raw.providers) ? raw.providers : [];
	const providers: AiUsageProviderItem[] = rawProviders
		.slice(0, 10)
		.map((entry) => {
			const item = (entry ?? {}) as Record<string, unknown>;
			const id = cleanShortString(item.id, 32).toLowerCase();
			if (!id) return null;
			return {
				id,
				label: cleanShortString(item.label, 40) || formatProviderLabel(id),
				tokens: toNonNegInt(item.tokens),
				share: toShare(item.share),
				sessions: toNonNegInt(item.sessions),
			};
		})
		.filter((item): item is AiUsageProviderItem => item !== null && item.tokens > 0);

	const rawModels = Array.isArray(raw.models) ? raw.models : [];
	const models: AiUsageModelItem[] = rawModels
		.slice(0, 8)
		.map((entry) => {
			const item = (entry ?? {}) as Record<string, unknown>;
			const id = cleanShortString(item.id, 80);
			if (!id) return null;
			return {
				id,
				provider: cleanShortString(item.provider, 32).toLowerCase() || "other",
				tokens: toNonNegInt(item.tokens),
				share: toShare(item.share),
			};
		})
		.filter((item): item is AiUsageModelItem => item !== null && item.tokens > 0);

	const rawBreakdown = (raw.breakdown ?? {}) as Record<string, unknown>;
	const rawPeak = raw.peakDay && typeof raw.peakDay === "object"
		? (raw.peakDay as Record<string, unknown>)
		: null;

	const peakDay =
		rawPeak && isIsoDay(rawPeak.day) && toNonNegInt(rawPeak.tokens) > 0
			? { day: rawPeak.day, tokens: toNonNegInt(rawPeak.tokens) }
			: null;

	const updatedAt =
		typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt))
			? new Date(raw.updatedAt).toISOString()
			: new Date().toISOString();

	return {
		version: 1,
		updatedAt,
		sinceDay,
		untilDay,
		windowDays: Math.min(90, Math.max(1, toNonNegInt(raw.windowDays) || days.length)),
		totalTokens: toNonNegInt(raw.totalTokens),
		totalSessions: toNonNegInt(raw.totalSessions),
		activeDays: toNonNegInt(raw.activeDays),
		peakDay,
		breakdown: {
			cachedInput: toNonNegInt(rawBreakdown.cachedInput),
			uncachedInput: toNonNegInt(rawBreakdown.uncachedInput),
			cacheWrite: toNonNegInt(rawBreakdown.cacheWrite),
			output: toNonNegInt(rawBreakdown.output),
			reasoning: toNonNegInt(rawBreakdown.reasoning),
		},
		providers,
		models,
		days,
	};
}

interface T3UsageBucket {
	day?: string;
	provider?: string;
	model?: string;
	sessions?: number;
	totals?: {
		uncachedInputTokens?: number;
		cachedInputTokens?: number;
		cacheCreationTokens?: number;
		outputTokens?: number;
		reasoningTokens?: number;
	};
}

/**
 * Aggregates T3 Code's usage-summary-cache-v1.json into a clean, privacy-safe
 * 30-day telemetry payload (no USD cost, no paths, no session contents).
 */
export function aggregateT3UsageSummary(rawCache: unknown, windowDays = 30): AiUsageData | null {
	if (!rawCache || typeof rawCache !== "object") return null;
	const entries = (rawCache as { entries?: Array<{ summary?: Record<string, unknown> }> }).entries;
	if (!Array.isArray(entries) || entries.length === 0) return null;

	const summary = entries[0]?.summary;
	if (!summary || !Array.isArray(summary.buckets)) return null;

	const untilDay = isIsoDay(summary.untilDay)
		? summary.untilDay
		: new Date().toISOString().slice(0, 10);

	const endMs = Date.parse(`${untilDay}T00:00:00Z`);
	const dayList: string[] = [];
	for (let i = windowDays - 1; i >= 0; i -= 1) {
		dayList.push(new Date(endMs - i * 86_400_000).toISOString().slice(0, 10));
	}
	const sinceDay = dayList[0];

	const dayMap = new Map<string, AiUsageDayPoint>();
	for (const day of dayList) {
		dayMap.set(day, { day, total: 0, byProvider: {} });
	}

	const providerTotals = new Map<string, { tokens: number; sessions: number }>();
	const modelTotals = new Map<string, { provider: string; tokens: number }>();

	let totalTokens = 0;
	let totalSessions = 0;
	const breakdown = {
		cachedInput: 0,
		uncachedInput: 0,
		cacheWrite: 0,
		output: 0,
		reasoning: 0,
	};

	for (const bucket of summary.buckets as T3UsageBucket[]) {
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

		const provider = cleanShortString(bucket.provider, 32).toLowerCase() || "other";
		const model = cleanShortString(bucket.model, 80) || "unknown";

		totalTokens += tokens;
		totalSessions += sessions;
		breakdown.uncachedInput += uncached;
		breakdown.cachedInput += cached;
		breakdown.cacheWrite += cacheWrite;
		breakdown.output += output;
		breakdown.reasoning += reasoning;

		const dayPoint = dayMap.get(bucket.day)!;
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

	const days = dayList.map((day) => dayMap.get(day)!);
	const activeDays = days.filter((d) => d.total > 0).length;

	let peakDay: { day: string; tokens: number } | null = null;
	for (const d of days) {
		if (d.total > 0 && (!peakDay || d.total > peakDay.tokens)) {
			peakDay = { day: d.day, tokens: d.total };
		}
	}

	const providers: AiUsageProviderItem[] = [...providerTotals.entries()]
		.sort((a, b) => b[1].tokens - a[1].tokens)
		.map(([id, stats]) => ({
			id,
			label: formatProviderLabel(id),
			tokens: stats.tokens,
			share: totalTokens > 0 ? Math.round((stats.tokens / totalTokens) * 1000) / 10 : 0,
			sessions: stats.sessions,
		}));

	const models: AiUsageModelItem[] = [...modelTotals.entries()]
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

function getKvBinding(runtimeEnv?: Record<string, unknown>): CyberhomeKV | null {
	const candidate = runtimeEnv?.CYBERHOME_KV as CyberhomeKV | undefined;
	if (candidate && typeof candidate.get === "function" && typeof candidate.put === "function") {
		return candidate;
	}
	return null;
}

export function resolveAiUsageSyncToken(runtimeEnv?: Record<string, unknown>): string {
	const fromRuntime =
		typeof runtimeEnv?.AI_USAGE_SYNC_TOKEN === "string"
			? runtimeEnv.AI_USAGE_SYNC_TOKEN.trim()
			: "";
	if (fromRuntime) return fromRuntime;
	return typeof import.meta.env.AI_USAGE_SYNC_TOKEN === "string"
		? import.meta.env.AI_USAGE_SYNC_TOKEN.trim()
		: "";
}

export async function fetchAiUsage(
	runtimeEnv?: Record<string, unknown>,
): Promise<AiUsageData | null> {
	const now = Date.now();
	if (cachedAiUsage && cachedAiUsage.expiresAt > now) {
		return cachedAiUsage.data;
	}

	const kv = getKvBinding(runtimeEnv);
	if (!kv) return null;

	try {
		const stored = await kv.get<unknown>(AI_USAGE_KV_KEY, "json");
		const sanitized = sanitizeAiUsagePayload(stored);
		if (sanitized) {
			cachedAiUsage = { data: sanitized, expiresAt: now + CACHE_TTL_MS };
			return sanitized;
		}
	} catch {
		// Return null gracefully when KV is unavailable.
	}

	return null;
}

export async function saveAiUsage(
	runtimeEnv: Record<string, unknown> | undefined,
	payload: AiUsageData,
): Promise<boolean> {
	const kv = getKvBinding(runtimeEnv);
	if (!kv) return false;
	await kv.put(AI_USAGE_KV_KEY, JSON.stringify(payload));
	cachedAiUsage = { data: payload, expiresAt: Date.now() + CACHE_TTL_MS };
	return true;
}
