import type { APIRoute } from "astro";
import {
	fetchAppleMusicRecent,
	resolveAppleMusicCredentials,
} from "../../lib/apple-music";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const runtimeEnv = locals.runtime?.env as Record<string, unknown> | undefined;
	const creds = resolveAppleMusicCredentials(runtimeEnv);

	if (!creds.teamId || !creds.keyId || !creds.privateKey || !creds.userToken) {
		return new Response(
			JSON.stringify({
				connected: false,
				recentTrack: null,
				tracks: [],
			}),
			{
				status: 200,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "public, max-age=60",
				},
			},
		);
	}

	const data = await fetchAppleMusicRecent(creds);
	if (!data) {
		return new Response(
			JSON.stringify({ error: "Unable to fetch Apple Music recent tracks" }),
			{
				status: 502,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "no-store",
				},
			},
		);
	}

	return new Response(JSON.stringify(data), {
		status: 200,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control":
				"public, max-age=120, s-maxage=300, stale-while-revalidate=3600",
		},
	});
};
