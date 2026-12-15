import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { JSDOM } from "jsdom";

// Run the actual built adapter and Astro components under Node. The adapter
// imports this runtime for side effects. No production bindings or HTTP calls.
const hooks = registerHooks({
	resolve(id, context, next) {
		if (id === "cloudflare:workers") return { shortCircuit: true, url: "data:text/javascript,export{}" };
		return next(id, context);
	},
});
globalThis.caches = {};
const worker = (await import("../../dist/_worker.js/index.js")).default;
const title = 'A "title" </script><script>injected()</script>';
const day = "2024-02-29";
const env = {
	ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
	APPLE_TEAM_ID: "team", APPLE_MUSIC_KEY_ID: "key", APPLE_MUSIC_USER_TOKEN: "user",
	APPLE_MUSIC_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey
		.export({ type: "pkcs8", format: "pem" }),
	STEAM_API_KEY: "steam",
	CYBERHOME_KV: {
		get: async () => ({
			sinceDay: "2024-02-28", untilDay: day,
			days: [{ day: "2024-02-28", total: 0 }, { day, total: 42, byProvider: { test: 42 } }],
			providers: [{ id: "test", label: title, tokens: 42 }],
		}),
		put() { throw new Error("Read-only test"); },
	},
};
const get = path => worker.fetch(new Request(new URL(path, "https://example.invalid")), env, { waitUntil() {} });
const feeds = ["github", "ai-usage", "steam", "music", "douban"];
const route = name => "/api/panels/" + name;

globalThis.fetch = async url => {
	if (url.includes("github.com")) return new Response(`<td data-date="${day}" data-level="3" data-count="8"></td>
		<td data-date="2024-03-01" data-level="1" data-count="2"></td>`);
	if (url.includes("douban.com")) return new Response("<rss><item><title>看过电影</title></item></rss>");
	if (url.includes("music.apple.com")) return Response.json({ data: [title, "Next", "No preview"].map((name, i) => ({
		id: String(i), attributes: { name, artistName: "test", previews: i < 2 ? [{ url: "https://example.invalid/" + i }] : [] },
	})) });
	if (url.includes("GetOwnedGames")) return Response.json({ response: { games: [
		{ appid: 5, name: title, playtime_forever: 600 }, { appid: 6, name: "Recent game", playtime_forever: 30 },
	] } });
	if (url.includes("GetRecentlyPlayedGames")) return Response.json({ response: { games: [{ appid: 6 }] } });
	if (url.includes("steampowered.com")) return Response.json({ response: {} });
	throw new Error("Unexpected network request");
};

const panels = new Map();
test("built Worker returns safe panel fragments, skips identical snapshots and rejects unknown panels", async () => {
	for (const name of feeds) {
		const result = await get(route(name));
		assert.equal(result.status, 200, name);
		assert.match(result.headers.get("content-type"), /^text\/html/);
		const html = await result.text();
		const fragment = JSDOM.fragment(html);
		assert.equal(fragment.childElementCount, 1);
		assert.equal(fragment.querySelector("script"), null);
		const { panel, version } = fragment.firstElementChild.dataset;
		assert.equal(panel, name);
		assert.match(version, /^[a-f0-9]{32}$/);
		const same = await get(route(name) + "?v=" + version);
		assert.equal(same.status, 204);
		assert.equal(await same.text(), "");
		panels.set(name, html);
	}
	assert.equal((await get(route("constructor"))).status, 404);
	const post = (bindings, token = "test") => worker.fetch(new Request("https://example.invalid/api/ai-usage", {
		method: "POST", body: "{}", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
	}), bindings, { waitUntil() {} });
	assert.equal((await post(env)).status, 503);
	const configured = { ...env, AI_USAGE_SYNC_TOKEN: "test" };
	assert.equal((await post(configured, "wrong")).status, 401);
	assert.equal((await post(configured)).status, 400);
	hooks.deregister();
});

