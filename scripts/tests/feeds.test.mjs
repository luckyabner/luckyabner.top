import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { fetchAppleMusicRecent } from "../../src/lib/apple-music.ts";
import { parseDoubanRssXml } from "../../src/lib/douban.ts";
import { isFeed, readPanel } from "../../src/lib/feeds.ts";
import { parseGitHubContributionsHtml } from "../../src/lib/github.ts";
import { fetchSteamData } from "../../src/lib/steam.ts";
import { publicFeed, readText } from "../../src/lib/upstream.ts";
import { GET as poster } from "../../src/pages/api/douban-image.ts";

test("expired data is never offered as a permanent fallback and a slow request cannot roll back a refresh", async t => {
	t.mock.timers.enable({ apis: ["Date"], now: 0 });
	const feed = publicFeed(1);
	const slow = Promise.withResolvers();
	const old = feed("one", () => slow.promise);
	await feed("one", async () => "current");
	slow.resolve("older");
	await old;
	assert.equal(await feed("one", assert.fail), "current");
	t.mock.timers.tick(61_000);
	assert.equal(await feed("one", async () => null), "current");
	t.mock.timers.tick(3_600_000);
	let prior;
	assert.equal(await feed("one", async value => { prior = value; return "partial"; }), "partial");
	assert.equal(prior, undefined);
	assert.equal(await feed("one", assert.fail), "partial");
	assert.equal(await feed("other", async () => null), null);
});

test("stream limits apply to bytes even when a multibyte character crosses chunks", async () => {
	const bytes = new TextEncoder().encode("照片");
	const stream = () => new ReadableStream({
		start(controller) {
			controller.enqueue(bytes.slice(0, 2));
			controller.enqueue(bytes.slice(2));
			controller.close();
		},
	});
	assert.equal(await readText(stream(), 6), "照片");
	assert.equal(await readText(stream(), 5), null);
});

test("GitHub counts, deduplicates and aligns dates even with missing tooltips and days", () => {
	const data = parseGitHubContributionsHtml(`
		<td data-date="2024-03-02" data-level="0" data-count="0"></td>
		<td data-date="2024-03-01" data-level="3" data-count="99"></td>
		<td data-date="2024-02-30" data-level="4" data-count="1000"></td>
		<td data-date="2024-02-28" data-level="1" id="a"></td>
		<td data-date="2024-02-28" data-level="1" id="a"></td>
		<tool-tip for="a">7 contributions on Wednesday</tool-tip>`, "sample");
	assert.deepEqual(data.weeks[0].map(d => d?.count ?? null), [null, null, null, 7, null, 99, 0]);
	assert.equal(data.totalContributions, 106);
	assert.equal(data.activeDays, 2);
	assert.equal(data.longestStreak, 1);
	assert.equal(data.currentStreak, 1);
});

test("panel versions ignore fetch time but change with the visible data", async t => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2024, 1, 29) });
	let count = 7;
	t.mock.method(globalThis, "fetch", () => new Response(`
		<td data-date="2024-02-29" data-level="2" id="a"></td>
		<tool-tip for="a">${count} contributions</tool-tip>`));
	const first = await readPanel("github");
	t.mock.timers.tick(86_400_000);
	const unchanged = await readPanel("github");
	assert.notEqual(first.feed.data.fetchedAt, unchanged.feed.data.fetchedAt);
	assert.equal(first.version, unchanged.version);
	count++;
	t.mock.timers.tick(86_400_000);
	assert.notEqual(first.version, (await readPanel("github")).version);
});

test("Steam keeps a successful library on upstream failure and accepts a genuine empty library", async t => {
	let games = [{ appid: 42, name: "Sample", playtime_forever: 180, rtime_last_played: 1709164800 }];
	let attempts = 0;
	t.mock.method(globalThis, "fetch", url => {
		if (url.includes("GetOwnedGames")) {
			attempts++;
			return games ? Response.json({ response: { game_count: games.length, games } }) : new Response(null, { status: 503 });
		}
		if (url.includes("GetPlayerSummaries")) return Response.json({ response: { players: [{ personaname: "Sample" }] } });
		return Response.json({ response: {} });
	});
	const refresh = () => fetchSteamData("fake-key", "test", { bypassCache: true });
	const initial = await refresh();
	assert.equal(initial.totalHours, 3);
	assert.equal(initial.recent[0].appid, 42);
	games = null;
	assert.deepEqual(await refresh(), initial);
	assert.equal(attempts, 2);
	assert.deepEqual(await fetchSteamData("fake-key", "test"), initial);
	games = [];
	assert.equal((await refresh()).gameCount, 0);
});

