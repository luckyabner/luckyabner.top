// Workers get explicit bindings. Only the Node build and local dev server
// need process.env. Never reference private import.meta.env keys in this module.
export function secret(env: Partial<Env> | undefined, key: Exclude<keyof Env, "ASSETS" | "CYBERHOME_KV">) {
	const local = import.meta.env?.DEV || (!env && import.meta.env?.SSR);
	return env?.[key]?.trim() || (local ? process.env[key]?.trim() : "") || "";
}

// Only completed, public values can cross Worker requests. Never share an
// in-flight fetch, stream or request context between requests.
export function publicFeed<T>(minutes: number) {
	let last: { key: string; data: T; expires: number } | undefined;
	return async (key: string, load: (prior?: T) => Promise<T | null>, bypass = false): Promise<T | null> => {
		const before = last;
		const previous = before?.key === key && Date.now() - before.expires < 3_600_000 ? before : undefined;
		if (!bypass && previous && previous.expires > Date.now()) return previous.data;
		try {
			const data = await load(previous?.data);
			if (data) {
				if (last === before) {
					last = { key, data, expires: Date.now() + minutes * 60_000 };
				}
				return data;
			}
		} catch {
			// Bad credentials, invalid upstream data or timeout affect only this panel.
		}
		return previous && Date.now() - previous.expires < 3_600_000 ? previous.data : null;
	};
}

// Keep the deadline in force through body consumption, including chunked replies.
export async function fetchText(url: string, timeout = 8000, headers?: HeadersInit) {
	try {
		const response = await fetch(url, { headers, redirect: new Headers(headers).has("authorization") ? "error" : "follow", signal: AbortSignal.timeout(timeout) });
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			return null;
		}
		return await readText(response.body, 8 * 1024 * 1024);
	} catch {
		return null;
	}
}

export async function readText(body: ReadableStream<Uint8Array>, limit: number) {
	const decoder = new TextDecoder();
	let text = "", bytes = 0;
	const reader = body.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		bytes += value.byteLength;
		if (bytes > limit) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(value, { stream: true });
	}
}

export async function fetchJson<T>(...args: Parameters<typeof fetchText>): Promise<T | null> {
	const text = await fetchText(...args);
	try {
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

export function webUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return;
	try {
		const url = new URL(value);
		if (!url.username && !url.password) return url.href;
	} catch {
		// Invalid external links are optional.
	}
}

export async function digest(value: string) {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(bytes, 0, 16), b => b.toString(16).padStart(2, "0")).join("");
}
