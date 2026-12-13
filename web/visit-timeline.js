"use strict";

const initialStep = 5;
const firstBatchSize = 5;
const batchSize = 16;
const eventById = new Map(chronologyEvents.map((event) => [event.id, event]));
const worksById = new Map();
const carouselUpdates = new WeakMap();
let galleryObserver;
let sortedWorks, bounds, active, jumpScrollTop, loading = false, scrollFrame = 0;
let sections = [];
let publishedEventSettings = defaultChronologySettings;
let publishedStep = initialStep;
let view = {step: initialStep};

function startOfPeriod(year) {
  return Math.max(bounds.min, Math.floor(year / view.step) * view.step);
}

function endOfPeriod(year) {
  return Math.min(bounds.max, Math.floor(year / view.step) * view.step + view.step - 1);
}

function periodLabel(from, to) {
  return from === to ? `${from}年` : `${from}–${to}年`;
}

function readTimelineLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const work = worksById.get(params.get("work"));
  const date = params.get("year");
  const linkedEvent = work ? null : eventById.get(Number(params.get("event")));
  const event = linkedEvent && showChronologyEvent(linkedEvent, publishedEventSettings) ? linkedEvent : null;
  const requested = /^\d{1,4}$/.test(date ?? "") ? Number(date) : undefined;
  const year = work ? work.firstYear : event ? event.year : date === "undated" ? null :
    requested === undefined ? linkedEvent?.year : Math.max(bounds.min, Math.min(bounds.max, requested));
  view = {step: publishedStep, year, work, event};
}

function saveTimelineLocation(year) {
  const params = year === undefined ? new URLSearchParams() : new URLSearchParams({year: year ?? "undated"});
  filters.save(params);
}

function groupTimeline(works, events, requestedYear = undefined) {
  const periods = new Map();
  const undated = {from: null, exact: [], ranges: [], events: []};
  function period(year) {
    const from = startOfPeriod(year);
    if (!periods.has(from)) periods.set(from, {from, exact: [], ranges: [], events: []});
    return periods.get(from);
  }

  for (const work of works) {
    if (work.firstYear === null) undated.exact.push(work);
    else if (work.firstYear === work.lastYear) period(work.firstYear).exact.push(work);
    else period(work.firstYear).ranges.push(work);
  }
  for (const event of events) period(event.year).events.push(event);
  if (Number.isInteger(requestedYear)) period(requestedYear);

  return [...[...periods.values()].sort((a, b) => a.from - b.from), undated];
}

function isExhibited(work) {
  return Boolean(work.phaseOne?.length);
}

