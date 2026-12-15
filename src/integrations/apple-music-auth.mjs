import { Buffer } from "node:buffer";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { randomUUID } from "node:crypto";
import { createAppleMusicDeveloperToken } from "../lib/music-token.mjs";

async function readLocalEnv(path) {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		return "";
	}
}

async function saveToken(path, token) {
	const existing = await readLocalEnv(path);
	const key = "APPLE_MUSIC_USER_TOKEN";
	const line = `${key}=${JSON.stringify(token)}`;
	const pattern = /^[ \t]*(?:export\s+)?APPLE_MUSIC_USER_TOKEN\s*=.*$/gm;
	const next = pattern.test(existing) ? existing.replace(pattern, () => line) : `${existing.trimEnd()}\n${line}\n`;
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temporary, next, { flag: "wx", mode: 0o600 });
		await rename(temporary, path);
	} finally {
		await rm(temporary, { force: true });
	}
}

function send(res, status, body) {
	res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
	res.end(JSON.stringify(body));
}

export default function appleMusicAuth() {
	let path;
	return {
		name: "apple-music-auth",
		hooks: {
			"astro:config:setup": ({ command, config, injectRoute }) => {
				if (command !== "dev") return;
				path = join(fileURLToPath(config.root), ".env");
				injectRoute({ pattern: "/music/auth", entrypoint: new URL("../dev/music-auth.astro", import.meta.url), prerender: true });
			},
			"astro:server:setup": ({ server }) => {
				server.middlewares.use("/__music/dev-token", async (req, res) => {
					if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" });
					try {
						const env = parseEnv(await readLocalEnv(path));
						const get = name => env[name] || process.env[name];
						const team = get("APPLE_TEAM_ID"), key = get("APPLE_MUSIC_KEY_ID"), pem = get("APPLE_MUSIC_PRIVATE_KEY");
						if (!team || !key || !pem) return send(res, 400, { error: "Missing Apple Music credentials in .env" });
						send(res, 200, { developerToken: await createAppleMusicDeveloperToken(team, key, pem) });
					} catch {
						send(res, 500, { error: "Failed to read credentials or sign token" });
					}
				});
				server.middlewares.use("/__music/token", async (req, res) => {
					if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
					if (req.headers.origin !== `${req.socket.encrypted ? "https" : "http"}://${req.headers.host}`) {
						return send(res, 403, { error: "Forbidden" });
					}
					try {
						const chunks = [];
						let bytes = 0;
						for await (const chunk of req) {
							bytes += chunk.length;
							if (bytes > 32_768) return send(res, 413, { error: "Request too large" });
							chunks.push(chunk);
						}
						const { userToken } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
						if (typeof userToken !== "string" || userToken.trim().length < 20 || /[\r\n]/.test(userToken)) {
							return send(res, 400, { error: "Invalid user token" });
						}
						await saveToken(path, userToken.trim());
						send(res, 200, { ok: true });
					} catch {
						send(res, 400, { error: "Could not save user token" });
					}
				});
			},
		},
	};
}
