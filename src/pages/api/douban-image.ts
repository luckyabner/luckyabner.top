import type { APIRoute } from "astro";
import { isPoster } from "../../lib/douban.ts";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
	const target = url.searchParams.get("url") ?? "";
	if (!isPoster(target)) return new Response("Invalid poster URL", { status: 400 });

	try {
		const response = await fetch(target, {
			redirect: "error",
			signal: AbortSignal.timeout(12_000),
			headers: {
				Referer: "https://www.douban.com/",
				"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
			},
		});
		const type = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
		if (!response.ok || !response.body || !/^image\/(jpeg|png|webp|avif)$/i.test(type)) {
			await response.body?.cancel();
			return new Response("Upstream image unavailable", { status: 502 });
		}
		return new Response(response.body, { headers: {
			"Content-Type": type, "X-Content-Type-Options": "nosniff",
			"Cache-Control": "public, max-age=604800, s-maxage=2592000, immutable",
		} });
	} catch {
		return new Response("Image proxy error", { status: 502 });
	}
};
