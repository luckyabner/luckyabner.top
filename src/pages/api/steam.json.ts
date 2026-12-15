import type { APIRoute } from "astro";
import { STEAM_ID } from "../../consts";
import { fetchSteamData, resolveSteamApiKey } from "../../lib/steam";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const runtimeEnv = locals.runtime?.env as Record<string, unknown> | undefined;
	const apiKey = resolveSteamApiKey(runtimeEnv);

	if (!apiKey) {
		return new Response(JSON.stringify({ configured: false }), {
			status: 200,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "public, max-age=300",
			},
		});
	}

	const data = await fetchSteamData(apiKey, STEAM_ID);
	if (!data) {
		return new Response(JSON.stringify({ configured: true, error: "Unable to fetch Steam data" }), {
			status: 502,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
			},
		});
	}

	return new Response(JSON.stringify(data), {
		status: 200,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=3600",
		},
	});
};
