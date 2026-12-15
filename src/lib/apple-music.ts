import { digest, fetchJson, publicFeed, secret, webUrl } from "./upstream.ts";
import { createAppleMusicDeveloperToken } from "./music-token.mjs";
export { createAppleMusicDeveloperToken };

export type AppleMusicTrack = NonNullable<ReturnType<typeof mapRawTrack>>;
export type AppleMusicData = {
	connected: boolean;
	recentTrack: AppleMusicTrack | null;
	tracks: AppleMusicTrack[];
	fetchedAt: string;
};
export type AppleMusicCredentials = Partial<Record<"teamId" | "keyId" | "privateKey" | "userToken", string>>;

interface RawAppleTrack {
	id?: string;
	attributes?: {
		name?: string;
		artistName?: string;
		albumName?: string;
		genreNames?: string[];
		releaseDate?: string;
		durationInMillis?: number;
		url?: string;
		artwork?: {
			url?: string;
			bgColor?: string;
		};
		previews?: Array<{ url?: string }>;
	};
}

export function resolveAppleMusicCredentials(env?: Partial<Env>): AppleMusicCredentials {
	return {
		teamId: secret(env, "APPLE_TEAM_ID"), keyId: secret(env, "APPLE_MUSIC_KEY_ID"),
		privateKey: secret(env, "APPLE_MUSIC_PRIVATE_KEY"), userToken: secret(env, "APPLE_MUSIC_USER_TOKEN"),
	};
}

function formatDuration(ms?: number): string | undefined {
	if (!ms || !Number.isFinite(ms) || ms <= 0) return undefined;
	const totalSec = Math.round(ms / 1000);
	const mins = Math.floor(totalSec / 60);
	const secs = totalSec % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

function mapRawTrack(item: RawAppleTrack) {
	const attrs = item?.attributes;
	if (typeof attrs?.name !== "string" || !attrs.name || typeof attrs.artistName !== "string" || !attrs.artistName) return null;
	const year = String(attrs.releaseDate).match(/^(\d{4})/)?.[1];
	const cover = attrs.artwork?.url;
	const hex = attrs.artwork?.bgColor?.replace(/^#/, "").trim();
	const genres = Array.isArray(attrs.genreNames) ? attrs.genreNames.filter(g => typeof g === "string" && g) : [];
	return {
		id: item.id ?? `${attrs.artistName}-${attrs.name}`,
		title: attrs.name,
		artist: attrs.artistName,
		album: attrs.albumName,
		coverUrl: typeof cover === "string" ? webUrl(cover.replace(/{[wh]}/g, "320").replace("{f}", "jpg")) : undefined,
		bgColor: hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : undefined,
		genre: genres.find(g => !/^(音乐|music)$/i.test(g)) ?? genres[0],
		year,
		durationMs: attrs.durationInMillis,
		durationText: formatDuration(attrs.durationInMillis),
		url: webUrl(attrs.url),
		previewUrl: webUrl(attrs.previews?.[0]?.url),
	};
}

const music = publicFeed<AppleMusicData>(5);

export async function fetchAppleMusicRecent(creds: AppleMusicCredentials, options?: { bypassCache?: boolean }) {
	const { teamId, keyId, privateKey, userToken } = creds;
	if (!teamId || !keyId || !privateKey || !userToken) return null;

	const scope = await digest(JSON.stringify([teamId, keyId, privateKey, userToken]));
	return music(scope, async () => {
		const token = await createAppleMusicDeveloperToken(teamId, keyId, privateKey);
		const json = await fetchJson<{ data?: RawAppleTrack[] }>(
			"https://api.music.apple.com/v1/me/recent/played/tracks?limit=10", 8000,
			{ Authorization: `Bearer ${token}`, "Music-User-Token": userToken, Accept: "application/json" },
		);
		if (!Array.isArray(json?.data)) return null;
		const seen = new Set<string>();
		const tracks: AppleMusicTrack[] = [];
		for (const raw of json.data) {
			const track = mapRawTrack(raw);
			if (!track || seen.has(track.id)) continue;
			seen.add(track.id);
			tracks.push(track);
			if (tracks.length === 6) break;
		}
		return { connected: true, recentTrack: tracks[0] ?? null, tracks, fetchedAt: new Date().toISOString() };
	}, options?.bypassCache);
}
