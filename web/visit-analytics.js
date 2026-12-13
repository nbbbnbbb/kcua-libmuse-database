"use strict";

(() => {
  const endpoint = "https://kcua-libmuse-catalog.vercel.app/api/visit-events";
  const pages = {"visit.html": "gallery", "visit-timeline.html": "timeline", "visit-exhibition.html": "exhibition"};
  const page = pages[location.pathname.split("/").at(-1)];
  if (!page || location.origin !== "https://nbbbnbbb.github.io" ||
      !location.pathname.startsWith("/kcua-libmuse-database/") || new URLSearchParams(location.search).get("preview") === "1") return;

  const stationKey = "kcua-visit-analytics-station";
  const tabKey = "kcua-visit-analytics-session";
  const idleKey = "kcua-visit-timeline-reset";
  const idleMs = 5 * 60000;
  const queueLimit = 800;
  const stationPattern = /^[1-3]\.[A-Za-z0-9_-]{43}$/;
  const isEnrollment = value => value === "off" || stationPattern.test(value ?? "");
  window.addEventListener("hashchange", () => {
    const value = new URLSearchParams(location.hash.slice(1)).get("station");
    if (isEnrollment(value)) location.reload();
  });
  const fragment = new URLSearchParams(location.hash.slice(1));
  const enrollment = fragment.get("station");
  let storage, tab, token, session, automatic, storageFailed = false;
  try {
    storage = window.localStorage;
    tab = window.sessionStorage;
    token = storage.getItem(stationKey);
    if (isEnrollment(enrollment)) {
      if (enrollment === "off") storage.removeItem(stationKey);
      else storage.setItem(stationKey, enrollment);
      if (enrollment !== token) tab.removeItem(tabKey);
      token = enrollment === "off" ? null : enrollment;
    }
    if (stationPattern.test(token ?? "")) {
      try { session = JSON.parse(tab.getItem(tabKey)); } catch { /* A new session is created below. */ }
      automatic = tab.getItem(idleKey) === location.pathname + location.search &&
        performance.getEntriesByType("navigation")[0]?.type === "reload";
    }
  } catch {
    storageFailed = true;
  }
  if (isEnrollment(enrollment)) {
    fragment.delete("station");
    history.replaceState(history.state, "", location.pathname + location.search + (fragment.size ? `#${fragment}` : ""));
  }

  function showStationNotice(message) {
    const notice = document.createElement("p");
    notice.className = "visit-analytics-notice";
    notice.textContent = message;
    document.querySelector("footer")?.append(notice);
  }
  if (storageFailed && enrollment) showStationNotice("端末設定を保存できませんでした。ブラウザーの保存設定をご確認ください。");
  if (!storageFailed && enrollment === "off") showStationNotice("このブラウザーの会場端末登録を解除しました。");
  if (storageFailed || !stationPattern.test(token ?? "")) return;
  const station = token[0];
  const queuePrefix = `kcua-visit-analytics-event:${station}:`;
  showStationNotice(`会場端末 ${station} · この端末の閲覧と画面操作を記録しています`);

  const pending = new Map();
  const handled = new WeakSet();
  const locations = new WeakMap();
  let sending = false, sendTimer, retryAt = 0, retryDelay = 0, detail, seen = false, rejected = false;

  function stillRegistered() {
    try { return !rejected && storage.getItem(stationKey) === token; } catch { return false; }
  }

  function markActivity(at) {
    if (session?.station !== station || !(at - session.last < idleMs && at >= session.last)) {
      session = {id: crypto.randomUUID(), station, last: at};
      seen = false;
      detail = undefined;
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

  function track(kind, details = {}, event = undefined) {
    if ((event && !event.isTrusted) || !stillRegistered() || document.hidden) return;
    const at = Date.now();
    markActivity(at);
    if (!seen) {
      seen = true;
      record("view", {}, null, at);
    }
    if (kind === "view") return;
    if (kind === "work") detail = {work: details.work, at};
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
    if (sending || !stillRegistered()) return;
    const batch = getQueue();
    if (!batch.length || !navigator.onLine || Date.now() < retryAt) return;
    sending = true;
    try {
      const response = await fetch(endpoint, {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({version: 1, token, events: batch.map(([, data]) => data)}),
        credentials: "omit", redirect: "error", keepalive, signal: AbortSignal.timeout(15000)});
      if (response.status === 401) {
        rejected = true;
        showStationNotice("端末の登録を確認できませんでした。管理画面のリンクで登録し直してください。");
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
    if (locations.has(event)) queueMicrotask(() => {
      if (!handled.has(event)) track("tap", {}, event);
    });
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
    detail = undefined;
    if (Date.now() - previous.at < idleMs)
      track("close", {work: previous.work, seconds: Math.max(0, Math.floor((Date.now() - previous.at) / 1000))});
  }, true);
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
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) send(true);
    else if (!automatic && !seen) track("view");
  });
  window.addEventListener("pagehide", () => send(true));
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    try { session = JSON.parse(tab.getItem(tabKey)) ?? session; } catch { /* Keep the previous session. */ }
    seen = false;
    track("view");
  });
  window.addEventListener("online", () => { retryAt = 0; send(); });
  setInterval(send, 8000);
  if (!automatic) track("view");
  send();
})();
