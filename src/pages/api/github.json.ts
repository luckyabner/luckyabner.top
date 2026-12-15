import type { APIRoute } from "astro";
import { GITHUB_USERNAME } from "../../consts";
import { fetchGitHubCalendar } from "../../lib/github";

export const prerender = false;

export const GET: APIRoute = async () => {
	const data = await fetchGitHubCalendar(GITHUB_USERNAME);

	if (!data) {
		return new Response(JSON.stringify({ error: "Unable to fetch GitHub contributions" }), {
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
			"Cache-Control": "public, max-age=300, s-maxage=1800, stale-while-revalidate=7200",
		},
	});
};