function makeGallery(works, label) {
  const carousel = el("div", "", "timeline-carousel");
  const gallery = el("div", "", "timeline-gallery");
  gallery.setAttribute("role", "group");
  gallery.setAttribute("aria-label", `${label}（${nf.format(works.length)}点）`);
  // Keep the linked work first, then show exhibition works before other cards.
  const priority = work => work === view.work ? 2 : Number(isExhibited(work));
  const ordered = [...works].sort((a, b) => priority(b) - priority(a));
  function append(count) {
    const from = gallery.childElementCount;
    for (const work of ordered.slice(from, from + count)) {
      const card = tile(work, {showDate: true});
      if (work === view.work) card.classList.add("highlighted");
      gallery.append(card);
    }
  }
  append(firstBatchSize);
  const previous = el("button", "←", "timeline-slide previous-slide");
  const next = el("button", "→", "timeline-slide next-slide");
  previous.type = next.type = "button";
  previous.setAttribute("data-visit-control", "carousel-prev");
  next.setAttribute("data-visit-control", "carousel-next");
  previous.setAttribute("aria-label", `${label}を1画面分左へ`);
  next.setAttribute("aria-label", `${label}を1画面分右へ`);
  carousel.append(previous, gallery, next);

  const remaining = () => gallery.scrollWidth - gallery.clientWidth - gallery.scrollLeft;
  const hasMore = () => gallery.childElementCount < ordered.length;
  function update() {
    const overflow = gallery.scrollWidth - gallery.clientWidth > 1;
    previous.hidden = next.hidden = !overflow;
    previous.disabled = gallery.scrollLeft <= 1;
    next.disabled = remaining() <= 1 && !hasMore();
    gallery.tabIndex = overflow ? 0 : -1;
  }
  function slide(direction) {
    if (direction > 0 && hasMore() && remaining() < gallery.clientWidth * 1.5) append(batchSize);
    gallery.scrollBy({left: direction * gallery.clientWidth,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
    update();
  }
  previous.addEventListener("click", () => slide(-1));
  next.addEventListener("click", () => slide(1));
  gallery.addEventListener("scroll", () => {
    if (hasMore() && remaining() <= gallery.clientWidth / 2) append(batchSize);
    update();
  }, {passive: true});
  gallery.addEventListener("focusin", event => {
    if (hasMore() && event.target === gallery.lastElementChild) append(batchSize);
  });
  wireMiddleDrag(gallery);
  carouselUpdates.set(gallery, update);
  galleryObserver?.observe(gallery);
  return carousel;
}

function wireMiddleDrag(gallery) {
  let drag;
  gallery.addEventListener("pointerdown", event => {
    if (event.button !== 1 || gallery.scrollWidth <= gallery.clientWidth) return;
    event.preventDefault();
    gallery.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, offset: gallery.scrollLeft};
    gallery.classList.add("is-dragging");
  });
  gallery.addEventListener("pointermove", event => {
    if (event.pointerId === drag?.id) gallery.scrollLeft = drag.offset + drag.x - event.clientX;
  });
  gallery.addEventListener("lostpointercapture", () => {
    drag = undefined;
    gallery.classList.remove("is-dragging");
  });
  gallery.addEventListener("auxclick", event => {
    if (event.button === 1 && gallery.scrollWidth > gallery.clientWidth) event.preventDefault();
  });
}

function makeEvents(events, from) {
  const aside = el("aside", "", "period-history");
  const title = el("h3", "同時代の出来事");
  title.id = `events-${from}`;
  aside.setAttribute("aria-labelledby", title.id);
  const [featured, remaining] = chronologyPreview(events, publishedEventSettings.previewCount, view.event?.id);
  aside.append(title, eventList(featured));
  if (remaining.length) {
    const more = el("details", "", "timeline-event-overflow");
    const summary = el("summary", `ほかの出来事（${nf.format(remaining.length)}件）`);
    summary.setAttribute("data-visit-control", "history-more");
    more.append(summary, eventList(remaining));
    aside.append(more);
  }
  return aside;
}

function eventList(events) {
  const list = el("ul", "", "timeline-events");
  for (const event of events) {
    const entry = el("li", "", "timeline-event");
    const detail = el("details");
    detail.id = `event-${event.id}`;
    detail.open = view.event === event;
    const summary = el("summary", "", "event-button");
    summary.append(el("span", `${event.year}年 ・ ${chronologyTracks[event.track]} ・ ${chronologyImportance[event.importance]}`, "event-year"),
      el("strong", event.title));
    const body = el("div", "", "event-detail");
    const [source, url] = chronologySources[event.source];
    const link = el("a", source);
    link.href = url;
    body.append(el("p", event.description), link);
    detail.append(summary, body);
    entry.append(detail);
    list.append(entry);
  }
  return list;
}

function makeImagelessWorks(works, sectionId, label) {
  const disclosure = el("div", "", "timeline-imageless");
  const count = `（${nf.format(works.length)}点）`;
  const showLabel = `画像のない資料も表示${count}`;
  const toggle = el("button", showLabel, "timeline-imageless-toggle");
  const panel = el("div");
  panel.id = `${sectionId}-imageless`;
  panel.hidden = true;
  toggle.type = "button";
  toggle.setAttribute("data-visit-control", "imageless");
  toggle.setAttribute("aria-controls", panel.id);
  toggle.setAttribute("aria-expanded", "false");
  toggle.addEventListener("click", () => {
    const show = panel.hidden;
    if (show && !panel.childElementCount) panel.append(makeGallery(works, `${label}の画像のない資料`));
    panel.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
    toggle.textContent = show ? `画像のない資料を隠す${count}` : showLabel;
  });
  disclosure.append(toggle, panel);
  return disclosure;
}

function renderSection(period, imagesOnly) {
  const {from, exact, ranges, events} = period;
  const dated = from !== null;
  const empty = !exact.length && !ranges.length;
  const label = dated ? periodLabel(from, endOfPeriod(from)) : "制作年不詳";
  const section = el("section", "", empty ? "timeline-period is-empty" : "timeline-period");
  const header = el("div", "", "period-heading");
  const title = el("h2", label);
  section.id = dated ? `period-${from}` : "period-undated";
  title.id = `${section.id}-title`;
  title.tabIndex = -1;
  section.setAttribute("aria-labelledby", title.id);
  header.append(title);
  if (dated) {
    const start = eraLabel(from), end = eraLabel(endOfPeriod(from));
    header.append(el("p", start === end ? start : `${start} — ${end}`, "period-era"));
  }
  section.append(header);
  const item = {from, label, section, title};
  if (empty) {
    header.append(el("p", "表示条件に合う作品はありません。", "period-empty"));
    if (events.length) section.append(makeEvents(events, from));
    return item;
  }
  const content = el("div", "", events.length ? "period-content with-history" : "period-content");
  const gallery = el("div", "", "period-works");
  const visible = work => !imagesOnly || work.image || work === view.work;
  const visibleWorks = [...exact, ...ranges.filter(isExhibited)].filter(visible);
  const visibleRanges = ranges.filter(work => !isExhibited(work) && visible(work));
  if (visibleWorks.length) gallery.append(makeGallery(visibleWorks, `${label}の作品`));
  if (visibleRanges.length) {
    const details = el("details", "", "timeline-ranges");
    details.open = !visibleWorks.length || visibleRanges.includes(view.work);
    const summary = el("summary", `制作年代に幅のある作品（${nf.format(visibleRanges.length)}点）`);
    summary.setAttribute("data-visit-control", "range");
    details.append(summary,
      makeGallery(visibleRanges, `${label}に始まる制作年代に幅のある作品`));
    gallery.append(details);
  }
  const imageless = [...exact, ...ranges].filter(work => !visible(work));
  if (imageless.length) gallery.append(makeImagelessWorks(imageless, section.id, label));
  content.append(gallery);
  if (events.length) content.append(makeEvents(events, from));
  section.append(content);
  return item;
}

function setActive(item) {
  if (!item || active === item) return;
  active?.button?.removeAttribute("aria-current");
  active = item;
  $("#undated").setAttribute("aria-pressed", String(item.from === null));
  const rail = $("#years");
  if (item.button) {
    item.button.setAttribute("aria-current", "true");
    rail.scrollLeft = item.button.offsetLeft + (item.button.offsetWidth - rail.clientWidth) / 2;
  }
  const index = sections.indexOf(item);
  $("#previous").disabled = index === 0;
  $("#next").disabled = index === sections.length - 1;
}

function syncActive() {
  scrollFrame = 0;
  // Keep the jump target selected even when it cannot reach the top of the viewport.
  if (active && window.scrollY === jumpScrollTop) return;
  jumpScrollTop = undefined;
  const cutoff = $("#timeline-axis").getBoundingClientRect().bottom + 12;
  let low = 0, high = sections.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sections[middle].title.getBoundingClientRect().top <= cutoff) low = middle + 1;
    else high = middle;
  }
  setActive(sections[Math.max(0, low - 1)]);
}

