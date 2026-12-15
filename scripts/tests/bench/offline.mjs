// Fixed feed data for the HTML benchmark. Block every other network request.
const github = Array.from({ length: 365 }, (_, i) => {
  const date = new Date(Date.UTC(2025, 11, 16 + i)).toISOString().slice(0, 10);
  return `<td data-date="${date}" data-level="${i % 5}" id="day-${i}"></td><tool-tip for="day-${i}">${i % 5} contributions</tool-tip>`;
}).join("");
const rss = "<rss><channel>" + Array.from({ length: 6 }, (_, i) =>
  `<item><title>看过电影 ${i}</title><link>https://movie.douban.com/subject/${i}/</link>` +
  `<pubDate>Tue, 15 Dec 2026 02:26:00 GMT</pubDate><description><![CDATA[<img src="https://img1.doubanio.com/view/poster/${i}.jpg" />` +
  "<p>推荐: 力荐</p><p>备注: A short review.</p>]]></description></item>"
).join("") + "</channel></rss>";

globalThis.fetch = async input => {
  const url = String(input?.url || input);
  if (url.includes("github.com/users/")) return new Response(github);
  if (url.includes("douban.com/feed/")) return new Response(rss);
  throw new Error("Offline test");
};
globalThis.caches = {};
