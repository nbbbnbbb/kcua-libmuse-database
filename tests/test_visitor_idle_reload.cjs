const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const readPage = (file) => readFileSync(path.join(__dirname, "..", "web", file), "utf8");
const source = readPage("visit-idle-reload.js");
const idleTime = 15 * 60 * 1000;
const retryDelay = 60 * 1000;

function openVisitorPage({search = "", fetchPage = async () => ({ok: true})} = {}) {
  let now = 0;
  let timer;
  let reloads = 0;
  const requests = [];
  const window = new EventTarget();
  const document = new EventTarget();
  document.hidden = false;
  const href = `https://example.com/visit.html${search}#q=art`;
  vm.runInNewContext(source, {
    window, document, URLSearchParams, AbortSignal,
    location: {search, href, reload() { reloads++; }},
    performance: {now: () => now},
    fetch(url, options) {
      requests.push({url, cache: options.cache});
      return fetchPage();
    },
    setTimeout(callback, delay) {
      assert.equal(timer, undefined);
      timer = {callback, time: now + delay};
    },
  });
  return {
    href, requests,
    get reloads() { return reloads; },
    activity(type) { window.dispatchEvent(new Event(type)); },
    setHidden(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    advanceTo(time) {
      assert.ok(time >= now && (!timer || time <= timer.time));
      now = time;
    },
    checkAt(time) {
      assert.equal(timer?.time, time);
      now = time;
      const {callback} = timer;
      timer = undefined;
      return callback();
    },
    get nextCheck() { return timer?.time; },
  };
}

test("visitor pages load the idle refresh script and the settings page omits it", () => {
  for (const file of ["visit.html", "visit-timeline.html", "visit-exhibition.html"]) {
    assert.match(readPage(file), /<script src="\.\/visit-idle-reload\.js\?v=1" defer><\/script>/);
  }
  assert.doesNotMatch(readPage("visit-admin.html"), /visit-idle-reload\.js/);
  assert.equal(openVisitorPage({search: "?preview=1"}).nextCheck, undefined);
});

test("visitor input postpones reloading the current URL for another 15 minutes", async () => {
  for (const type of ["pointerdown", "pointermove", "wheel", "scroll", "keydown", "input"]) {
    const page = openVisitorPage();
    page.advanceTo(idleTime - 1);
    page.activity(type);
    await page.checkAt(idleTime);
    assert.equal(page.requests.length, 0, type);
    assert.equal(page.reloads, 0, type);

    await page.checkAt(2 * idleTime - 1);
    assert.deepEqual(page.requests, [{url: page.href, cache: "no-cache"}]);
    assert.equal(page.reloads, 1, type);
  }
});

test("visitor page keeps its display when offline or receiving an error and retries", async () => {
  let attempts = 0;
  const page = openVisitorPage({fetchPage: async () => {
    attempts++;
    if (attempts === 1) throw new Error("Offline");
    return {ok: attempts === 3};
  }});
  await page.checkAt(idleTime);
  await page.checkAt(idleTime + retryDelay);
  assert.equal(page.reloads, 0);
  await page.checkAt(idleTime + 2 * retryDelay);
  assert.equal(page.reloads, 1);
});

test("visitor page rechecks activity after its network request", async () => {
  let finishRequest;
  const page = openVisitorPage({fetchPage: () => new Promise((resolve) => { finishRequest = resolve; })});
  const pending = page.checkAt(idleTime);
  page.advanceTo(idleTime + 1);
  page.activity("pointerdown");
  finishRequest({ok: true});
  await pending;
  assert.equal(page.reloads, 0);
});

test("visitor page waits for the tab to be visible and idle again", async () => {
  const page = openVisitorPage();
  page.setHidden(true);
  await page.checkAt(idleTime);
  assert.equal(page.requests.length, 0);

  page.advanceTo(idleTime + 1);
  page.setHidden(false);
  await page.checkAt(idleTime + retryDelay);
  assert.equal(page.requests.length, 0);
  await page.checkAt(2 * idleTime + 1);
  assert.equal(page.reloads, 1);
});
