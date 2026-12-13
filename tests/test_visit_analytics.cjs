const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {createHmac, randomUUID, timingSafeEqual} = require("node:crypto");
const {BlockList, isIP} = require("node:net");
const vm = require("node:vm");

function source(file) {
  return readFileSync(require("node:path").join(__dirname, "../server", file), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace(/^export default .*$/gm, "").replace(/^export /gm, "");
}

const runtime = {createHmac, timingSafeEqual, BlockList, isIP, Buffer, Response, TextDecoder, URL, URLSearchParams};
const now = Date.parse("2026-12-12T23:55:00Z");
const api = vm.runInNewContext(source("visit-analytics.js") + source("api/visit-events.js") +
  "\n({normalizeVisitEvents, normalizeVisitReport, visitCampusAccess, visitNetworkHint, verifyStation, visitStationLinks, visitEventsAPI, visitSiteOrigin})",
  {...runtime, Date: class extends Date { static now() { return now; } }, console});
const secret = "test-only-signing-secret".repeat(2);
const [first, second, third] = api.visitStationLinks(secret).stations.map(({url}) => new URLSearchParams(new URL(url).hash.slice(1)).get("station"));
const origin = api.visitSiteOrigin;
const session = randomUUID();

function event(kind, details = {}, cell = null, at = now) {
  return {id: randomUUID(), session, at, kind, page: "timeline", details, cell};
}

test("station links distinguish the three browsers and invalid tokens cannot claim those stations", () => {
  assert.deepEqual([first, second, third].map(token => api.verifyStation(token, secret)), [1, 2, 3]);
  assert.equal(api.verifyStation(first.replace(/^1/, "2"), secret), null);
  assert.equal(api.verifyStation(first, "wrong".repeat(10)), null);
});

test("visitor events keep catalog data and click cells while dropping search text and invalid events", () => {
  const click = {x: 11, y: 7, layout: "portrait", layer: "page", input: "touch", clientX: 3000};
  const batch = [event("search", {query: "discard me"}), event("work", {work: "001234", title: "絵手本", period: 1915}, click),
    event("work", {work: "x", title: "invalid"}), event("tap", {}, {...click, x: 12}), event("view", {}, null, now + 20 * 60000)];
  const normalized = JSON.parse(JSON.stringify(api.normalizeVisitEvents(batch, now)));
  assert.equal(normalized.length, 2);
  assert.deepEqual(normalized[0].details, {});
  assert.equal(normalized[1].details.work, "001234");
  assert.deepEqual(normalized[1].cell, {x: 11, y: 7, layout: "portrait", layer: "page", input: "touch"});
  assert.equal(api.normalizeVisitEvents(Array(41).fill(batch[0]), now), null);
});

test("visible-time slices are bounded, distinguish a work from a page, and cannot add click heat", () => {
  const sample = {x:1,y:1,layout:"landscape",layer:"page",input:"mouse"};
  const normalized = JSON.parse(JSON.stringify(api.normalizeVisitEvents([
    event("dwell", {ms:15000}), event("dwell", {ms:7010,work:"001234",title:"ignored"}, sample),
    event("dwell", {ms:30001}), event("dwell", {ms:0}), event("dwell", {ms:1000,work:"invalid"}),
  ], now)));
  assert.equal(normalized.length, 2);
  assert.deepEqual(normalized[0].details, {ms:15000});
  assert.deepEqual(normalized[1].details, {ms:7010,work:"001234"});
  assert.equal(normalized[1].cell, null);
  const closed = api.normalizeVisitEvents([event("close", {work:"001234",seconds:340}),
    event("close", {work:"001234",seconds:340,visible:true})], now);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].details.visible, true);
});

test("collector verifies origin, registration and payload size before opening Neon", async () => {
  const writes = [];
  const collection = api.visitEventsAPI(() => async (sql, ...params) => {
    writes.push({sql: sql.join("?"), params});
    return [{allowed: true}];
  },
    {VISIT_SETTINGS_ADMIN_TOKEN: secret});
  const url = "https://example.test/api/visit-events";
  const request = (token, requestOrigin = origin, options = {}) => new Request(url, {method: "POST",
    headers: {Origin: requestOrigin, "Content-Type": "application/json", "X-Vercel-Forwarded-For": "202.252.197.10"},
    body: JSON.stringify({version: 1, token, events: [event("search", {query: "discard me"})]}), ...options});
  assert.equal((await collection.fetch(new Request(url, {method: "OPTIONS", headers: {Origin: origin}}))).status, 204);
  assert.equal((await collection.fetch(request(first, "https://other.test"))).status, 403);
  assert.equal((await collection.fetch(request("off"))).status, 401);
  assert.equal((await collection.fetch(request(first, origin, {body: "a".repeat(33000)}))).status, 413);
  assert.equal(writes.length, 0);
  assert.equal((await collection.fetch(request(second))).status, 204);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.equal(writes[0].params[6], 2);
  assert.equal(JSON.parse(writes[0].params.at(-1))[0].details.query, undefined);
});

