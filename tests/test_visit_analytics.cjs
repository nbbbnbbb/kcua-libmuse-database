const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {createHmac, randomUUID, timingSafeEqual} = require("node:crypto");
const vm = require("node:vm");

function source(file) {
  return readFileSync(require("node:path").join(__dirname, "../server", file), "utf8")
    .replace(/^import .*;\r?$/gm, "").replace(/^export default .*$/gm, "").replace(/^export /gm, "");
}

const runtime = {createHmac, timingSafeEqual, Buffer, Response, TextDecoder, URL, URLSearchParams};
const now = Date.parse("2026-12-12T23:55:00Z");
const api = vm.runInNewContext(source("visit-analytics.js") + source("api/visit-events.js") +
  "\n({normalizeVisitEvents, normalizeVisitReport, readVisitReport, verifyStation, visitStationLinks, visitEventsAPI, visitSiteOrigin})",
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

test("collector verifies origin, registration and payload size before opening Neon", async () => {
  const writes = [];
  const collection = api.visitEventsAPI(() => async (sql, ...params) => { writes.push({sql: sql.join("?"), params}); },
    {VISIT_SETTINGS_ADMIN_TOKEN: secret});
  const url = "https://example.test/api/visit-events";
  const request = (token, requestOrigin = origin, options = {}) => new Request(url, {method: "POST",
    headers: {Origin: requestOrigin, "Content-Type": "application/json"},
    body: JSON.stringify({version: 1, token, events: [event("search", {query: "discard me"})]}), ...options});
  assert.equal((await collection.fetch(new Request(url, {method: "OPTIONS", headers: {Origin: origin}}))).status, 204);
  assert.equal((await collection.fetch(request(first, "https://other.test"))).status, 403);
  assert.equal((await collection.fetch(request("off"))).status, 401);
  assert.equal((await collection.fetch(request(first, origin, {body: "a".repeat(33000)}))).status, 413);
  assert.equal(writes.length, 0);
  assert.equal((await collection.fetch(request(second))).status, 204);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.equal(writes[0].params[1], 2);
  assert.equal(JSON.parse(writes[0].params[2])[0].details.query, undefined);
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
});
