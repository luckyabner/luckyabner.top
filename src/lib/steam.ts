import { STEAM_ID, STEAM_PROFILE_URL } from "../consts";

export interface SteamGameItem {
	appid: number;
	name: string;
	hoursTotal: number;
	hours2Weeks?: number;
	lastPlayed?: string; // YYYY-MM-DD
	coverUrl: string;
	storeUrl: string;
}

export interface SteamData {
	configured: boolean;
	steamId: string;
	personaName: string;
	profileUrl: string;
	currentlyPlaying?: {
		appid?: number;
		name: string;
	};
	gameCount: number;
	totalHours: number;
	defaultTab: "recent" | "top";
	recent: SteamGameItem[];
	topPlayed: SteamGameItem[];
	fetchedAt: string;
}

// Exclude common desktop utilities that appear in Steam libraries.
const EXCLUDED_APP_IDS = new Set([
	431960, // Wallpaper Engine
	993090, // Lossless Scaling
	388080, // Borderless Gaming
	250820, // SteamVR
	1167630, // Soundpad / utilities
]);

const FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const APP_META_TTL_MS = 24 * 60 * 60 * 1000;

let cachedSteam: { steamId: string; data: SteamData; expiresAt: number } | null = null;
const appMetaCache = new Map<
	number,
	{ name?: string; headerImage?: string; expiresAt: number }
>();

export function resolveSteamApiKey(runtimeEnv?: Record<string, unknown>): string {
	const fromRuntime =
		typeof runtimeEnv?.STEAM_API_KEY === "string"
			? runtimeEnv.STEAM_API_KEY.trim()
			: "";
	if (fromRuntime) return fromRuntime;
	return typeof import.meta.env.STEAM_API_KEY === "string"
		? import.meta.env.STEAM_API_KEY.trim()
		: "";
}

function fallbackCoverUrl(appid: number): string {
	return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
}

async function fetchAppMeta(
	appid: number,
): Promise<{ name?: string; headerImage?: string }> {
	const now = Date.now();
	const cached = appMetaCache.get(appid);
	if (cached && cached.expiresAt > now) {
		return { name: cached.name, headerImage: cached.headerImage };
	}

	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 5000);
		const res = await fetch(
			`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic&l=schinese`,
			{ signal: controller.signal },
		);
		clearTimeout(timer);

		if (!res.ok) return {};
		const json = (await res.json()) as Record<
			string,
			{ success?: boolean; data?: { name?: string; header_image?: string } }
		>;
		const entry = json?.[String(appid)];
		const meta =
			entry?.success && entry.data
				? {
						name: entry.data.name?.trim(),
						headerImage: entry.data.header_image?.trim(),
					}
				: {};

		appMetaCache.set(appid, { ...meta, expiresAt: now + APP_META_TTL_MS });
		return meta;
	} catch {
		return {};
	}
}

interface RawSteamGame {
	appid: number;
	name?: string;
	playtime_forever?: number;
	playtime_2weeks?: number;
	rtime_last_played?: number;
}

function toHours(minutes?: number): number {
	if (!minutes || minutes <= 0) return 0;
	return Math.round((minutes / 60) * 10) / 10;
}

function formatEpochDay(epochSec?: number): string | undefined {
	if (!epochSec || epochSec <= 0) return undefined;
	const d = new Date(epochSec * 1000);
	if (Number.isNaN(d.valueOf())) return undefined;
	return d.toISOString().slice(0, 10);
}

async function enrichGames(rawGames: RawSteamGame[]): Promise<SteamGameItem[]> {
	const enriched = await Promise.all(
		rawGames.map(async (game) => {
			const meta = await fetchAppMeta(game.appid);
			const hours2w = toHours(game.playtime_2weeks);
			return {
				appid: game.appid,
				name: meta.name || game.name || `App ${game.appid}`,
				hoursTotal: toHours(game.playtime_forever),
				hours2Weeks: hours2w > 0 ? hours2w : undefined,
				lastPlayed: formatEpochDay(game.rtime_last_played),
				coverUrl: meta.headerImage || fallbackCoverUrl(game.appid),
				storeUrl: `https://store.steampowered.com/app/${game.appid}/`,
			};
		}),
	);
	return enriched;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		const res = await fetch(url, { signal: controller.signal });
		clearTimeout(timer);
		if (!res.ok) return null;
		return (await res.json()) as T;
	} catch {
		return null;
	}
}