function jumpTo(item, target = item?.title, focus = true) {
  if (!target) return;
  setActive(item);
  if (focus) target.focus({preventScroll: true});
  target.scrollIntoView({block: "start"});
  jumpScrollTop = window.scrollY;
}

function jumpToYear(year, event) {
  globalThis.VisitAnalytics?.track("year", {value: year ?? "undated"}, event);
  const from = year === null ? null : startOfPeriod(year);
  let item = sections.find((entry) => entry.from === from);
  if (!item) {
    view.year = year;
    renderTimeline();
    item = sections.find((entry) => entry.from === from);
  }
  $("#jump-year").value = year ?? "";
  saveTimelineLocation(year);
  jumpTo(item);
}

function renderTimeline() {
  const works = filters.apply(sortedWorks, {images: false});
  if (view.work && !works.includes(view.work)) works.push(view.work);
  const imageless = works.filter(work => !work.image).length;
  $("#timeline-count").textContent = `作品 ${nf.format(works.length)}点` +
    (filters.imagesOnly && imageless ? `（うち画像なし ${nf.format(imageless)}点）` : "");
  const events = chronologyEvents.filter(event => showChronologyEvent(event, publishedEventSettings));
  galleryObserver.disconnect();
  sections = groupTimeline(works, events, view.year).map(period => renderSection(period, filters.imagesOnly));
  const buttons = document.createDocumentFragment();
  for (const item of sections) {
    if (item.from === null) continue;
    const button = el("button", String(item.from));
    button.type = "button";
    button.setAttribute("aria-label", item.label);
    button.addEventListener("click", event => jumpToYear(item.from, event));
    item.button = button;
    buttons.append(button);
  }
  $("#years").replaceChildren(buttons);
  $("#periods").replaceChildren(...sections.map(({section}) => section));
  active = undefined;
  syncActive();
}

