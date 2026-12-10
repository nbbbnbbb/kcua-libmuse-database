"use strict";

const viewHistoryKey = `kcua-view:${location.pathname.replace(/index\.html$/, "")}`;
// Browser history restores an individual entry. App navigation resumes the latest view in this tab.
const viewEntries = new Map();
const lastViews = new Map();
const viewScrollAreas = {
  timeline: "#chronoScroll", compare: "#compareContent :is(.compare-strip, .dimension-board)",
  exhibition: "#exhibitionWalls", relations: "#networkLinks",
};
let activeView, activeViewURL, viewSaveTimer, writtenView, loadingView;
const newViewEntry = () => ({id: crypto.getRandomValues(new Uint32Array(4)).join("-")});

function galleryViewSnapshot() {
  return {
    fields: Object.fromEntries(filterFields.map((id) => [id, $(`#${id}`).value])),
    category: state.category, shown: state.shown, tags: [...state.selectedTags],
    imagesOnly: $("#imagesOnly").checked, exhibitedOnly: $("#exhibitedOnly").checked, extraOpen: !$("#extraFilters").hidden,
    tagsOpen: !$("#tagFilters").hidden,
    folderMode: galleryDisplay.folderMode,
    folderOverrides: [...galleryFolderOverrides].filter(([key]) => key.startsWith(`${state.route}:`)),
  };
}

function restoreGalleryView(route, view) {
  for (const id of filterFields) $(`#${id}`).value = view?.fields[id] ?? (id === "sort" ? "recommended" : "");
  state.category = view?.category ?? "すべて";
  state.shown = view?.shown ?? pageSize;
  state.selectedTags = new Map(view?.tags);
  $("#imagesOnly").checked = Boolean(view?.imagesOnly);
  $("#exhibitedOnly").checked = Boolean(view?.exhibitedOnly);
  $("#extraFilters").hidden = !view?.extraOpen;
  $("#moreFilters").setAttribute("aria-expanded", Boolean(view?.extraOpen));
  showTagFilters(Boolean(view?.tagsOpen));
  for (const key of galleryFolderOverrides.keys()) {
    if (key.startsWith(`${route}:`)) galleryFolderOverrides.delete(key);
  }
  const overrides = view?.folderMode === galleryDisplay.folderMode ? view.folderOverrides
    : (!view?.folderMode && galleryDisplay.folderMode === "open" ? (view?.collapsed ?? []).map(key => [key,false]) : []);
  for (const [key,open] of overrides ?? []) {
    if (typeof key === "string" && key.startsWith(`${route}:`) && typeof open === "boolean") galleryFolderOverrides.set(key,open);
  }
}

function captureView() {
  const view = {route: state.route};
  if (galleryRoutes.includes(state.route)) {
    rememberGalleryGroupToggles($("#galleryGrid"));
    view.gallery = galleryViewSnapshot();
  }
  if (state.route === "timeline") {
    const {selectedTags, tagOptions, opened, collapsed, ...settings} = timeline;
    view.timeline = {...settings, opened: structuredClone([...opened]), collapsed: [...collapsed], tags: [...selectedTags]};
    view.tagQuery = $("#chronoTagQuery").value;
    view.tagsOpen = !$("#chronoTagFilters").hidden;
  }
  if (state.route === "compare") view.scale = state.scale;
  if (state.route === "lists") view.list = {id: listView.id, shown: listView.shown};
  if ($("#detailDialog").open) view.detail = state.detailId;
  if ($("#viewer").open) {
    view.viewer = viewerRestore ? {...viewerRestore} : {id: state.viewerWork.id, margins: $("#viewerMargins").checked,
      scale: $("#zoomReadout").textContent ? state.viewerScale : null};
  }
  readViewScroll(view);
  return view;
}

function readViewScroll(view) {
  const area = viewScrollAreas[view.route] && $(viewScrollAreas[view.route]);
  view.scroll = [window.scrollX, window.scrollY];
  if (area) view.area = [area.scrollLeft, area.scrollTop];
  if (view.detail) view.detailScroll = $("#detailDialog").scrollTop;
  if (view.viewer && !viewerRestore) view.viewer.pan = [$("#viewerPan").scrollLeft, $("#viewerPan").scrollTop];
}

function activeViewIsReady() {
  return activeViewURL === location.href && activeView && loadingView !== activeView;
}

function rememberView(scrollOnly = false) {
  if (!activeViewIsReady()) return;
  if (scrollOnly && activeView.view) readViewScroll(activeView.view);
  else activeView.view = captureView();
  lastViews.set(state.route, activeView);
  if (history.state?.kcuaView?.id !== activeView.id) writeView();
  else if (!viewSaveTimer) viewSaveTimer = setTimeout(writeView, 250);
}

