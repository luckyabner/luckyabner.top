export interface ContributionDay {
	date: string;
	count: number;
	level: 0 | 1 | 2 | 3 | 4;
}

export interface MonthMarker {
	label: string;
	weekIndex: number;
}

export interface GitHubCalendarData {
	username: string;
	totalContributions: number;
	activeDays: number;
	currentStreak: number;
	longestStreak: number;
	last30Days: number;
	bestDay: { date: string; count: number } | null;
	weeks: (ContributionDay | null)[][];
	months: MonthMarker[];
	fetchedAt: string;
}

const MONTH_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

function parseCountFromTooltip(text: string): number {
	const trimmed = text.trim();
	if (/^No contributions/i.test(trimmed)) return 0;
	const match = trimmed.match(/^([\d,]+)\s+contribution/i);
	if (!match) return 0;
	return Number.parseInt(match[1].replace(/,/g, ""), 10) || 0;
}

export function parseGitHubContributionsHtml(
	html: string,
	username: string,
): GitHubCalendarData {
	const tooltipMap = new Map<string, number>();
	const tooltipRegex =
		/<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([^<]+)<\/tool-tip>/g;

	for (const match of html.matchAll(tooltipRegex)) {
		tooltipMap.set(match[1], parseCountFromTooltip(match[2]));
	}

	const days: ContributionDay[] = [];
	const tdRegex = /<td\b([^>]*\bdata-date="[^"]+"[^>]*)>/g;

	for (const match of html.matchAll(tdRegex)) {
		const attrs = match[1];
		const date = attrs.match(/\bdata-date="(\d{4}-\d{2}-\d{2})"/)?.[1];
		const levelRaw = attrs.match(/\bdata-level="([0-4])"/)?.[1];
		const id = attrs.match(/\bid="([^"]+)"/)?.[1];

		if (!date || levelRaw === undefined) continue;

		const level = Number.parseInt(levelRaw, 10) as 0 | 1 | 2 | 3 | 4;
		const count = id && tooltipMap.has(id) ? tooltipMap.get(id)! : level;
		days.push({ date, count, level });
	}

	days.sort((a, b) => a.date.localeCompare(b.date));

	const headingMatch = html.match(
		/([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/i,
	);
	const sumDays = days.reduce((sum, d) => sum + d.count, 0);
	const totalContributions = headingMatch
		? Number.parseInt(headingMatch[1].replace(/,/g, ""), 10) || sumDays
		: sumDays;

	let activeDays = 0;
	let longestStreak = 0;
	let runningStreak = 0;
	let bestDay: { date: string; count: number } | null = null;

	for (const day of days) {
		if (day.count > 0) {
			activeDays += 1;
			runningStreak += 1;
			if (runningStreak > longestStreak) longestStreak = runningStreak;
			if (!bestDay || day.count > bestDay.count) {
				bestDay = { date: day.date, count: day.count };
			}
		} else {
			runningStreak = 0;
		}
	}

	const last30Days = days
		.slice(-30)
		.reduce((sum, day) => sum + day.count, 0);

	// Current streak: count backwards from latest day (allowing today to still be 0)
	let currentStreak = 0;
	let cursor = days.length - 1;
	if (cursor >= 0 && days[cursor].count === 0) {
		cursor -= 1;
	}
	while (cursor >= 0 && days[cursor].count > 0) {
		currentStreak += 1;
		cursor -= 1;
	}

	// Group into Sunday-start columns (weeks)
	const weeks: (ContributionDay | null)[][] = [];
	if (days.length > 0) {
		const firstDow = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
		let currentWeek: (ContributionDay | null)[] = Array.from(
			{ length: firstDow },
			() => null,
		);

		for (const day of days) {
			currentWeek.push(day);
			if (currentWeek.length === 7) {
				weeks.push(currentWeek);
				currentWeek = [];
			}
		}

		if (currentWeek.length > 0) {
			while (currentWeek.length < 7) currentWeek.push(null);
			weeks.push(currentWeek);
		}
	}

	// Compute month markers cleanly without overlapping labels
	const months: MonthMarker[] = [];
	let lastMonth = -1;
	let lastWeekIndex = -4;

	weeks.forEach((week, weekIndex) => {
		const firstRealDay = week.find((d): d is ContributionDay => d !== null);
		if (!firstRealDay) return;
		const month = Number.parseInt(firstRealDay.date.slice(5, 7), 10) - 1;
		if (month !== lastMonth) {
			if (weekIndex - lastWeekIndex >= 3) {
				months.push({ label: MONTH_SHORT[month], weekIndex });
				lastWeekIndex = weekIndex;
			}
			lastMonth = month;
		}
	});

	return {
		username,
		totalContributions,
		activeDays,
		currentStreak,
		longestStreak,
		last30Days,
		bestDay,
		weeks,
		months,
		fetchedAt: new Date().toISOString(),
	};
}

// Server-side in-memory TTL cache to avoid refetching on every dev/SSR navigation.
const CACHE_TTL_MS = 10 * 60 * 1000;
let cachedCalendar: { username: string; data: GitHubCalendarData; expiresAt: number } | null = null;

export async function fetchGitHubCalendar(
	username: string,
	options?: { bypassCache?: boolean },
): Promise<GitHubCalendarData | null> {
	if (
		!options?.bypassCache &&
		cachedCalendar &&
		cachedCalendar.username === username &&
		Date.now() < cachedCalendar.expiresAt
	) {
		return cachedCalendar.data;
	}

	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 8000);
		const response = await fetch(
			`https://github.com/users/${encodeURIComponent(username)}/contributions`,
			{
				headers: {
					"User-Agent": "luckyabner.com-cyberhome/1.0",
					Accept: "text/html",
				},
				signal: controller.signal,
			},
		);
		clearTimeout(timer);

		if (!response.ok) return null;
		const html = await response.text();
		const parsed = parseGitHubContributionsHtml(html, username);
		if (parsed.weeks.length > 0) {
			cachedCalendar = {
				username,
				data: parsed,
				expiresAt: Date.now() + CACHE_TTL_MS,
			};
			return parsed;
		}
		return null;
	} catch {
		return cachedCalendar?.username === username ? cachedCalendar.data : null;
	}
}
