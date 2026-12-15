import type { APIRoute } from "astro";
import { readText } from "../../lib/upstream.ts";
import { resolveAiUsageSyncToken, sanitizeAiUsagePayload, saveAiUsage } from "../../lib/ai-usage.ts";

export const prerender = false;

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

function fail(status: number, error: string) {
	return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export const POST: APIRoute = async ({ request, locals }) => {
	const env = locals.runtime?.env;
	const token = resolveAiUsageSyncToken(env);
	if (!token) return fail(503, "Sync token not configured");
	const auth = request.headers.get("authorization") ?? "";
	if (!auth.startsWith("Bearer ") || !timingSafeEqual(auth.slice(7).trim(), token)) {
		return fail(401, "Unauthorized");
	}

	let body: unknown;
	try {
		const text = request.body ? await readText(request.body, 512 * 1024) : "";
		if (text === null) return fail(413, "AI usage payload too large");
		body = JSON.parse(text);
	} catch {
		return fail(400, "Invalid JSON body");
	}
	const data = sanitizeAiUsagePayload(body);
	if (!data) return fail(400, "Invalid AI usage payload");
	if (!(await saveAiUsage(env, data))) return fail(503, "CYBERHOME_KV binding unavailable");

	return Response.json({
		ok: true, updatedAt: data.updatedAt, totalTokens: data.totalTokens, days: data.days.length,
	}, { headers: { "Cache-Control": "no-store" } });
};
