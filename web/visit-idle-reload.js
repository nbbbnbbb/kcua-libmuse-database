"use strict";

(() => {
  if (new URLSearchParams(location.search).get("preview") === "1") return;

  const idleTime = 15 * 60 * 1000;
  const retryDelay = 60 * 1000;
  let lastActivity = performance.now();

  function recordActivity() {
    lastActivity = performance.now();
  }

  function idleTimeRemaining() {
    return idleTime - (performance.now() - lastActivity);
  }

  async function checkIdle() {
    const remaining = idleTimeRemaining();
    if (remaining > 0) {
      setTimeout(checkIdle, remaining);
      return;
    }

    if (!document.hidden) {
      try {
        const response = await fetch(location.href, {
          cache: "no-cache",
          redirect: "error",
          signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(6000) : undefined,
        });
        if (response.ok && !document.hidden && idleTimeRemaining() <= 0) {
          location.reload();
          return;
        }
      } catch {
        // Keep the current page visible if the kiosk loses its connection.
      }
    }

    setTimeout(checkIdle, retryDelay);
  }

  for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "scroll", "keydown", "click", "input"]) {
    window.addEventListener(type, recordActivity, {capture: true, passive: true});
  }
  document.addEventListener("visibilitychange", recordActivity);
  window.addEventListener("pageshow", recordActivity);
  setTimeout(checkIdle, idleTime);
})();
