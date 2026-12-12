"use strict";

(() => {
  if (new URLSearchParams(location.search).get("preview") === "1") return;

  const firstIdleTime = 5 * 60 * 1000;
  const repeatIdleTime = 15 * 60 * 1000;
  const retryDelay = 60 * 1000;
  const reloadKey = "kcua-visit-timeline-reset";
  const resetURL = new URL("./visit-timeline.html#year=1915&images=0", location.href);
  const pagePath = location.pathname + location.search;
  let idleTime = takeAutoReloadMarker() ? repeatIdleTime : firstIdleTime;
  let lastActivity = performance.now();

  function takeAutoReloadMarker() {
    try {
      const previousPage = sessionStorage.getItem(reloadKey);
      sessionStorage.removeItem(reloadKey);
      return previousPage === pagePath && performance.getEntriesByType("navigation")[0]?.type === "reload";
    } catch {
      return false;
    }
  }

  function recordActivity() {
    lastActivity = performance.now();
    if (idleTime === firstIdleTime) return;
    idleTime = firstIdleTime;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = setTimeout(checkIdle, idleTime);
    }
  }

  function idleTimeRemaining() {
    return idleTime - (performance.now() - lastActivity);
  }

  async function checkIdle() {
    timer = undefined;
    const remaining = idleTimeRemaining();
    if (remaining > 0) {
      timer = setTimeout(checkIdle, remaining);
      return;
    }

    if (!document.hidden) {
      try {
        const target = idleTime === firstIdleTime ? resetURL : new URL(location.href);
        const response = await fetch(target.href, {
          cache: "no-cache",
          redirect: "error",
          signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(6000) : undefined,
        });
        if (response.ok && !document.hidden && idleTimeRemaining() <= 0) {
          // A hash-only navigation would keep the existing timeline and its filters open.
          if (target.href !== location.href) history.replaceState(null, "", target.href);
          try {
            sessionStorage.setItem(reloadKey, target.pathname + target.search);
          } catch {
            // The first idle reload still works when tab storage is unavailable.
          }
          location.reload();
          return;
        }
      } catch {
        // Keep the current page visible if the kiosk loses its connection.
      }
    }

    timer = setTimeout(checkIdle, retryDelay);
  }

  // Listen for input so scroll restoration after a reload does not restart the idle period.
  for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "touchmove", "keydown", "click", "input"]) {
    window.addEventListener(type, recordActivity, {capture: true, passive: true});
  }
  document.addEventListener("visibilitychange", () => { lastActivity = performance.now(); });
  window.addEventListener("pageshow", (event) => { if (event.persisted) recordActivity(); });
  let timer = setTimeout(checkIdle, idleTime);
})();
