import type { APIRoute } from "astro";

export const prerender = false;

const ALLOWED_POSTER_URL =
	/^https:\/\/img\d+\.doubanio\.com\/view\/[a-zA-Z0-9/_.-]+\.(?:jpe?g|webp|png)$/;

export const GET: APIRoute = async ({ url }) => {
	const target = url.searchParams.get("url") ?? "";

	if (!ALLOWED_POSTER_URL.test(target)) {
		return new Response("Invalid poster URL", { status: 400 });
	}

	try {
		const response = await fetch(target, {
			headers: {
				Referer: "https://www.douban.com/",
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
			},
		});

		if (!response.ok) {
			return new Response("Upstream image unavailable", { status: 502 });
		}

		const contentType = response.headers.get("content-type") || "image/jpeg";
		return new Response(response.body, {
			status: 200,
			headers: {
				"Content-Type": contentType,
				"Cache-Control": "public, max-age=604800, s-maxage=2592000, immutable",
			},
		});
	} catch {
		return new Response("Image proxy error", { status: 502 });
	}
};