export async function fetchSteamData(
	apiKey: string,
	steamId = STEAM_ID,
	options?: { bypassCache?: boolean },
): Promise<SteamData | null> {
	if (!apiKey) return null;

	const now = Date.now();
	if (
		!options?.bypassCache &&
		cachedSteam &&
		cachedSteam.steamId === steamId &&
		cachedSteam.expiresAt > now
	) {
		return cachedSteam.data;
	}

	const encKey = encodeURIComponent(apiKey);
	const encId = encodeURIComponent(steamId);

	const [summaryJson, recentJson, ownedJson] = await Promise.all([
		fetchJsonWithTimeout<{
			response?: {
				players?: Array<{
					personaname?: string;
					profileurl?: string;
					gameextrainfo?: string;
					gameid?: string;
				}>;
			};
		}>(
			`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encKey}&steamids=${encId}`,
		),
		fetchJsonWithTimeout<{
			response?: { total_count?: number; games?: RawSteamGame[] };
		}>(
			`https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v0001/?key=${encKey}&steamid=${encId}&count=8`,
		),
		fetchJsonWithTimeout<{
			response?: { game_count?: number; games?: RawSteamGame[] };
		}>(
			`https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${encKey}&steamid=${encId}&include_appinfo=1&include_played_free_games=1`,
		),
	]);

	const player = summaryJson?.response?.players?.[0];
	const ownedRaw = (ownedJson?.response?.games ?? []).filter(
		(g) => g && typeof g.appid === "number",
	);
	const recent2wRaw = (recentJson?.response?.games ?? []).filter(
		(g) => g && typeof g.appid === "number" && !EXCLUDED_APP_IDS.has(g.appid),
	);

	if (!player && ownedRaw.length === 0 && recent2wRaw.length === 0) {
		return cachedSteam?.steamId === steamId ? cachedSteam.data : null;
	}

	const playableOwned = ownedRaw.filter((g) => !EXCLUDED_APP_IDS.has(g.appid));
	const totalMinutes = playableOwned.reduce(
		(sum, g) => sum + (g.playtime_forever ?? 0),
		0,
	);

	// Merge 2-week recent games first, then fill up to 4 with most-recently-played owned games
	const ownedByAppId = new Map(playableOwned.map((g) => [g.appid, g]));
	const recentPicked: RawSteamGame[] = [];
	const seenRecent = new Set<number>();

	for (const g of recent2wRaw) {
		if (seenRecent.has(g.appid)) continue;
		seenRecent.add(g.appid);
		const ownedMatch = ownedByAppId.get(g.appid);
		recentPicked.push({
			...ownedMatch,
			...g,
			rtime_last_played: ownedMatch?.rtime_last_played,
		});
		if (recentPicked.length >= 4) break;
	}

	if (recentPicked.length < 4) {
		const sortedByLastPlayed = [...playableOwned]
			.filter((g) => (g.rtime_last_played ?? 0) > 0 && !seenRecent.has(g.appid))
			.sort((a, b) => (b.rtime_last_played ?? 0) - (a.rtime_last_played ?? 0));
		for (const g of sortedByLastPlayed) {
			seenRecent.add(g.appid);
			recentPicked.push(g);
			if (recentPicked.length >= 4) break;
		}
	}

	const topPicked = [...playableOwned]
		.filter((g) => (g.playtime_forever ?? 0) > 0)
		.sort((a, b) => (b.playtime_forever ?? 0) - (a.playtime_forever ?? 0))
		.slice(0, 4);

	// Deduplicate appdetails enrichment across both shelves
	const uniqueToEnrich = new Map<number, RawSteamGame>();
	for (const g of [...recentPicked, ...topPicked]) {
		if (!uniqueToEnrich.has(g.appid)) uniqueToEnrich.set(g.appid, g);
	}
	const enrichedList = await enrichGames([...uniqueToEnrich.values()]);
	const enrichedMap = new Map(enrichedList.map((g) => [g.appid, g]));

	const recent = recentPicked
		.map((g) => enrichedMap.get(g.appid))
		.filter((g): g is SteamGameItem => Boolean(g));

	const topPlayed = topPicked
		.map((g) => enrichedMap.get(g.appid))
		.filter((g): g is SteamGameItem => Boolean(g));

	const currentlyPlaying = player?.gameextrainfo
		? {
				appid: player.gameid ? Number(player.gameid) || undefined : undefined,
				name: player.gameextrainfo,
			}
		: undefined;

	const data: SteamData = {
		configured: true,
		steamId,
		personaName: player?.personaname || "Abner",
		profileUrl: player?.profileurl || STEAM_PROFILE_URL,
		currentlyPlaying,
		gameCount: ownedJson?.response?.game_count ?? playableOwned.length,
		totalHours: Math.round(totalMinutes / 60),
		defaultTab: recent2wRaw.length > 0 || Boolean(currentlyPlaying) ? "recent" : "top",
		recent,
		topPlayed,
		fetchedAt: new Date().toISOString(),
	};

	cachedSteam = { steamId, data, expiresAt: now + FEED_CACHE_TTL_MS };
	return data;
}
