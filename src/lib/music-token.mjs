/* global crypto, TextEncoder, btoa, atob */
// Web Crypto returns the raw ES256 signature required by MusicKit on Node and Workers.
function encode(bytes) {
	return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function createAppleMusicDeveloperToken(teamId, keyId, pem, ttlSeconds = 3600) {
	const encoder = new TextEncoder();
	const json = value => encode(encoder.encode(JSON.stringify(value)));
	const now = Math.floor(Date.now() / 1000);
	const header = json({ alg: "ES256", kid: keyId });
	const claims = json({ iss: teamId, iat: now - 30, exp: now + ttlSeconds });
	const input = `${header}.${claims}`;
	const body = pem.replace(/-----[^-]+-----|\\n|\s/g, "");
	const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(body), c => c.charCodeAt(0)),
		{ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
	const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(input));
	return `${input}.${encode(new Uint8Array(signature))}`;
}
