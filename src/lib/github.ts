import { fetchText, publicFeed } from "./upstream.ts";

export interface ContributionDay {
	date: string;
	count: number;
	level: 0 | 1 | 2 | 3 | 4;
}
export interface MonthMarker { label: string; weekIndex: number }
export type GitHubCalendarData = ReturnType<typeof parseGitHubContributionsHtml>;

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const DAY = 86_400_000;

export function parseGitHubContributionsHtml(html: string, username: string) {
	const counts = new Map<string, number>();
	for (const [, id, text] of html.matchAll(/<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([^<]+)<\/tool-tip>/gi)) {
		const match = text.trim().match(/^([\d,]+|No)\s+contribution/i);
		if (match) counts.set(id, Number(match[1].replaceAll(",", "")) || 0);
	}

	// GitHub emits weekday rows, not chronological order. Index by UTC date
	// so duplicate cells, padding and missing weekdays cannot shift the grid.
	const days = new Map<number, ContributionDay>();
	for (const [attrs] of html.matchAll(/<td\b[^>]*\bdata-date="[^"]+"[^>]*>/gi)) {
		const date = attrs.match(/\bdata-date="(\d{4}-\d{2}-\d{2})"/)?.[1];
		const level = attrs.match(/\bdata-level="([0-4])"/)?.[1];
		if (!date || !level) continue;
		const time = Date.parse(date);
		if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) continue;
		const id = attrs.match(/\sid="([^"]+)"/)?.[1] ?? "";
		const exact = attrs.match(/\bdata-count="([\d,]+)"/)?.[1]
			?? attrs.match(/\baria-label="([\d,]+) contributions?/i)?.[1];
		const count = counts.get(id) ?? Number(exact?.replaceAll(",", "") ?? 0);
		days.set(time, { date, count, level: Number(level) as ContributionDay["level"] });
	}

	const weeks: (ContributionDay | null)[][] = [];
	const months: MonthMarker[] = [];
	let activeDays = 0, longestStreak = 0, currentStreak = 0, last30Days = 0, sum = 0;
	let bestDay: { date: string; count: number } | null = null;
	const times = [...days.keys()];
	const last = Math.max(...times);
	const first = Math.max(Math.min(...times), last - 370 * DAY);
	let month = -1;
	for (let t = first; t <= last; t += DAY) {
		const weekday = new Date(t).getUTCDay();
		if (!weeks.length || !weekday) weeks.push(Array(7).fill(null));
		const day = days.get(t);
		const weekIndex = weeks.length - 1;
		if (day) {
			const next = Number(day.date.slice(5, 7)) - 1;
			if (next !== month && weekIndex - (months.at(-1)?.weekIndex ?? -3) >= 3) {
				months.push({ label: MONTHS[next], weekIndex });
			}
			month = next;
			weeks[weekIndex][weekday] = day;
		}
		if (!day?.count) {
			if (t !== last) currentStreak = 0; // Today may still be empty.
			continue;
		}
		activeDays++;
		sum += day.count;
		if (last - t < 30 * DAY) last30Days += day.count;
		longestStreak = Math.max(longestStreak, ++currentStreak);
		if (!bestDay || day.count > bestDay.count) bestDay = { date: day.date, count: day.count };
	}
	const heading = html.match(/([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/i);
	return {
		username, totalContributions: Number(heading?.[1].replaceAll(",", "")) || sum,
		activeDays, currentStreak, longestStreak, last30Days, bestDay, weeks, months,
		fetchedAt: new Date().toISOString(),
	};
}

const calendar = publicFeed<GitHubCalendarData>(10);
export function fetchGitHubCalendar(username: string, options?: { bypassCache?: boolean }) {
	return calendar(username, async () => {
		const html = await fetchText(`https://github.com/users/${encodeURIComponent(username)}/contributions`, 8000,
			{ "User-Agent": "luckyabner.com-cyberhome/1.0", Accept: "text/html" });
		const data = html && parseGitHubContributionsHtml(html, username);
		return data && data.weeks.length ? data : null;
	}, options?.bypassCache);
}