function restoreTimelineLocation() {
  filters.restore();
  readTimelineLocation();
  renderTimeline();
  $("#jump-year").value = view.year ?? "";
  if (view.year === undefined) return;
  const from = view.year === null ? null : startOfPeriod(view.year);
  const item = sections.find((entry) => entry.from === from);
  const target = view.work ? item.section.querySelector(".highlighted") :
    view.event ? item.section.querySelector(`#event-${view.event.id} summary`) ?? item.title : item.title;
  requestAnimationFrame(() => {
    if (target?.isConnected) jumpTo(item, target);
  });
}

function updateFilters() {
  if (!bounds) {
    filters.save();
    return;
  }
  const year = active?.from;
  const keepPosition = $("#timeline-axis").getBoundingClientRect().top <= $(".visit-header").getBoundingClientRect().bottom + 1;
  view = {step: publishedStep, year: keepPosition ? year : undefined};
  renderTimeline();
  $("#jump-year").value = view.year ?? "";
  saveTimelineLocation(view.year);
  if (view.year !== undefined) jumpTo(sections.find(item => item.from === year), undefined, false);
}

async function initializeTimeline() {
  if (loading) return;
  loading = true;
  $("#retry").hidden = true;
  $("#load-status").textContent = "資料を読み込んでいます…";
  try {
    const preview = new URLSearchParams(location.search).get("preview") === "1";
    const [works, settings] = await Promise.all([loadVisitWorks(), loadVisitSettings({preview})]);
    applyVisitTypography(settings);
    const style = document.documentElement.style;
    style.setProperty("--timeline-exhibit-border-color", settings.timelineExhibitBorderColor);
    style.setProperty("--timeline-exhibit-border-width", `${settings.timelineExhibitBorderWidth}px`);
    publishedEventSettings = settings.timelineEvents;
    publishedStep = settings.timelineStep;
    filters.setTags(works);
    const years = chronologyEvents.map((event) => event.year);
    bounds = {min: Math.min(...years), max: Math.max(...years)};
    for (const work of works) {
      worksById.set(work.id, work);
      if (work.firstYear !== null) {
        bounds.min = Math.min(bounds.min, work.firstYear);
        bounds.max = Math.max(bounds.max, work.lastYear);
      }
    }
    sortedWorks = works.sort((a, b) => (a.firstYear ?? Infinity) - (b.firstYear ?? Infinity) || a.id.localeCompare(b.id));
    $("#jump-year").min = bounds.min;
    $("#jump-year").max = bounds.max;
    $("#visit-timeline").hidden = false;
    restoreTimelineLocation();
    $("#load-status").hidden = true;
  } catch {
    worksById.clear();
    bounds = null;
    $("#visit-timeline").hidden = true;
    $("#load-status").textContent = "目録を読み込めませんでした。接続を確認してから、もう一度お試しください。";
    $("#retry").hidden = false;
  } finally {
    loading = false;
  }
}

const filters = wireVisitFilters({onChange: updateFilters});
galleryObserver = new ResizeObserver(entries => {
  for (const entry of entries) carouselUpdates.get(entry.target)();
});
$("#previous").addEventListener("click", event => jumpToYear(sections[sections.indexOf(active) - 1].from, event));
$("#next").addEventListener("click", event => jumpToYear(sections[sections.indexOf(active) + 1].from, event));
$("#year-jump").addEventListener("submit", (event) => {
  event.preventDefault();
  jumpToYear($("#jump-year").valueAsNumber, event);
});
$("#undated").addEventListener("click", event => jumpToYear(null, event));
$("#retry").addEventListener("click", initializeTimeline);
window.addEventListener("scroll", () => {
  if (sections.length && !scrollFrame) scrollFrame = requestAnimationFrame(syncActive);
}, {passive: true});
window.addEventListener("hashchange", () => { if (bounds) restoreTimelineLocation(); });
wireVisitDialog();
initializeTimeline();
