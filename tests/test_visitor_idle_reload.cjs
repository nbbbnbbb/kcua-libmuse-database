const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const readPage = (file) => readFileSync(path.join(__dirname, "..", "web", file), "utf8");
const source = readPage("visit-idle-reload.js");
const idleTime = 5 * 60 * 1000;
const repeatTime = 15 * 60 * 1000;
const retryDelay = 60 * 1000;

function openVisitorPage({
  search = "", navigationType = "navigate", storage = new Map(),
  fetchPage = async () => ({ok: true}),
} = {}) {
  let now = 0;
  let timer;
  let reloads = 0;
  const requests = [];
  const window = new EventTarget();
  const document = new EventTarget();
  document.hidden = false;
  const pathname = "/visit.html";
  const href = `https://example.com${pathname}${search}#q=art`;
  vm.runInNewContext(source, {
    window, document, URLSearchParams, AbortSignal,
    location: {pathname, search, href, reload() { reloads++; }},
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    performance: {
      now: () => now,
      getEntriesByType: () => [{type: navigationType}],
    },
    fetch(url, options) {
      requests.push({url, cache: options.cache});
      return fetchPage();
    },
    setTimeout(callback, delay) {
      assert.equal(timer, undefined);
      timer = {callback, time: now + delay};
      return timer;
    },
    clearTimeout(scheduled) {
      assert.equal(scheduled, timer);
      timer = undefined;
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
    assert.match(readPage(file), /<script src="\.\/visit-idle-reload\.js\?v=2" defer><\/script>/);
  }
  assert.doesNotMatch(readPage("visit-admin.html"), /visit-idle-reload\.js/);
  assert.equal(openVisitorPage({search: "?preview=1"}).nextCheck, undefined);
});

test("visitor input postpones reloading the current URL for another five minutes", async () => {
  for (const type of ["pointerdown", "pointermove", "wheel", "touchmove", "keydown", "input"]) {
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

test("the first automatic reload takes five minutes and consecutive reloads take fifteen", async () => {
  const storage = new Map();
  const initial = openVisitorPage({storage});
  await initial.checkAt(idleTime);
  assert.equal(initial.reloads, 1);

  for (let reload = 0; reload < 2; reload++) {
    const next = openVisitorPage({storage, navigationType: "reload"});
    next.activity("pageshow");
    next.activity("scroll");
    assert.equal(next.nextCheck, repeatTime);
    await next.checkAt(repeatTime);
    assert.equal(next.reloads, 1);
  }
});

test("visitor input during the fifteen minute period starts a fresh five minute period", async () => {
  const storage = new Map();
  await openVisitorPage({storage}).checkAt(idleTime);
  const next = openVisitorPage({storage, navigationType: "reload"});
  assert.equal(next.nextCheck, repeatTime);
  next.advanceTo(retryDelay);
  next.activity("wheel");
  await next.checkAt(retryDelay + idleTime);
  assert.equal(next.reloads, 1);
});

test("opening a visitor page again or manually reloading starts a five minute period", async () => {
  const storage = new Map();
  await openVisitorPage({storage}).checkAt(idleTime);
  assert.equal(openVisitorPage({storage}).nextCheck, idleTime);
  assert.equal(openVisitorPage({storage, navigationType: "reload"}).nextCheck, idleTime);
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
