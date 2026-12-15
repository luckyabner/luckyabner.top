import { DOUBAN_USER_ID } from "../consts";

export interface DoubanEntry {
	id: string;
	action: string;
	title: string;
	category: "movie" | "book" | "music" | "game" | "status";
	rating?: number;
	ratingLabel?: string;
	comment?: string;
	posterUrl?: string;
	link: string;
	date: string;
}

export interface DoubanFeedData {
	userId: string;
	source: "douban-rss" | "rsshub";
	items: DoubanEntry[];
	fetchedAt: string;
}

const RATING_MAP: Record<string, number> = {
	力荐: 5,
	推荐: 4,
	还行: 3,
	较差: 2,
	很差: 1,
};

const ACTION_CATEGORY: Record<string, DoubanEntry["category"]> = {
	看过: "movie",
	在看: "movie",
	想看: "movie",
	读过: "book",
	在读: "book",
	想读: "book",
	听过: "music",
	在听: "music",
	想听: "music",
	玩过: "game",
	在玩: "game",
	想玩: "game",
};

function decodeXmlEntities(value: string): string {
	return value
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.trim();
}

function stripTags(value: string): string {
	return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function extractTag(block: string, tag: string): string {
	const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
	return match ? decodeXmlEntities(match[1]) : "";
}

function formatDateYmd(pubDate: string): string {
	const parsed = new Date(pubDate);
	if (!Number.isFinite(parsed.valueOf())) return "";
	return parsed.toISOString().slice(0, 10);
}

export function parseDoubanRssXml(
	xml: string,
	userId: string,
	source: "douban-rss" | "rsshub",
): DoubanFeedData {
	const items: DoubanEntry[] = [];
	const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

	for (const match of xml.matchAll(itemRegex)) {
		const block = match[1];
		const rawTitle = stripTags(extractTag(block, "title"));
		const link = extractTag(block, "link");
		const guid = extractTag(block, "guid") || link || rawTitle;
		const pubDate = extractTag(block, "pubDate");
		const description = extractTag(block, "description");

		if (!rawTitle) continue;

		// Split action prefix like "看过空枪" -> action="看过", title="空枪"
		let action = "动态";
		let title = rawTitle;
		let category: DoubanEntry["category"] = "status";

		for (const [prefix, cat] of Object.entries(ACTION_CATEGORY)) {
			if (rawTitle.startsWith(prefix) && rawTitle.length > prefix.length) {
				action = prefix;
				title = rawTitle.slice(prefix.length).trim();
				category = cat;
				break;
			}
		}

		// Extract poster image URL
		const imgMatch = description.match(/<img[^>]+src="([^"]+)"/i);
		const rawPoster = imgMatch ? imgMatch[1] : undefined;
		const posterUrl =
			rawPoster && /^https:\/\/img\d+\.doubanio\.com\/view\//.test(rawPoster)
				? `/api/douban-image?url=${encodeURIComponent(rawPoster)}`
				: undefined;

		// Extract rating ("推荐: 力荐")
		const ratingLabel = description.match(/推荐:\s*([^\s<]+)/)?.[1]?.trim();
		const rating = ratingLabel ? RATING_MAP[ratingLabel] : undefined;

		// Extract short review ("备注: ...")
		const commentMatch = description.match(/备注:\s*([\s\S]*?)(?:<\/p>|$)/i);
		let comment = commentMatch ? stripTags(commentMatch[1]) : undefined;

		// For plain status items without "备注:", grab clean text from description
		if (!comment && category === "status") {
			const cleanDesc = stripTags(description);
			if (cleanDesc && cleanDesc !== rawTitle) {
				comment = cleanDesc.slice(0, 140);
			}
		}

		items.push({
			id: guid,
			action,
			title,
			category,
			rating,
			ratingLabel,
			comment: comment || undefined,
			posterUrl,
			link: link || `https://www.douban.com/people/${userId}/`,
			date: formatDateYmd(pubDate),
		});
	}

	return {
		userId,
		source,
		items,
		fetchedAt: new Date().toISOString(),
	};
}

async function fetchXmlText(url: string, timeoutMs = 12000): Promise<string | null> {
	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		const response = await fetch(url, {
			headers: {
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
				Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
				"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
			},
			signal: controller.signal,
		});
		clearTimeout(timer);

		if (!response.ok) return null;
		const text = await response.text();
		if (!text.includes("<rss") && !text.includes("<feed")) return null;
		return text;
	} catch {
		return null;
	}
}

const CACHE_TTL_MS = 10 * 60 * 1000;
let cachedDouban: { userId: string; data: DoubanFeedData; expiresAt: number } | null = null;

export async function fetchDoubanFeed(
	userId = DOUBAN_USER_ID,
	options?: { bypassCache?: boolean },
): Promise<DoubanFeedData | null> {
	if (
		!options?.bypassCache &&
		cachedDouban &&
		cachedDouban.userId === userId &&
		Date.now() < cachedDouban.expiresAt
	) {
		return cachedDouban.data;
	}

	// Official Douban interests RSS works reliably without anti-bot challenges;
	// fallback tries the RSSHub status endpoint if official feed is unavailable.
	const officialUrl = `https://www.douban.com/feed/people/${encodeURIComponent(userId)}/interests`;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const officialXml = await fetchXmlText(officialUrl, 12000);
		if (officialXml) {
			const parsed = parseDoubanRssXml(officialXml, userId, "douban-rss");
			if (parsed.items.length > 0) {
				cachedDouban = {
					userId,
					data: parsed,
					expiresAt: Date.now() + CACHE_TTL_MS,
				};
				return parsed;
			}
		}
	}

	const rsshubUrl = `https://rsshub.app/douban/people/${encodeURIComponent(userId)}/status`;
	const rsshubXml = await fetchXmlText(rsshubUrl, 6000);
	if (rsshubXml) {
		const parsed = parseDoubanRssXml(rsshubXml, userId, "rsshub");
		if (parsed.items.length > 0) {
			cachedDouban = {
				userId,
				data: parsed,
				expiresAt: Date.now() + CACHE_TTL_MS,
			};
			return parsed;
		}
	}

	return cachedDouban?.userId === userId ? cachedDouban.data : null;
}
