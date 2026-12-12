const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const origin = "https://nbbbnbbb.github.io";
const adminKey = "a".repeat(48);
const visitAdminKey = "c".repeat(48);
const settings = {
  ...JSON.parse(readFileSync(path.join(root, "web", "visit-config.json"), "utf8")).settings,
  timelineExhibitBorderColor: "#2288cc",
  timelineExhibitBorderWidth: 7,
};

function loadAPI(name, globals) {
  const code = readFileSync(path.join(root, "server", "api", name + ".js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace(/^export function /gm, "function ")
    .replace(/^export default .*$/gm, "");
  return vm.runInNewContext(code + `\n${name === "visit-settings" ? "visitSettingsAPI" : "authorizeGalleryAdmin"};`,
    {...crypto, Buffer, Response, URL, ...globals});
}

test("visitor publishing issues a temporary credential that can only update visitor settings", async () => {
  let now = Date.UTC(2026, 11, 12);
  let row;
  const registeredBrowsers = new Set();
  const connect = () => async (parts, ...params) => {
    const statement = parts.join("?");
    if (statement.includes("visit_browser_credentials")) {
      if (statement.includes("INSERT")) registeredBrowsers.add(params[0]);
      if (statement.includes("DELETE")) registeredBrowsers.delete(params[0]);
      return registeredBrowsers.has(params[0]) ? [{}] : [];
    }
    if (statement.includes("SELECT")) return row ? [row] : [];
    if ((row && params[1] !== row.revision) || (!row && params.length !== 1)) return [];
    row = {settings: JSON.parse(params[0]), revision: (row?.revision ?? 0) + 1};
    return [row];
  };
  const authorizeGalleryAdmin = loadAPI("gallery-defaults");
  const visitSettingsAPI = loadAPI("visit-settings", {neon: connect, Date: {now: () => now}, authorizeGalleryAdmin});
  let live = visitSettingsAPI(connect, {GALLERY_DEFAULTS_ADMIN_TOKEN: adminKey});
  const request = (method, key, revision, requestOrigin = origin, body) => new Request("https://example.test/api/visit-settings", {
    method,
    headers: {Origin: requestOrigin, Authorization: `Bearer ${key}`, "Content-Type": "application/json"},
    body: method === "PUT" ? JSON.stringify({version: 1, settings, revision, requestSession: true}) : body,
  });
  const put = (key, revision, requestOrigin) => live.fetch(request("PUT", key, revision, requestOrigin));

  assert.equal((await put("", 0)).status, 403);
  assert.equal((await live.fetch(request("POST", adminKey))).status, 200);
  const first = await put(adminKey, 0);
  assert.equal(first.status, 200);
  const {session, revision} = await first.json();
  assert.equal(revision, 1);
  assert.equal(session.expiresAt, now + 30 * 24 * 60 * 60 * 1000);
  assert.ok(!session.token.includes(adminKey));

  live = visitSettingsAPI(connect, {GALLERY_DEFAULTS_ADMIN_TOKEN: adminKey, VISIT_SETTINGS_ADMIN_TOKEN: visitAdminKey});
  assert.equal((await live.fetch(request("POST", adminKey))).status, 200);
  assert.equal((await live.fetch(request("POST", visitAdminKey))).status, 200);
  assert.equal(authorizeGalleryAdmin(request("PUT", visitAdminKey, revision), adminKey), false);

  assert.equal(authorizeGalleryAdmin(request("PUT", session.token, revision), adminKey), false);
  assert.equal((await live.fetch(request("POST", session.token))).status, 403);
  assert.equal((await put(session.token, revision, "https://example.test")).status, 403);
  const tampered = session.token.replace(/.$/, char => char === "A" ? "B" : "A");
  assert.equal((await put(tampered, revision)).status, 403);
  const rotated = visitSettingsAPI(connect, {GALLERY_DEFAULTS_ADMIN_TOKEN: "b".repeat(48)});
  assert.equal((await rotated.fetch(request("PUT", session.token, revision))).status, 403);

  const second = await put(session.token, revision);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).session, undefined);
  assert.equal((await put(session.token, revision)).status, 409);
  now = session.expiresAt;
  assert.equal((await put(session.token, 2)).status, 403);
  const published = await (await live.fetch(request("GET", ""))).json();
  assert.equal(published.revision, 2);
  assert.equal(published.browserSessionAvailable, true);
  assert.equal(published.browserRegistrationAvailable, true);
  assert.equal(published.timelineExhibitBorderAvailable, true);
  assert.equal(published.settings.timelineExhibitBorderColor, settings.timelineExhibitBorderColor);
  assert.equal(published.settings.timelineExhibitBorderWidth, settings.timelineExhibitBorderWidth);
  assert.equal(published.session, undefined);

  const visitorOnly = visitSettingsAPI(connect, {VISIT_SETTINGS_ADMIN_TOKEN: visitAdminKey});
  assert.equal((await visitorOnly.fetch(request("POST", adminKey))).status, 403);

  const launch = await visitorOnly.fetch(request("POST", visitAdminKey));
  assert.equal(launch.status, 200);
  const {launchToken} = await launch.json();
  assert.match(launchToken, /^visit-launch-v1\./);
  assert.equal((await visitorOnly.fetch(request("PUT", launchToken, 2))).status, 403);
  assert.equal((await visitorOnly.fetch(request("POST", launchToken, undefined, "https://example.test"))).status, 403);
  const handoff = await visitorOnly.fetch(request("POST", launchToken));
  assert.equal(handoff.status, 200);
  const {session: browserSession} = await handoff.json();
  assert.equal(row.revision, 2);
  assert.equal((await visitorOnly.fetch(request("POST", browserSession.token))).status, 403);
  assert.equal((await visitorOnly.fetch(request("PUT", browserSession.token, 2))).status, 200);
  now += 120_000;
  assert.equal((await visitorOnly.fetch(request("POST", launchToken))).status, 403);

  const rememberBody = JSON.stringify({rememberBrowser: true});
  assert.equal((await visitorOnly.fetch(request("POST", "", undefined, origin, rememberBody))).status, 403);
  const registration = await visitorOnly.fetch(request("POST", browserSession.token, undefined, origin, rememberBody));
  assert.equal(registration.status, 200);
  const {session: registeredBrowser} = await registration.json();
  assert.match(registeredBrowser.token, /^visit-browser-v1\./);
  assert.match([...registeredBrowsers][0], /^[a-f0-9]{64}$/);
  assert.equal(row.revision, 3);
  now = browserSession.expiresAt + 365 * 24 * 60 * 60 * 1000;
  assert.equal((await visitorOnly.fetch(request("PUT", browserSession.token, 3))).status, 403);
  assert.equal((await visitorOnly.fetch(request("PUT", registeredBrowser.token, 3))).status, 200);
  assert.equal((await rotated.fetch(request("PUT", registeredBrowser.token, 4))).status, 403);
  assert.equal((await visitorOnly.fetch(request("DELETE", registeredBrowser.token, undefined, "https://example.test"))).status, 403);
  assert.equal((await visitorOnly.fetch(request("DELETE", registeredBrowser.token))).status, 200);
  assert.equal((await visitorOnly.fetch(request("PUT", registeredBrowser.token, 4))).status, 403);
  assert.equal(row.revision, 4);
});
