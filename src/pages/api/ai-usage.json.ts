import type { APIRoute } from "astro";
import { fetchAiUsage } from "../../lib/ai-usage";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const runtimeEnv = locals.runtime?.env as Record<string, unknown> | undefined;
	const data = await fetchAiUsage(runtimeEnv);

	if (!data) {
		return new Response(JSON.stringify({ configured: false, data: null }), {
			status: 200,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "public, max-age=60, s-maxage=120",
			},
		});
	}

	return new Response(JSON.stringify(data), {
		status: 200,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "public, max-age=180, s-maxage=600, stale-while-revalidate=3600",
		},
	});
};