test("static gallery matches the published catalog and the build excludes local files and credentials", async () => {
	const dist = new URL("../../dist/", import.meta.url);
	const catalog = JSON.parse(await readFile(new URL("../../src/data/photos.json", import.meta.url), "utf8"));
	const gallery = JSDOM.fragment(await readFile(new URL("photos/index.html", dist), "utf8"));
	const links = [...gallery.querySelectorAll("#photo-grid a")];
	const published = catalog.photos.filter(photo => photo.published);
	assert.deepEqual(links.map(link => link.getAttribute("href")).sort(), published.map(photo => photo.large.src).sort());
	assert.equal(!!gallery.querySelector("[data-photo-map-toggle]"), published.some(photo => photo.location));
	const secret = process.env.AI_USAGE_SYNC_TOKEN;
	for (const path of await readdir(dist, { recursive: true })) {
		assert.doesNotMatch(path, /^(?:photos\/locate|music\/auth|\.photos-local|\.env)/);
		if (path === "_worker.js" || !/\.(?:html|m?js|css|json)$/.test(path)) continue;
		const text = await readFile(new URL(path, dist), "utf8");
		if (secret?.length >= 12) assert.ok(!text.includes(secret), "Embedded sync token in " + path);
	}
});

test("built snapshots, refresh, keyboard controls, media failures and navigation", async t => {
	const html = await readFile(new URL("../../dist/index.html", import.meta.url), "utf8");
	const { window } = new JSDOM(html, { url: "https://example.invalid" });
	for (const key of ["document", "Element", "HTMLElement", "HTMLButtonElement", "AbortController"]) {
		globalThis[key] = window[key];
	}
	t.after(() => window.close());
	const $ = selector => document.querySelector(selector);
	const key = (target, key) => target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
	const snapshots = [...document.querySelectorAll("[data-panel]")];
	assert.equal(snapshots.length, 5);
	let requests = 0, audio;
	globalThis.Audio = class {
		paused = true;
		onpause = () => {};
		constructor() { audio = this; }
		async play() { this.paused = false; this.onplaying(); }
		pause() { this.paused = true; this.onpause(); }
		removeAttribute() { this.src = ""; }
		load() { this.error = null; }
	};
	const reply = name => new Response(panels.get(name), { headers: { "Content-Type": "text/html" } });
	globalThis.fetch = async path => {
		requests++;
		return reply(path.split("?")[0].split("/").pop());
	};
	const { refreshPanel } = await import("../../src/scripts/home.ts");
	$("#tab-top").click();
	document.dispatchEvent(new window.Event("astro:page-load"));
	await settle();
	assert.equal(requests, 5);
	assert.equal($(".gh-week button").ariaLabel, day + " · 8 contributions");
	const first = $(".gh-week button");
	first.focus();
	assert.equal($(".gh-week button[tabindex='0']"), first);
	key(first, "ArrowDown");
	assert.equal(document.activeElement.ariaLabel, "2024-03-01 · 2 contributions");
	assert.equal(document.querySelectorAll(".gh-week button[tabindex='0']").length, 1);
	assert.equal($(".douban-title").textContent, "电影");
	assert.equal($("#games-top").hidden, false);
	assert.equal($("#games-top .steam-title").textContent, title);
	key($("#tab-top"), "ArrowRight");
	assert.equal($("#games-recent").hidden, false);
	assert.equal($("#games-recent .steam-title").textContent, "Recent game");
	const chart = $(".ai-chart-frame");
	key(chart, "Home");
	assert.match($(".ai-readout").textContent, /02-28 · 0/);
	key(chart, "End");
	assert.equal($(".ai-readout").textContent, "02-29 · 42 (" + title.slice(0, 40) + ")");
	assert.equal($(".vinyl-title").textContent, title);
	$("[data-preview]").click();
	assert.equal(audio.paused, false);
	const music = $('[data-panel="music"]');
	await refreshPanel(music, new AbortController().signal);
	assert.ok(music.isConnected);
	$('[data-track="1"]').click();
	assert.equal(audio.src, "https://example.invalid/1");
	audio.duration = 30;
	audio.currentTime = 15;
	audio.ontimeupdate();
	assert.equal($(".vinyl-progress-fill").style.width, "50%");
	audio.error = {};
	audio.onerror();
	assert.equal($(".vinyl-progress-fill").style.width, "0%");
	$('[data-track="2"]').click();
	assert.ok(audio.paused);
	$('[data-track="0"]').click();
	assert.equal(audio.paused, false);
	const calendar = $('[data-panel="github"]');
	globalThis.fetch = async () => new Response(null, { status: 204 });
	await refreshPanel(calendar, new AbortController().signal);
	assert.ok(calendar.isConnected);
	globalThis.fetch = async () => { throw new Error("Offline"); };
	await refreshPanel(calendar, new AbortController().signal);
	assert.ok(calendar.isConnected);
	document.dispatchEvent(new window.Event("astro:before-swap"));
	assert.ok(audio.paused);
});
