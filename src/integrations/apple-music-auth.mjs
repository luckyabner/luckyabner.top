import { Buffer } from "node:buffer";
import { createSign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";

const AUTH_ROUTE = "/music/auth";
const SAVE_ENDPOINT = "/__music/token";
const DEV_TOKEN_ENDPOINT = "/__music/dev-token";

function base64Url(input) {
	return Buffer.from(input)
		.toString("base64")
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

function parseEnvFile(text) {
	const map = new Map();
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq <= 0) continue;
		const key = trimmed.slice(0, eq).trim();
		let val = trimmed.slice(eq + 1).trim();
		if (
			(val.startsWith('"') && val.endsWith('"')) ||
			(val.startsWith("'") && val.endsWith("'"))
		) {
			val = val.slice(1, -1);
		}
		map.set(key, val);
	}
	return map;
}

async function readLocalEnv(root) {
	try {
		return parseEnvFile(await readFile(join(root, ".env"), "utf8"));
	} catch {
		return new Map();
	}
}

async function upsertEnvVar(root, key, value) {
	const envPath = join(root, ".env");
	let existing = "";
	try {
		existing = await readFile(envPath, "utf8");
	} catch {
		existing = "";
	}
	const escaped = JSON.stringify(value);
	const lines = existing ? existing.split(/\r?\n/) : [];
	let replaced = false;
	const next = lines.map((line) => {
		if (line.trim().startsWith(`${key}=`)) {
			replaced = true;
			return `${key}=${escaped}`;
		}
		return line;
	});
	if (!replaced) {
		if (next.length > 0 && next[next.length - 1] !== "") {
			next.push(`${key}=${escaped}`);
		} else if (next.length > 0) {
			next[next.length - 1] = `${key}=${escaped}`;
			next.push("");
		} else {
			next.push(`${key}=${escaped}`, "");
		}
	}
	await writeFile(envPath, next.join("\n"), "utf8");
}

function normalizePem(raw) {
	const body = raw
		.replace(/\\n/g, "\n")
		.replace(/-----BEGIN PRIVATE KEY-----/g, "")
		.replace(/-----END PRIVATE KEY-----/g, "")
		.replace(/\s+/g, "");
	const chunks = body.match(/.{1,64}/g) ?? [];
	return `-----BEGIN PRIVATE KEY-----\n${chunks.join("\n")}\n-----END PRIVATE KEY-----`;
}

function signDevTokenNode(teamId, keyId, privateKeyPem) {
	const now = Math.floor(Date.now() / 1000);
	const header = base64Url(JSON.stringify({ alg: "ES256", kid: keyId }));
	const payload = base64Url(
		JSON.stringify({ iss: teamId, iat: now, exp: now + 3600 }),
	);
	const signingInput = `${header}.${payload}`;
	const key = normalizePem(privateKeyPem);
	const signer = createSign("SHA256");
	signer.update(signingInput);
	signer.end();
	const sig = signer.sign({ key, dsaEncoding: "ieee-p1363" });
	return `${signingInput}.${base64Url(sig)}`;
}

function sendJson(res, status, body) {
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");
	res.end(JSON.stringify(body));
}

export default function appleMusicAuth() {
	let root;
	return {
		name: "apple-music-auth",
		hooks: {
			"astro:config:setup": ({ command, config, injectRoute }) => {
				root = fileURLToPath(config.root);
				if (command !== "dev") return;
				injectRoute({
					pattern: AUTH_ROUTE,
					entrypoint: new URL("../dev/music-auth.astro", import.meta.url),
					prerender: true,
				});
			},
			"astro:server:setup": ({ server }) => {
				server.middlewares.use(DEV_TOKEN_ENDPOINT, async (req, res) => {
					if (req.method !== "GET") {
						sendJson(res, 405, { error: "Method not allowed" });
						return;
					}
					const env = await readLocalEnv(root);
					const teamId = env.get("APPLE_TEAM_ID") || process.env.APPLE_TEAM_ID;
					const keyId =
						env.get("APPLE_MUSIC_KEY_ID") || process.env.APPLE_MUSIC_KEY_ID;
					const privateKey =
						env.get("APPLE_MUSIC_PRIVATE_KEY") ||
						process.env.APPLE_MUSIC_PRIVATE_KEY;

					if (!teamId || !keyId || !privateKey) {
						sendJson(res, 400, {
							error:
								"Missing APPLE_TEAM_ID, APPLE_MUSIC_KEY_ID, or APPLE_MUSIC_PRIVATE_KEY in .env",
						});
						return;
					}

					try {
						const token = signDevTokenNode(teamId, keyId, privateKey);
						sendJson(res, 200, { developerToken: token });
					} catch (error) {
						sendJson(res, 500, { error: `Failed to sign token: ${error.message}` });
					}
				});

				server.middlewares.use(SAVE_ENDPOINT, async (req, res) => {
					if (req.method !== "POST") {
						sendJson(res, 405, { error: "Method not allowed" });
						return;
					}
					const origin = req.headers.origin;
					if (!origin || new URL(origin).host !== req.headers.host) {
						sendJson(res, 403, { error: "Forbidden" });
						return;
					}
					try {
						const chunks = [];
						for await (const chunk of req) chunks.push(chunk);
						const { userToken } = JSON.parse(
							Buffer.concat(chunks).toString("utf8"),
						);
						if (typeof userToken !== "string" || userToken.trim().length < 20) {
							sendJson(res, 400, { error: "Invalid user token" });
							return;
						}
						await upsertEnvVar(root, "APPLE_MUSIC_USER_TOKEN", userToken.trim());
						sendJson(res, 200, { ok: true });
					} catch (error) {
						sendJson(res, 400, { error: error.message });
					}
				});
			},
		},
	};
}
