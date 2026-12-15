import { DOUBAN_USER_ID } from "../consts.ts";
import { fetchText, publicFeed, webUrl } from "./upstream.ts";

export function isPoster(value: string) {
	return /^https:\/\/img\d+\.doubanio\.com\/view\/[a-zA-Z0-9/_.-]+\.(?:jpe?g|webp|png)$/.test(value)
		&& !value.split("/").some(segment => segment === "." || segment === "..");
}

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

const ratings = ["很差", "较差", "还行", "推荐", "力荐"];
const categories: Record<string, DoubanEntry["category"]> = {
	看过: "movie", 在看: "movie", 想看: "movie",
	读过: "book", 在读: "book", 想读: "book",
	听过: "music", 在听: "music", 想听: "music",
	玩过: "game", 在玩: "game", 想玩: "game",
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

export function parseDoubanRssXml(xml: string, userId: string, source: DoubanFeedData["source"]): DoubanFeedData {
	const items: DoubanEntry[] = [];
	for (const [, block] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
		const raw = stripTags(extractTag(block, "title"));
		if (!raw) continue;
		const link = webUrl(extractTag(block, "link"));
		const description = extractTag(block, "description");
		const prefix = raw.slice(0, 2);
		const action = raw.length > 2 && Object.hasOwn(categories, prefix) ? prefix : "动态";
		const category = categories[action] ?? "status";
		const poster = description.match(/<img\b[^>]*?\ssrc=["']([^"']+)["']/i)?.[1];
		const ratingLabel = description.match(/推荐[：:]\s*([^\s<]+)/)?.[1];
		const note = stripTags(description.match(/备注[：:]\s*([\s\S]*?)(?:<\/p>|$)/i)?.[1] ?? "");
		const status = category === "status" ? stripTags(description) : "";
		items.push({
			id: extractTag(block, "guid") || link || raw,
			action, category, title: category === "status" ? raw : raw.slice(2).trim(),
			ratingLabel, rating: ratings.indexOf(ratingLabel ?? "") + 1 || undefined,
			comment: note || (status !== raw && status.slice(0, 140)) || undefined,
			posterUrl: poster && isPoster(poster) ? `/api/douban-image?url=${encodeURIComponent(poster)}` : undefined,
			link: link || `https://www.douban.com/people/${userId}/`,
			date: formatDateYmd(extractTag(block, "pubDate")),
		});
	}
	return { userId, source, items, fetchedAt: new Date().toISOString() };
}

const feed = publicFeed<DoubanFeedData>(10);

export function fetchDoubanFeed(userId = DOUBAN_USER_ID, options?: { bypassCache?: boolean }) {
	return feed(userId, async () => {
		const id = encodeURIComponent(userId);
		const official = `https://www.douban.com/feed/people/${id}/interests`;
		const fallback = `https://rsshub.app/douban/people/${id}/status`;
		for (const url of [official, official, fallback]) {
			const xml = await fetchText(url, url === official ? 4000 : 3000, {
				"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
				Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
				"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
			});
			if (!xml || !/<(?:rss|feed)\b/i.test(xml)) continue;
			const data = parseDoubanRssXml(xml, userId, url === official ? "douban-rss" : "rsshub");
			if (data.items.length) return data;
		}
		return null;
	}, options?.bypassCache);
}
