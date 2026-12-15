import { secret } from "./upstream.ts";
import {
	AI_USAGE_KV_KEY, DAY_MS, MAX_WINDOW_DAYS, count, dayStats, formatProviderLabel,
	isDay, providerId, share, shortName, timestamp,
} from "./ai-usage-summary.mjs";

export { AI_USAGE_KV_KEY, aggregateT3UsageSummary, formatProviderLabel } from "./ai-usage-summary.mjs";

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

function rows(value: unknown, limit: number): Record<string, unknown>[] {
	return Array.isArray(value) ? value.slice(0, limit).filter((v) => v && typeof v === "object") : [];
}

/** Whitelist fields on both POST and KV reads. Derive graph and headline totals from the same days. */
export function sanitizeAiUsagePayload(input: unknown): AiUsageData | null {
	if (!input || typeof input !== "object") return null;
	const raw = input as Record<string, unknown>;
	const { sinceDay, untilDay } = raw;
	if (!isDay(sinceDay) || !isDay(untilDay) || sinceDay > untilDay) return null;
	const windowDays = (Date.parse(untilDay) - Date.parse(sinceDay)) / DAY_MS + 1;
	if (windowDays > MAX_WINDOW_DAYS || !Array.isArray(raw.days)
		|| !raw.days.length || raw.days.length > windowDays) return null;

	const days: AiUsageDayPoint[] = [];
	const seen = new Set<string>();
	for (const item of raw.days) {
		const day = item?.day;
		if (!isDay(day) || day < sinceDay || day > untilDay || seen.has(day)) return null;
		seen.add(day);
		const total = typeof item.total === "string" && item.total.trim() ? Number(item.total) : item.total;
		if (!Number.isSafeInteger(total) || total < 0) return null;
		const byProvider: Record<string, number> = {};
		if (item.byProvider && typeof item.byProvider === "object" && !Array.isArray(item.byProvider)) {
			for (const [key, value] of Object.entries(item.byProvider)) {
				const id = providerId(key);
				const tokens = count(value);
				if (id && tokens) byProvider[id] = (byProvider[id] ?? 0) + tokens;
			}
		}
		if (Object.values(byProvider).reduce((sum, n) => sum + n, 0) > total) return null;
		days.push({ day, total, byProvider });
	}
	days.sort((a, b) => a.day.localeCompare(b.day));
	const stats = dayStats(days);
	if (!Number.isSafeInteger(stats.totalTokens)) return null;

	const providers: AiUsageProviderItem[] = [];
	for (const item of rows(raw.providers, 10)) {
		const id = providerId(item.id);
		const tokens = count(item.tokens);
		if (id && tokens) providers.push({
			id, label: shortName(item.label, 40) || formatProviderLabel(id),
			tokens, share: share(tokens, stats.totalTokens), sessions: count(item.sessions),
		});
	}
	const models: AiUsageModelItem[] = [];
	for (const item of rows(raw.models, 8)) {
		const id = shortName(item.id);
		const tokens = count(item.tokens);
		if (id && tokens) models.push({
			id, provider: providerId(item.provider) || "other", tokens, share: share(tokens, stats.totalTokens),
		});
	}
	const b = (raw.breakdown ?? {}) as Record<string, unknown>;
	return {
		version: 1, updatedAt: timestamp(raw.updatedAt), sinceDay, untilDay, windowDays,
		...stats, totalSessions: count(raw.totalSessions), providers, models, days,
		breakdown: {
			cachedInput: count(b.cachedInput), uncachedInput: count(b.uncachedInput),
			cacheWrite: count(b.cacheWrite), output: count(b.output), reasoning: count(b.reasoning),
		},
	};
}

const cache = new WeakMap<CyberhomeKV, { data: AiUsageData; expiresAt: number }>();
const CACHE_TTL_MS = 120_000;

function getKvBinding(env?: Partial<Env>) {
	const kv = env?.CYBERHOME_KV;
	return typeof kv?.get === "function" && typeof kv.put === "function" ? kv : null;
}

export function resolveAiUsageSyncToken(env?: Partial<Env>): string {
	return secret(env, "AI_USAGE_SYNC_TOKEN");
}

export async function fetchAiUsage(env?: Partial<Env>): Promise<AiUsageData | null> {
	const kv = getKvBinding(env);
	if (!kv) return null;
	const previous = cache.get(kv);
	if (previous && previous.expiresAt > Date.now()) return previous.data;
	try {
		const stored = await kv.get(AI_USAGE_KV_KEY, "json");
		// An overlapping POST may have completed while this older read was pending.
		const current = cache.get(kv);
		if (current && current !== previous) return current.data;
		const data = sanitizeAiUsagePayload(stored);
		if (data) cache.set(kv, { data, expiresAt: Date.now() + CACHE_TTL_MS });
		return data;
	} catch {
		return null;
	}
}

export async function saveAiUsage(env: Partial<Env> | undefined, payload: AiUsageData): Promise<boolean> {
	const kv = getKvBinding(env);
	if (!kv) return false;
	try {
		await kv.put(AI_USAGE_KV_KEY, JSON.stringify(payload));
		cache.set(kv, { data: payload, expiresAt: Date.now() + CACHE_TTL_MS });
		return true;
	} catch {
		return false;
	}
}