function writeView() {
  clearTimeout(viewSaveTimer);
  viewSaveTimer = null;
  if (activeViewURL !== location.href || !activeView?.view) return;
  const json = JSON.stringify(activeView);
  if (json === writtenView) return;
  const saved = {...activeView, updatedAt: Date.now()};
  try {
    history.replaceState({...history.state, kcuaView: saved}, "");
    writtenView = json;
  } catch { /* The in-memory view remains available if the browser limits history writes. */ }
  try { sessionStorage.setItem(`${viewHistoryKey}:${state.route}`, JSON.stringify(saved)); }
  catch { /* History works independently of session storage. */ }
}

function latestView(route) {
  if (lastViews.has(route)) return lastViews.get(route);
  try { return JSON.parse(sessionStorage.getItem(`${viewHistoryKey}:${route}`)); }
  catch { return null; }
}

function restoreViewScroll(view) {
  window.scrollTo({left: view?.scroll?.[0] ?? 0, top: view?.scroll?.[1] ?? 0, behavior: "instant"});
  if (view?.area) $(viewScrollAreas[view.route])?.scrollTo(...view.area);
  if (view?.detail) {
    openDetail(view.detail);
    $("#detailDialog").scrollTop = view.detailScroll ?? 0;
  }
  if (view?.viewer) openViewer(view.viewer.id, view.viewer);
}

function activateView(resumeRoute = false) {
  const stored = history.state?.kcuaView;
  if (activeViewURL === location.href && stored?.id === activeView?.id) return;
  clearTimeout(viewSaveTimer);
  viewSaveTimer = null;
  const route = catalogRoute();
  const entry = stored || newViewEntry();
  // During reload, the departing document can save to session storage after history was copied.
  const latest = latestView(route);
  const historyView = latest?.id === entry.id && latest.updatedAt > (entry.updatedAt ?? 0) ? latest.view : entry.view;
  const saved = viewEntries.get(entry.id)?.view ?? historyView ?? (resumeRoute ? latest?.view : null);
  const view = saved?.route === route ? saved : null;
  activeView = {id: entry.id, view};
  loadingView = null;
  activeViewURL = location.href;
  viewEntries.set(entry.id, activeView);
  writtenView = "";
  for (const dialog of all("dialog[open]")) dialog.close();
  renderRoute(view);
  if (shareableViews.includes(route) && !location.hash.includes("?")) syncSearchLink(true);
  const pending = route === "quarantine" ? state.quarantinePending : route === "lists" ? listView.refresh : null;
  if (view && pending) {
    const loading = loadingView = activeView;
    pending.then(() => {
      if (loading !== activeView) return;
      loadingView = null;
      restoreViewScroll(view);
      rememberView();
      writeView();
    });
  } else {
    restoreViewScroll(view);
    rememberView();
  }
  writeView();
}

function navigateView(fragment, resumeRoute = true) {
  if (resumeRoute && !fragment.includes("?") && fragment === state.route) return;
  rememberView();
  writeView();
  history.pushState(null, "", `#${fragment}`);
  activateView(resumeRoute && !fragment.includes("?"));
}

function updateViewURL(url, replace) {
  if (replace) history.replaceState(history.state, "", url);
  else {
    // The last snapshot still describes the previous search, before the controls changed.
    writeView();
    history.pushState(null, "", url);
    activeView = newViewEntry();
    viewEntries.set(activeView.id, activeView);
  }
  activeViewURL = location.href;
}

function bindViewHistory() {
  history.scrollRestoration = "manual";
  window.addEventListener("popstate", () => activateView());
  window.addEventListener("hashchange", () => activateView());
  document.addEventListener("scroll", (event) => {
    const selector = viewScrollAreas[state.route];
    if (event.target === document || event.target === $("#detailDialog") || event.target === $("#viewerPan") ||
        (selector && event.target === $(selector))) rememberView(true);
  }, {capture: true, passive: true});
  for (const event of ["change", "submit"]) {
    document.addEventListener(event, () => rememberView());
  }
  // A select or checkbox can fire input before change commits it to the search history.
  document.addEventListener("click", (event) => {
    if (!event.target.matches("input, select")) rememberView();
  });
  document.addEventListener("input", (event) => {
    if (["search", "artistFilter", "tagQuery", "chronoTagQuery", "compareScale", ...sizeFilterFields].includes(event.target.id)) rememberView();
  });
  document.addEventListener("toggle", (event) => {
    const group = event.target.dataset.galleryGroupKey;
    const changedFolder = group && event.target.dataset.galleryGroupMode === galleryDisplay.folderMode
      && event.target.open !== (galleryFolderOverrides.get(group) ?? galleryFolderStartsOpen(event.target.dataset.level));
    if (changedFolder || event.target.matches("#chronoUndated, [data-chrono-ranges]")) queueMicrotask(() => rememberView());
  }, true);
  document.addEventListener("close", () => rememberView(), true);
  const save = () => {
    rememberView();
    writeView();
  };
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
}