test("only verified campus connections can register automatically or write events, including with a manual link", async () => {
  const writes = [];
  let allowed = true;
  const collection = api.visitEventsAPI(() => async (sql, ...params) => {
    writes.push(params);
    return [{allowed}];
  }, {VISIT_SETTINGS_ADMIN_TOKEN: secret});
  const url = "https://example.test/api/visit-events";
  const headers = address => ({Origin: origin, "X-Vercel-Forwarded-For": address, "X-Forwarded-For": "202.252.197.22", "Content-Type": "application/json"});
  const devices = [randomUUID(), randomUUID(), randomUUID()];
  const post = (address, data) => collection.fetch(new Request(url, {method: "POST", headers: headers(address),
    body: JSON.stringify({version: 2, events: [event("view")], ...data})}));
  assert.equal((await collection.fetch(new Request(url, {headers: headers("202.252.197.99")}))).status, 204);
  assert.equal((await collection.fetch(new Request(url, {headers: headers("202.252.198.5")}))).status, 403);
  assert.equal((await post("203.0.113.1", {device: devices[0]})).status, 403);
  assert.equal((await post("202.11.124.1", {token: first})).status, 403);
  assert.equal((await post("202.252.197.99, 202.252.197.22", {device: devices[0]})).status, 403);
  assert.equal(writes.length, 0);
  for (const device of devices) assert.equal((await post("202.252.197.99", {device})).status, 204);
  assert.deepEqual(writes.map(params => params[7]), devices);
  assert.equal(new Set(writes.map(params => params[8])).size, 1);
  assert.equal(writes.some(params => params.includes("202.252.197.99")), false);
  allowed = false;
  assert.equal((await post("202.252.197.99", {device: devices[0]})).status, 429);
});

test("campus allowlist handles mapped IPv4, optional confirmed IPv6, and malformed lists", () => {
  const campus = api.visitCampusAccess();
  assert.equal(campus("::ffff:202.252.197.22"), true);
  assert.equal(campus("202.252.196.255"), false);
  assert.equal(campus("2001:db8::a"), false);
  assert.equal(api.visitCampusAccess("202.252.197.0/24, invalid")("202.252.197.22"), false);
  assert.equal(api.visitCampusAccess("2001:db8:cafe::/48")("2001:db8:cafe:1::5"), true);
  assert.equal(api.visitNetworkHint("2001:db8:cafe:1::5", secret), api.visitNetworkHint("2001:db8:cafe:1::8", secret));
  assert.equal(api.visitNetworkHint("::ffff:caFC:c516", secret), api.visitNetworkHint("202.252.197.22", secret));
});

test("report dates use Japan time and reject invalid station, date, slot, location and cursor", () => {
  const normalize = query => api.normalizeVisitReport(new URLSearchParams(query), now);
  assert.equal(normalize("").end, "2026-12-13");
  assert.equal(normalize("").start, "2026-12-07");
  for (const query of ["start=2026-02-30", "end=2026-12-14", "start=2026-11-01", "station=4", "slot=2:24", "position=12:0", "cursor=2026-12-01"]) {
    assert.equal(normalize(query), null, query);
  }
  const cursor = `${new Date(now).toISOString()},${randomUUID()}`;
  const filter = normalize(`station=3&slot=7:08&session=${session}&position=11:7&cursor=${encodeURIComponent(cursor)}`);
  assert.equal(filter.station, 3);
  assert.equal(filter.hour, 8);
  assert.equal(filter.y, 7);
  assert.equal(filter.cursorAt, new Date(now).toISOString());
  assert.equal(normalize("station=auto").automaticOnly, true);
  assert.equal(normalize(`device=${session}&network=1111111111111111`).device, session);
  assert.equal(normalize("network=202.252.197.22"), null);
  assert.equal(normalize("full=1").wholeSession, false);
  assert.equal(normalize(`session=${session}&full=1`).wholeSession, true);
  assert.equal(normalize("sessionPage=2").sessionPage, 2);
  assert.equal(normalize("sessionPage=0"), null);
});