test("Music isolates listeners and signs with the current PEM after key rotation", async t => {
	const calls = [];
	const fetch = t.mock.method(globalThis, "fetch", (_url, options) => {
		calls.push(new Headers(options.headers));
		const track = { id: String(calls.length), attributes: { name: "Sample", artistName: "Test" } };
		return Response.json({ data: [null, track, track] });
	});
	const key = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
	const first = key(), second = key();
	const pem = pair => pair.privateKey.export({ type: "pkcs8", format: "pem" });
	const creds = { teamId: "team", keyId: "same", privateKey: pem(first), userToken: "listener-a" };
	const read = async () => (await fetchAppleMusicRecent(creds)).tracks.map(track => track.id);
	assert.deepEqual(await read(), ["1"]);
	assert.deepEqual(await read(), ["1"]);
	creds.userToken = "listener-b";
	assert.deepEqual(await read(), ["2"]);
	creds.privateKey = pem(second).replaceAll("\n", "\\n");
	assert.deepEqual(await read(), ["3"]);
	assert.ok(fetch.mock.calls.every(call => call.arguments[1].redirect === "error"));
	assert.deepEqual(calls.map(headers => headers.get("Music-User-Token")), ["listener-a", "listener-b", "listener-b"]);
	for (const [i, pair] of [first, first, second].entries()) {
		const [header, claims, signature] = calls[i].get("authorization").slice(7).split(".");
		assert.ok(verify("sha256", Buffer.from(`${header}.${claims}`),
			{ key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
	}
});

test("Douban rejects non-web links, unapproved poster paths and non-image responses", async t => {
	const target = "https://img1.doubanio.com/view/photo/sample.jpg";
	const { items } = parseDoubanRssXml(`<item><title>看过测试</title><link>javascript:sample</link>
		<description><![CDATA[<img src="${target}"><p>推荐: 力荐</p>]]></description></item>`, "sample", "douban-rss");
	assert.equal(items[0].link, "https://www.douban.com/people/sample/");
	assert.equal(items[0].rating, 5);
	const get = path => poster({ url: new URL(path, "https://example.invalid") });
	const fetch = t.mock.method(globalThis, "fetch", () => new Response("wrong", { headers: { "Content-Type": "text/html" } }));
	assert.equal((await get("/api/douban-image?url=" + target.replace("photo", ".."))).status, 400);
	assert.equal(fetch.mock.callCount(), 0);
	assert.equal((await get(items[0].posterUrl)).status, 502);
	assert.equal(fetch.mock.calls[0].arguments[1].redirect, "error");
});

test("JSON routes preserve distinct standby schemas and never fetch without configuration", async t => {
	const fetch = t.mock.method(globalThis, "fetch", () => new Response(null, { status: 503 }));
	for (const [name, expected] of Object.entries({
		steam: { configured: false },
		music: { connected: false, recentTrack: null, tracks: [] },
		"ai-usage": { configured: false, data: null },
	})) {
		assert.ok(isFeed(name));
		const { GET } = await import(`../../src/pages/api/${name}.json.ts`);
		const response = await GET({ locals: {} });
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), expected);
	}
	assert.equal(fetch.mock.callCount(), 0);
	assert.equal(isFeed("constructor"), false);

	const { GET } = await import("../../src/pages/api/steam.json.ts");
	const error = await GET({ locals: { runtime: { env: { STEAM_API_KEY: "other-account" } } } });
	assert.equal(error.status, 502);
	assert.equal(error.headers.get("Cache-Control"), "no-store");
	assert.equal((await error.json()).configured, true);
});
