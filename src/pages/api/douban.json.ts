import type { APIRoute } from "astro";
import { DOUBAN_USER_ID } from "../../consts";
import { fetchDoubanFeed } from "../../lib/douban";

export const prerender = false;

export const GET: APIRoute = async () => {
	const data = await fetchDoubanFeed(DOUBAN_USER_ID);

	if (!data) {
		return new Response(JSON.stringify({ error: "Unable to fetch Douban feed" }), {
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
			"Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=3600",
		},
	});
};
