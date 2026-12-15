import type { APIRoute } from "astro";
import { GITHUB_USERNAME } from "../consts.ts";
import { fetchAiUsage } from "./ai-usage.ts";
import { fetchAppleMusicRecent, resolveAppleMusicCredentials } from "./apple-music.ts";
import { fetchDoubanFeed } from "./douban.ts";
import { fetchGitHubCalendar } from "./github.ts";
import { fetchSteamData, resolveSteamApiKey } from "./steam.ts";
import { digest } from "./upstream.ts";

const policies = {
	github: "public, max-age=300, s-maxage=1800, stale-while-revalidate=7200",
	douban: "public, max-age=300, s-maxage=900, stale-while-revalidate=3600",
	music: "public, max-age=120, s-maxage=300, stale-while-revalidate=3600",
	steam: "public, max-age=300, s-maxage=600, stale-while-revalidate=3600",
	"ai-usage": "public, max-age=180, s-maxage=600, stale-while-revalidate=3600",
};
export type FeedName = keyof typeof policies;
export function isFeed(name?: string): name is FeedName {
	return !!name && Object.hasOwn(policies, name);
}

// The static page, HTML refreshes and public JSON routes share one data contract.
async function load(name: FeedName, env?: Env) {
	switch (name) {
		case "github":
			return { name, data: await fetchGitHubCalendar(GITHUB_USERNAME), error: "Unable to fetch GitHub contributions" } as const;
		case "douban":
			return { name, data: await fetchDoubanFeed(), error: "Unable to fetch Douban feed" } as const;
		case "ai-usage":
			return { name, data: await fetchAiUsage(env),
				standby: { configured: false, data: null }, ttl: "public, max-age=60, s-maxage=120" } as const;
		case "steam": {
			const key = resolveSteamApiKey(env);
			return { name, data: await fetchSteamData(key), error: "Unable to fetch Steam data",
				standby: key ? null : { configured: false }, ttl: "public, max-age=300" } as const;
		}
		case "music": {
			const creds = resolveAppleMusicCredentials(env);
			const configured = creds.teamId && creds.keyId && creds.privateKey && creds.userToken;
			return { name, data: await fetchAppleMusicRecent(creds), error: "Unable to fetch Apple Music recent tracks",
				standby: configured ? null : { connected: false, recentTrack: null, tracks: [] }, ttl: "public, max-age=60" } as const;
		}
	}
}

export async function readFeed(name: FeedName, env?: Env) {
	const feed = await load(name, env);
	const cache = feed.data ? policies[name] : feed.standby ? feed.ttl : "no-store";
	return { feed, headers: { "Cache-Control": cache } };
}

export function jsonFeed(name: FeedName): APIRoute {
	return async ({ locals }) => {
		const { feed, headers } = await readFeed(name, locals.runtime?.env);
		if (feed.data || feed.standby) return Response.json(feed.data ?? feed.standby, { headers });
		const error = feed.name === "steam" ? { configured: true, error: feed.error } : { error: feed.error };
		return Response.json(error, { status: 502, headers });
	};
}

// The timestamp changes on every upstream read. Only visible changes need
// new markup. Values leave this weak cache with their underlying feed data.
const versions = new WeakMap<object, string>();
export async function readPanel(name: FeedName, env?: Env) {
	const { feed, headers } = await readFeed(name, env);
	const data = feed.data;
	let version = "";
	if (data) {
		version = versions.get(data) ?? await digest(JSON.stringify({ ...data, fetchedAt: undefined, updatedAt: undefined }));
		versions.set(data, version);
	}
	return { feed, headers, version };
}
export type Panel = Awaited<ReturnType<typeof readPanel>>;
