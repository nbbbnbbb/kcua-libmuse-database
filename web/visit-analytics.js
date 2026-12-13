"use strict";

(async () => {
  const endpoint = "https://kcua-libmuse-catalog.vercel.app/api/visit-events";
  const pages = {"visit.html": "gallery", "visit-timeline.html": "timeline", "visit-exhibition.html": "exhibition"};
  const page = pages[location.pathname.split("/").at(-1)];
  if (!page || location.origin !== "https://nbbbnbbb.github.io" ||
      !location.pathname.startsWith("/kcua-libmuse-database/") || new URLSearchParams(location.search).get("preview") === "1") return;

  const stationKey = "kcua-visit-analytics-station";
  const deviceKey = "kcua-visit-analytics-device";
  const optOutKey = "kcua-visit-analytics-opt-out";
  const tabKey = "kcua-visit-analytics-session";
  const idleKey = "kcua-visit-timeline-reset";
  const idleMs = 5 * 60000;
  const dwellIntervalMs = 15000;
  const queueLimit = 800;
  const stationPattern = /^[1-3]\.[A-Za-z0-9_-]{43}$/;
  const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const isEnrollment = value => ["off", "auto"].includes(value) || stationPattern.test(value ?? "");
  window.addEventListener("hashchange", () => {
    const value = new URLSearchParams(location.hash.slice(1)).get("station");
    if (isEnrollment(value)) location.reload();
  });
  const fragment = new URLSearchParams(location.hash.slice(1));
  const enrollment = fragment.get("station");
  const openedAt = Date.now();
  if (isEnrollment(enrollment)) {
    fragment.delete("station");
    history.replaceState(history.state, "", location.pathname + location.search + (fragment.size ? `#${fragment}` : ""));
  }

  function showStationNotice(message) {
    const notice = document.createElement("p");
    notice.className = "visit-analytics-notice";
    notice.textContent = message;
    document.querySelector("footer")?.append(notice);
    return notice;
  }

  function noticeLink(message, next, label) {
    const notice = showStationNotice(message);
    const params = new URLSearchParams(location.hash.slice(1));
    params.set("station", next);
    const link = document.createElement("a");
    link.href = `#${params}`;
    link.textContent = label;
    notice.append(" · ", link);
  }

  let storage, tab, token, device, session, automatic = false, firstDetection = false;
  try {
    storage = window.localStorage;
    tab = window.sessionStorage;
    automatic = tab.getItem(idleKey) === location.pathname + location.search &&
      performance.getEntriesByType("navigation")[0]?.type === "reload";
    if (enrollment === "off") {
      storage.setItem(optOutKey, "1");
      storage.removeItem(stationKey);
      tab.removeItem(tabKey);
    }
    if (storage.getItem(optOutKey) && enrollment !== "auto" && !stationPattern.test(enrollment ?? "")) {
      noticeLink("このブラウザーの閲覧記録は停止中です", "auto", "記録を再開");
      return;
    }
    const eligible = await fetch(endpoint, {credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000)});
    if (eligible.status !== 204) return;
    if (isEnrollment(enrollment)) {
      storage.removeItem(optOutKey);
      if (enrollment === "auto") storage.removeItem(stationKey);
      else storage.setItem(stationKey, enrollment);
      tab.removeItem(tabKey);
    }
    const storedToken = storage.getItem(stationKey);
    token = stationPattern.test(storedToken ?? "") ? storedToken : null;
    if (!token) {
      device = storage.getItem(deviceKey);
      if (!uuidPattern.test(device ?? "")) {
        device = crypto.randomUUID();
        storage.setItem(deviceKey, device);
        firstDetection = true;
      }
    }
    try { session = JSON.parse(tab.getItem(tabKey)); } catch { /* A new session is created below. */ }
  } catch { return; }

  const identity = token ? token[0] : device;
  const queuePrefix = `kcua-visit-analytics-event:${identity}:`;
  const browserLabel = token ? `会場端末 ${identity}` : `ブラウザー ${device.slice(0, 8).toUpperCase()}`;
  noticeLink(`${browserLabel} · 大学ネットワークでの閲覧操作を記録しています`, "off", "記録を停止");

  const pending = new Map();
  const handled = new WeakSet();
  const locations = new WeakMap();
  let sending = false, flushAfterRequest = false, sendTimer, retryAt = 0, retryDelay = 0;
  let detail, seen = false, rejected = false, dwellStart = null;

  function stillRegistered() {
    try {
      if (rejected || storage.getItem(optOutKey)) return false;
      return token ? storage.getItem(stationKey) === token :
        !stationPattern.test(storage.getItem(stationKey) ?? "") && storage.getItem(deviceKey) === device;
    } catch { return false; }
  }

  function markActivity(at) {
    if (session?.identity !== identity || !(at - session.last < idleMs && at >= session.last)) {
      checkpoint(at, true);
      session = {id: crypto.randomUUID(), identity, last: at};
      if (detail) detail.ms = 0;
      seen = false;
    }
    session.last = at;
  }

  function record(kind, details, cell, at) {
    at = Math.max(at, (session.recordedAt ?? 0) + 1);
    session.recordedAt = at;
    try { tab.setItem(tabKey, JSON.stringify(session)); } catch { /* Keep the session in this page. */ }
    const event = {id: crypto.randomUUID(), session: session.id, page, kind, at, details, cell};
    const key = queuePrefix + event.id;
    try { storage.setItem(key, JSON.stringify(event)); } catch {
      if (pending.size >= queueLimit) pending.delete(pending.keys().next().value);
      pending.set(key, event);
    }
    if (!sendTimer) {
      sendTimer = setTimeout(() => { sendTimer = undefined; send(); }, 2500);
    }
  }

  // Save disjoint slices so a tab close or failed final request loses at most the latest checkpoint.
  function checkpoint(at = Date.now(), stop = false) {
    if (dwellStart === null) return;
    const deadline = session.last + idleMs;
    const end = Math.min(at, deadline);
    const ms = Math.min(dwellIntervalMs * 2, end - dwellStart);
    dwellStart = stop || at >= deadline ? null : at;
    if (ms > 0 && stillRegistered()) {
      if (detail) detail.ms += ms;
      record("dwell", {ms, ...(detail && {work: detail.work})}, null, end);
    }
  }

  function track(kind, details = {}, event = undefined, at = Date.now()) {
    if ((event && !event.isTrusted) || !stillRegistered() || document.hidden) return;
    markActivity(at);
    if (dwellStart === null) dwellStart = at;
    if (!seen) {
      seen = true;
      record("view", {}, null, at);
    }
    if (kind === "view") return;
    if (kind === "work") {
      checkpoint(at);
      detail = {work: details.work, ms: 0};
    }
    if (event) handled.add(event);
    const cell = event ? locations.get(event) ?? null : null;
    record(kind, details, cell, at);
  }

  function discard(key) {
    pending.delete(key);
    try { storage.removeItem(key); } catch { /* Persistent storage may be unavailable. */ }
  }

  function getQueue() {
    const events = new Map(pending);
    try {
      const keys = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(queuePrefix)) keys.push(key);
      }
      for (const key of keys) {
        const value = storage.getItem(key);
        if (!value) continue;
        try {
          const event = JSON.parse(value);
          if (event && Number.isFinite(event.at)) events.set(key, event);
          else discard(key);
        } catch { discard(key); }
      }
    } catch { /* Send events buffered in this page if storage cannot be read. */ }
    const sorted = [...events].sort(([, a], [, b]) => a.at - b.at);
    for (const [key] of sorted.slice(0, Math.max(0, sorted.length - queueLimit))) discard(key);
    return sorted.slice(-queueLimit).slice(0, 40);
  }

  async function send(keepalive = false) {
    if (sending) {
      if (keepalive) flushAfterRequest = true;
      return;
    }
    if (!stillRegistered()) return;
    const batch = getQueue();
    if (!batch.length || !navigator.onLine || Date.now() < retryAt) return;
    sending = true;
    try {
      const response = await fetch(endpoint, {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({version: 2, token, device, events: batch.map(([, data]) => data)}),
        credentials: "omit", redirect: "error", keepalive, signal: AbortSignal.timeout(15000)});
      if (response.status === 401) {
        rejected = true;
        showStationNotice("端末の登録を確認できませんでした。管理画面のリンクで登録し直してください。");
        return;
      }
      if (response.status === 403) {
        rejected = true;
        for (const [key] of batch) discard(key);
        document.querySelector(".visit-analytics-notice")?.remove();
        return;
      }
      if (!response.ok) throw Error("送信に失敗しました。");
      for (const [key] of batch) discard(key);
      retryDelay = retryAt = 0;
    } catch {
      retryDelay = Math.min(60000, retryDelay ? retryDelay * 2 : 5000);
      retryAt = Date.now() + retryDelay;
    } finally {
      sending = false;
      if (flushAfterRequest) {
        flushAfterRequest = false;
        send(true);
      }
    }
    if (batch.length === 40 && !keepalive && !retryDelay) send();
  }

  function readPeriod(target) {
    const id = target?.closest?.(".timeline-period")?.id;
    if (id === "period-undated") return "undated";
    if (id?.startsWith("period-")) return Number(id.slice(7));
    const current = document.querySelector("#years [aria-current=true]");
    if (current) return Number(current.textContent);
    if (document.querySelector("#undated[aria-pressed=true]")) return "undated";
  }

  function recordClick(event) {
    if (!event.isTrusted) return;
    const target = event.target;
    if (event.detail && innerWidth && innerHeight) {
      const pointer = ["mouse", "touch", "pen"].includes(event.pointerType) ? event.pointerType :
        event.sourceCapabilities?.firesTouchEvents ? "touch" : "pointer";
      locations.set(event, {x: Math.max(0, Math.min(11, Math.floor(event.clientX / innerWidth * 12))),
        y: Math.max(0, Math.min(7, Math.floor(event.clientY / innerHeight * 8))),
        layout: innerWidth >= innerHeight ? "landscape" : "portrait", layer: document.querySelector("#detail[open]") ? "detail" : "page", input: pointer});
    }
    const link = target.closest("a[href]");
    if (link) {
      const url = new URL(link.href, location.href);
      const destination = url.origin === location.origin && pages[url.pathname.split("/").at(-1)];
      if (destination) return track("nav", {value: destination}, event);
      const route = target.closest(".event-detail") ? "history-source" : url.hostname === "libmuse.kcua.ac.jp" ? "museum" :
        url.hostname === "gallery.kcua.ac.jp" ? "exhibit-info" : null;
      if (route) return track("control", {value: route, period: readPeriod(target)}, event);
    }
    const button = target.closest("[data-visit-control]");
    if (button) {
      const state = button.getAttribute("aria-expanded") ?? button.getAttribute("aria-pressed");
      const selected = state !== null ? state !== "true" : button.matches("summary") ? !button.parentElement.open : undefined;
      return track("control", {value: button.dataset.visitControl, period: readPeriod(target), selected}, event);
    }
    const historyEvent = target.closest(".event-button");
    if (historyEvent) return track("history", {title: historyEvent.querySelector("strong").textContent.slice(0, 160),
      selected: !historyEvent.parentElement.open, period: readPeriod(historyEvent)}, event);
    if (locations.has(event)) setTimeout(() => {
      if (!handled.has(event)) track("tap", {}, event);
    }, 0);
  }

  // Combine consecutive user-driven scroll frames. Layout jumps and auto-scrolling galleries are excluded.
  let scrollTarget, scrollStart, scrollEnd, scrollAt = 0, scrollTimer, middleDrag, lastScrollRecord = 0;
  function armScroll(event) {
    if (!event.isTrusted || !stillRegistered()) return;
    const target = event.target.closest?.("#detail, .timeline-gallery, #years") ?? document.scrollingElement;
    if (!target) return;
    if (target !== scrollTarget || Date.now() > scrollAt) {
      finishScroll();
      scrollTarget = target;
      scrollStart = [target.scrollLeft, target.scrollTop];
    }
    scrollAt = Date.now() + 1500;
  }
  function finishScroll() {
    if (!scrollEnd) return;
    clearTimeout(scrollTimer);
    const dx = scrollEnd[0] - scrollStart[0], dy = scrollEnd[1] - scrollStart[1];
    scrollStart = scrollEnd;
    scrollEnd = undefined;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const amount = horizontal ? dx : dy;
    const direction = horizontal ? (amount > 0 ? "right" : "left") : (amount > 0 ? "down" : "up");
    const area = scrollTarget === document.scrollingElement ? "screen" : scrollTarget.id === "detail" ? "detail" : "strip";
    track("scroll", {direction, distance: Math.min(1000000, Math.round(Math.abs(amount))), area, period: readPeriod(scrollTarget)});
    lastScrollRecord = Date.now();
  }

  globalThis.VisitAnalytics = {track, readPeriod};
  document.addEventListener("click", recordClick, true);
  document.addEventListener("close", event => {
    if (event.target.id !== "detail" || !detail) return;
    const previous = detail;
    const at = Date.now();
    checkpoint(at);
    detail = undefined;
    if (at - session.last < idleMs)
      track("close", {work: previous.work, seconds: Math.min(86400, Math.floor(previous.ms / 1000)), visible: true}, undefined, at);
  }, true);
  for (const type of ["pointerdown", "wheel", "touchmove", "keydown", "input"]) {
    document.addEventListener(type, event => track("view", {}, event), {capture: true, passive: true});
  }
  for (const type of ["wheel", "touchmove"]) document.addEventListener(type, armScroll, {capture: true, passive: true});
  document.addEventListener("keydown", event => {
    if (["ArrowUp", "ArrowDown", "ArrowRight", "ArrowLeft", "PageUp", "PageDown", "Home", "End", " "].includes(event.key) &&
        !event.target.closest?.("input, textarea, select, button, a, [contenteditable]")) armScroll(event);
  }, true);
  document.addEventListener("pointerdown", event => { if (event.isTrusted && event.button === 1) middleDrag = event.pointerId; }, true);
  document.addEventListener("pointermove", event => { if (middleDrag === event.pointerId && event.buttons === 4) armScroll(event); }, true);
  document.addEventListener("scroll", event => {
    const target = event.target === document ? document.scrollingElement : event.target;
    if (target !== scrollTarget || Date.now() > scrollAt) return;
    scrollEnd = [target.scrollLeft, target.scrollTop];
    clearTimeout(scrollTimer);
    if (Date.now() - lastScrollRecord > 2500) finishScroll();
    else scrollTimer = setTimeout(finishScroll, 400);
  }, {capture: true, passive: true});
  function stopAndSend() {
    checkpoint(Date.now(), true);
    send(true);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAndSend();
    else if (!automatic || seen) track("view");
  });
  window.addEventListener("pagehide", stopAndSend);
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    try { session = JSON.parse(tab.getItem(tabKey)) ?? session; } catch { /* Keep the previous session. */ }
    seen = false;
    track("view");
  });
  window.addEventListener("online", () => { retryAt = 0; send(); });
  setInterval(send, 8000);
  setInterval(() => { if (!document.hidden) checkpoint(); }, dwellIntervalMs);
  if (!automatic) {
    track("view", {}, undefined, openedAt);
    const alreadyOpened = document.querySelector("#detail[open][data-analytics-work]");
    if (alreadyOpened) track("work", {work: alreadyOpened.dataset.analyticsWork, title: alreadyOpened.querySelector("h2").textContent.slice(0, 160)});
  }
  else if (firstDetection) {
    markActivity(openedAt);
    record("detect", {}, null, openedAt);
  }
  send();
})();
