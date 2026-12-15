import type { APIRoute } from "astro";
import {
	resolveAiUsageSyncToken,
	sanitizeAiUsagePayload,
	saveAiUsage,
} from "../../lib/ai-usage";

export const prerender = false;

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export const POST: APIRoute = async ({ request, locals }) => {
	const runtimeEnv = locals.runtime?.env as Record<string, unknown> | undefined;
	const expectedToken = resolveAiUsageSyncToken(runtimeEnv);

	if (!expectedToken) {
		return new Response(JSON.stringify({ error: "Sync token not configured" }), {
			status: 503,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	const authHeader = request.headers.get("authorization") ?? "";
	const providedToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

	if (!providedToken || !timingSafeEqual(providedToken, expectedToken)) {
		return new Response(JSON.stringify({ error: "Unauthorized" }), {
			status: 401,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
			status: 400,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	const sanitized = sanitizeAiUsagePayload(body);
	if (!sanitized) {
		return new Response(JSON.stringify({ error: "Invalid AI usage payload" }), {
			status: 400,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	const saved = await saveAiUsage(runtimeEnv, sanitized);
	if (!saved) {
		return new Response(JSON.stringify({ error: "CYBERHOME_KV binding unavailable" }), {
			status: 503,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	return new Response(
		JSON.stringify({
			ok: true,
			updatedAt: sanitized.updatedAt,
			totalTokens: sanitized.totalTokens,
			days: sanitized.days.length,
		}),
		{
			status: 200,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
			},
		},
	);
};
