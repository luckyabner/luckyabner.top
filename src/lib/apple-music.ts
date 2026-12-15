export interface AppleMusicTrack {
	id: string;
	title: string;
	artist: string;
	album?: string;
	coverUrl?: string;
	url?: string;
	previewUrl?: string;
	durationMs?: number;
}

export interface AppleMusicData {
	connected: boolean;
	recentTrack: AppleMusicTrack | null;
	tracks: AppleMusicTrack[];
	fetchedAt: string;
}

export interface AppleMusicCredentials {
	teamId?: string;
	keyId?: string;
	privateKey?: string;
	userToken?: string;
}

interface RawAppleTrack {
	id?: string;
	attributes?: {
		name?: string;
		artistName?: string;
		albumName?: string;
		durationInMillis?: number;
		url?: string;
		artwork?: {
			url?: string;
		};
		previews?: Array<{ url?: string }>;
	};
}

function base64UrlEncode(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToPkcs8Bytes(pem: string): Uint8Array {
	const cleaned = pem
		.replace(/\\n/g, "\n")
		.replace(/-----BEGIN PRIVATE KEY-----/g, "")
		.replace(/-----END PRIVATE KEY-----/g, "")
		.replace(/\s+/g, "");
	const binary = atob(cleaned);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

let cachedDevToken: { key: string; token: string; expiresAt: number } | null = null;

/**
 * Generates an ES256 Apple MusicKit Developer Token using Web Crypto API.
 * Compatible with both Cloudflare Workers (workerd) and Node.js 20+.
 */
export async function createAppleMusicDeveloperToken(
	teamId: string,
	keyId: string,
	privateKeyPem: string,
	ttlSeconds = 3600,
): Promise<string> {
	const cacheKey = `${teamId}:${keyId}`;
	if (
		cachedDevToken &&
		cachedDevToken.key === cacheKey &&
		Date.now() < cachedDevToken.expiresAt
	) {
		return cachedDevToken.token;
	}

	const encoder = new TextEncoder();
	const now = Math.floor(Date.now() / 1000);
	const header = base64UrlEncode(
		encoder.encode(JSON.stringify({ alg: "ES256", kid: keyId })),
	);
	const payload = base64UrlEncode(
		encoder.encode(
			JSON.stringify({
				iss: teamId,
				iat: now,
				exp: now + ttlSeconds,
			}),
		),
	);
	const signingInput = `${header}.${payload}`;

	const pkcs8 = pemToPkcs8Bytes(privateKeyPem);
	const pkcs8Buffer = pkcs8.buffer.slice(
		pkcs8.byteOffset,
		pkcs8.byteOffset + pkcs8.byteLength,
	) as ArrayBuffer;
	const cryptoKey = await crypto.subtle.importKey(
		"pkcs8",
		pkcs8Buffer,
		{ name: "ECDSA", namedCurve: "P-256" },
		false,
		["sign"],
	);

	const signatureBuffer = await crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		cryptoKey,
		encoder.encode(signingInput),
	);
	const signature = base64UrlEncode(new Uint8Array(signatureBuffer));
	const token = `${signingInput}.${signature}`;

	cachedDevToken = {
		key: cacheKey,
		token,
		expiresAt: Date.now() + Math.max(60, ttlSeconds - 300) * 1000,
	};

	return token;
}

export function resolveAppleMusicCredentials(
	runtimeEnv?: Record<string, unknown>,
): AppleMusicCredentials {
	const read = (name: string): string | undefined => {
		const fromRuntime = runtimeEnv?.[name];
		if (typeof fromRuntime === "string" && fromRuntime.trim()) {
			return fromRuntime.trim();
		}
		const fromMeta = (import.meta.env as Record<string, string | undefined>)[name];
		if (typeof fromMeta === "string" && fromMeta.trim()) {
			return fromMeta.trim();
		}
		if (typeof process !== "undefined" && process.env?.[name]?.trim()) {
			return process.env[name]!.trim();
		}
		return undefined;
	};

	return {
		teamId: read("APPLE_TEAM_ID"),
		keyId: read("APPLE_MUSIC_KEY_ID"),
		privateKey: read("APPLE_MUSIC_PRIVATE_KEY"),
		userToken: read("APPLE_MUSIC_USER_TOKEN"),
	};
}

function normalizeArtworkUrl(template?: string, size = 300): string | undefined {
	if (!template) return undefined;
	return template
		.replace("{w}", String(size))
		.replace("{h}", String(size))
		.replace("{f}", "jpg");
}

function mapRawTrack(item: RawAppleTrack): AppleMusicTrack | null {
	const attrs = item.attributes;
	if (!attrs?.name || !attrs?.artistName) return null;
	return {
		id: item.id ?? `${attrs.artistName}-${attrs.name}`,
		title: attrs.name,
		artist: attrs.artistName,
		album: attrs.albumName,
		coverUrl: normalizeArtworkUrl(attrs.artwork?.url, 320),
		url: attrs.url,
		previewUrl: attrs.previews?.[0]?.url,
		durationMs: attrs.durationInMillis,
	};
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedMusic: { data: AppleMusicData; expiresAt: number } | null = null;

export async function fetchAppleMusicRecent(
	creds: AppleMusicCredentials,
	options?: { bypassCache?: boolean },
): Promise<AppleMusicData | null> {
	if (!creds.teamId || !creds.keyId || !creds.privateKey || !creds.userToken) {
		return null;
	}

	if (!options?.bypassCache && cachedMusic && Date.now() < cachedMusic.expiresAt) {
		return cachedMusic.data;
	}

	try {
		const devToken = await createAppleMusicDeveloperToken(
			creds.teamId,
			creds.keyId,
			creds.privateKey,
		);

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 8000);
		const response = await fetch(
			"https://api.music.apple.com/v1/me/recent/played/tracks?limit=5",
			{
				headers: {
					Authorization: `Bearer ${devToken}`,
					"Music-User-Token": creds.userToken,
					Accept: "application/json",
				},
				signal: controller.signal,
			},
		);
		clearTimeout(timer);

		if (!response.ok) {
			return cachedMusic?.data ?? null;
		}

		const json = (await response.json()) as { data?: RawAppleTrack[] };
		const tracks = (json.data ?? [])
			.map(mapRawTrack)
			.filter((t): t is AppleMusicTrack => t !== null);

		const data: AppleMusicData = {
			connected: true,
			recentTrack: tracks[0] ?? null,
			tracks,
			fetchedAt: new Date().toISOString(),
		};

		cachedMusic = { data, expiresAt: Date.now() + CACHE_TTL_MS };
		return data;
	} catch {
		return cachedMusic?.data ?? null;
	}
}
