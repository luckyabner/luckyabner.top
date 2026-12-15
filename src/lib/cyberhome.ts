export interface MusicTrack {
	title: string;
	artist: string;
	album?: string;
	coverUrl?: string;
	url?: string;
	playedAt?: string;
	nowPlaying?: boolean;
	source?: string;
}

export interface DoubanItem {
	title: string;
	category: "book" | "movie" | "music" | "game";
	status: "done" | "doing" | "wish";
	rating?: number;
	coverUrl?: string;
	url?: string;
	date?: string;
	comment?: string;
}

export interface CyberHomeFeeds {
	music: {
		connected: boolean;
		providerLabel: string;
		recentTrack: MusicTrack | null;
	};
	douban: {
		connected: boolean;
		providerLabel: string;
		items: DoubanItem[];
	};
}

/**
 * Central feed registry for Abner's CyberHome.
 * When live data sources (Last.fm / Apple Music / Douban RSS / NeoDB / KV) are connected,
 * populate these fields or hydrate them from an Astro Server Island / Cloudflare KV route.
 */
export const cyberHomeFeeds: CyberHomeFeeds = {
	music: {
		connected: false,
		providerLabel: "Apple Music · Last.fm",
		recentTrack: null,
	},
	douban: {
		connected: false,
		providerLabel: "Douban · 书影音",
		items: [],
	},
};
