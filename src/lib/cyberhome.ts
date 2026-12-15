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

export interface CyberHomeFeeds {
	music: {
		connected: boolean;
		providerLabel: string;
		recentTrack: MusicTrack | null;
	};
}

/**
 * Modular feed config for upcoming audio streams (Last.fm / Apple Music / ListenBrainz).
 */
export const cyberHomeFeeds: CyberHomeFeeds = {
	music: {
		connected: false,
		providerLabel: "Apple Music · Last.fm",
		recentTrack: null,
	},
};
