import { STEAM_ID, STEAM_PROFILE_URL } from "../consts.ts";
import { digest, fetchJson, publicFeed, secret, webUrl } from "./upstream.ts";

export type SteamGameItem = Awaited<ReturnType<typeof enrich>>;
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

interface RawSteamGame {
	appid: number;
	name?: string;
	playtime_forever?: number;
	playtime_2weeks?: number;
	rtime_last_played?: number;
}

interface Player {
	personaname?: string;
	profileurl?: string;
	gameextrainfo?: string;
	gameid?: string;
}
interface Library { games?: RawSteamGame[]; game_count?: number }
interface StoreEntry { success: boolean; data?: { name?: string; header_image?: string } }

export function resolveSteamApiKey(env?: Partial<Env>) {
	return secret(env, "STEAM_API_KEY");
}

const steam = publicFeed<SteamData>(10);
const covers = new Map<number, { name?: string; image?: string; expires: number }>();

async function enrich(game: RawSteamGame) {
	const { appid, rtime_last_played } = game;
	let meta = covers.get(appid);
	if (!meta || meta.expires <= Date.now()) {
		const json = await fetchJson<Record<string, StoreEntry>>(
			`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic&l=schinese`, 5000);
		const info = json?.[appid]?.success && json[appid].data;
		if (info) {
			meta = { name: info.name?.trim(), image: webUrl(info.header_image), expires: Date.now() + 86_400_000 };
			if (covers.size >= 128) covers.delete(covers.keys().next().value!);
			covers.set(appid, meta);
		}
	}
	const hours = (minutes = 0) => minutes > 0 ? Math.round(minutes / 6) / 10 : 0;
	const last = new Date((rtime_last_played ?? 0) * 1000);
	return {
		appid, name: meta?.name || game.name || `App ${appid}`,
		hoursTotal: hours(game.playtime_forever), hours2Weeks: hours(game.playtime_2weeks) || undefined,
		lastPlayed: last.valueOf() > 0 ? last.toISOString().slice(0, 10) : undefined,
		coverUrl: meta?.image || `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
		storeUrl: `https://store.steampowered.com/app/${appid}/`,
	};
}

function playable(library?: Library) {
	const games = new Map<number, RawSteamGame>();
	if (Array.isArray(library?.games)) {
		for (const g of library.games) {
			if (Number.isSafeInteger(g?.appid) && g.appid > 0 && !EXCLUDED_APP_IDS.has(g.appid) && !games.has(g.appid)) {
				games.set(g.appid, g);
			}
		}
	}
	return games;
}

export async function fetchSteamData(apiKey: string, steamId = STEAM_ID, options?: { bypassCache?: boolean }) {
	if (!apiKey) return null;
	return steam(await digest(`${steamId}:${apiKey}`), async previous => {
		const get = async <T>(path: string, params: string) => {
			const url = `https://api.steampowered.com/${path}/?key=${encodeURIComponent(apiKey)}&${params}`;
			return (await fetchJson<{ response?: T }>(url))?.response;
		};
		const id = encodeURIComponent(steamId);
		const [summary, recentData, library] = await Promise.all([
			get<{ players?: Player[] }>("ISteamUser/GetPlayerSummaries/v0002", `steamids=${id}`),
			get<Library>("IPlayerService/GetRecentlyPlayedGames/v0001", `steamid=${id}&count=8`),
			get<Library>("IPlayerService/GetOwnedGames/v0001", `steamid=${id}&include_appinfo=1&include_played_free_games=1`),
		]);
		// A failed subrequest is different from a successful, empty library.
		if (previous && (!summary || !library || !recentData)) return null;
		const player = summary?.players?.[0];
		const owned = playable(library);
		const fortnight = playable(recentData);
		if (!player && !owned.size && !fortnight.size) return null;

		// Recent entries can omit lifetime minutes and last play date. Merge
		// before selecting either shelf; shared games need just one store call.
		const games = [...owned.values()];
		const ranked = (key: "rtime_last_played" | "playtime_forever") => games
			.filter(g => (g[key] ?? 0) > 0).sort((a, b) => b[key]! - a[key]!).map(g => g.appid);
		const top = ranked("playtime_forever").slice(0, 4);
		const recent = [...new Set([...fortnight.keys(), ...ranked("rtime_last_played")])].slice(0, 4);
		const selected = [...new Set([...recent, ...top])];
		const items = await Promise.all(selected.map(appid => {
			const base = owned.get(appid), extra = fortnight.get(appid);
			return enrich({ ...base, ...extra, appid, rtime_last_played: base?.rtime_last_played || extra?.rtime_last_played });
		}));
		const enriched = new Map(items.map(game => [game.appid, game]));
		const byId = (id: number) => enriched.get(id)!;
		const currentlyPlaying = player?.gameextrainfo
			? { appid: Number(player.gameid) || undefined, name: player.gameextrainfo } : undefined;
		return {
			configured: true, steamId, personaName: player?.personaname || "Abner",
			profileUrl: webUrl(player?.profileurl) || STEAM_PROFILE_URL, currentlyPlaying,
			gameCount: library?.game_count ?? owned.size,
			totalHours: Math.round(games.reduce((sum, g) => sum + Math.max(0, g.playtime_forever || 0), 0) / 60),
			defaultTab: fortnight.size || currentlyPlaying ? "recent" : "top",
			recent: recent.map(byId), topPlayed: top.map(byId), fetchedAt: new Date().toISOString(),
		};
	}, options?.bypassCache);
}
