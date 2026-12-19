// Tells IndexNow engines (Bing, Yandex, Seznam, Naver and others) which skipwait.me URLs to re-crawl.
// The key is public by design: it must be served at /<key>.txt, which client/public already does.
// Usage: node scripts/indexnowPing.mjs            (reads the live sitemap, posts it)
//        node scripts/indexnowPing.mjs --dry-run  (prints the payload, sends nothing)
export const HOST = "skipwait.me";
export const KEY = "0e8c7e19d56c46c84045f35ee7b88e27";
export const ENDPOINT = "https://api.indexnow.org/IndexNow";

export function sitemapUrls(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)]
    .map(m => m[1])
    .filter(u => new URL(u).hostname === HOST);
}

export function buildPayload(urls) {
  return { host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: [...new Set(urls)].slice(0, 10000) };
}

async function main() {
  const dry = process.argv.includes("--dry-run");
  const res = await fetch(`https://${HOST}/sitemap.xml`);
  if (!res.ok) throw new Error(`sitemap ${res.status}`);
  const payload = buildPayload(sitemapUrls(await res.text()));
  if (payload.urlList.length === 0) throw new Error("sitemap listed no urls");
  if (dry) { console.log(JSON.stringify(payload, null, 2)); return; }
  const r = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(payload) });
  console.log(`IndexNow ${r.status} for ${payload.urlList.length} urls`);
  if (r.status !== 200 && r.status !== 202) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
