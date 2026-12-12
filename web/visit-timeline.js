"use strict";

const initialStep = 5;
const firstBatchSize = 5;
const batchSize = 16;
const eventById = new Map(chronologyEvents.map((event) => [event.id, event]));
const worksById = new Map();
let sortedWorks, bounds, active, loading = false, scrollFrame = 0;
let sections = [];
let publishedEventSettings = defaultChronologySettings;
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

function visitorChronologySettings() {
  const fields = $("#event-filter-fields");
  const minimum = fields.querySelector('[name="eventMinimum"]');
  return {
    ...publishedEventSettings,
    categories: [...fields.querySelectorAll('[name="eventCategory"]:checked')].map((input) => input.value),
    minimumImportance: minimum ? Number(minimum.value) : publishedEventSettings.minimumImportance,
  };
}

function setupVisitorEventFilters(settings) {
  publishedEventSettings = settings;
  const categories = visibleChronologyTracks(settings);
  $("#event-filters").hidden = !categories.length;
  $("#event-filter-fields").innerHTML = categories.length ?
    chronologyFields({categories, minimum: settings.minimumImportance, full: false}) : "";
}

function readTimelineLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const step = Number(params.get("step"));
  const work = worksById.get(params.get("work"));
  const date = params.get("year");
  const linkedEvent = work ? null : eventById.get(Number(params.get("event")));
  const event = linkedEvent && showChronologyEvent(linkedEvent, publishedEventSettings) ? linkedEvent : null;
  const requested = /^\d{1,4}$/.test(date ?? "") ? Number(date) : undefined;
  const year = work ? work.firstYear : event ? event.year : date === "undated" ? null :
    requested === undefined ? linkedEvent?.year : Math.max(bounds.min, Math.min(bounds.max, requested));
  view = {step: [1, 5, 10, 50].includes(step) ? step : initialStep, year, work, event};
  $("#step").value = view.step;
  if (work && !work.image) $("#images").checked = false;
  if (event) {
    const fields = $("#event-filter-fields");
    fields.querySelector(`[name="eventCategory"][value="${event.track}"]`).checked = true;
    const minimum = fields.querySelector('[name="eventMinimum"]');
    minimum.value = Math.min(Number(minimum.value), event.importance);
  }
}

function saveTimelineLocation(year) {
  const params = new URLSearchParams({year: year ?? "undated"});
  if (view.step !== initialStep) params.set("step", view.step);
  history.replaceState(null, "", "#" + params);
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

function makeGallery(works, label) {
  const gallery = el("div", "", "timeline-gallery");
  gallery.setAttribute("role", "group");
  gallery.setAttribute("aria-label", `${label}（${nf.format(works.length)}点）`);
  if (works.length > 2) gallery.tabIndex = 0;
  // Keep a work linked from the gallery visible in the first group of cards.
  const linked = view.work && works.indexOf(view.work);
  const ordered = linked > 0 ? [view.work, ...works.slice(0, linked), ...works.slice(linked + 1)] : works;
  function append(count) {
    const from = gallery.childElementCount;
    for (const work of ordered.slice(from, from + count)) {
      const card = tile(work, {showDate: true});
      if (work === view.work) card.classList.add("highlighted");
      gallery.append(card);
    }
  }
  append(firstBatchSize);
  if (gallery.childElementCount < ordered.length) {
    gallery.addEventListener("scroll", () => {
      if (gallery.childElementCount >= ordered.length) return;
      const distanceToEnd = gallery.scrollWidth - gallery.clientWidth - gallery.scrollLeft;
      if (distanceToEnd <= gallery.clientWidth / 2) append(batchSize);
    }, {passive: true});
    gallery.addEventListener("focusin", (event) => {
      if (event.target === gallery.lastElementChild) append(batchSize);
    });
  }
  return gallery;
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
    more.append(el("summary", `ほかの出来事（${nf.format(remaining.length)}件）`), eventList(remaining));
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

function renderSection(period) {
  const {from, exact, ranges, events} = period;
  const dated = from !== null;
  const label = dated ? periodLabel(from, endOfPeriod(from)) : "制作年不詳";
  const section = el("section", "", "timeline-period");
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
  const content = el("div", "", events.length ? "period-content with-history" : "period-content");
  const gallery = el("div", "", "period-works");
  if (exact.length) gallery.append(makeGallery(exact, `${label}の作品`));
  if (ranges.length) {
    const details = el("details", "", "timeline-ranges");
    details.open = !exact.length || ranges.includes(view.work);
    details.append(el("summary", `制作年代に幅のある作品（${nf.format(ranges.length)}点）`),
      makeGallery(ranges, `${label}に始まる制作年代に幅のある作品`));
    gallery.append(details);
  }
  if (!exact.length && !ranges.length) {
    gallery.append(el("p", "表示条件に合う作品はありません。", "period-empty"));
  }
  content.append(gallery);
  if (events.length) content.append(makeEvents(events, from));
  section.append(header, content);
  return {from, label, section, title};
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
  const cutoff = $("#timeline-axis").getBoundingClientRect().bottom + 48;
  let low = 0, high = sections.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sections[middle].section.getBoundingClientRect().top <= cutoff) low = middle + 1;
    else high = middle;
  }
  setActive(sections[Math.max(0, low - 1)]);
}

function jumpTo(item, target = item?.title) {
  if (!target) return;
  setActive(item);
  target.focus({preventScroll: true});
  target.scrollIntoView({block: "start"});
}

function jumpToYear(year) {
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
  const imagesOnly = $("#images").checked;
  const settings = visitorChronologySettings();
  const works = imagesOnly ? sortedWorks.filter((work) => work.image) : sortedWorks;
  const events = chronologyEvents.filter((event) => showChronologyEvent(event, settings));
  sections = groupTimeline(works, events, view.year).map(renderSection);
  const buttons = document.createDocumentFragment();
  for (const item of sections) {
    if (item.from === null) continue;
    const button = el("button", String(item.from));
    button.type = "button";
    button.setAttribute("aria-label", item.label);
    button.addEventListener("click", () => jumpToYear(item.from));
    item.button = button;
    buttons.append(button);
  }
  $("#years").replaceChildren(buttons);
  $("#periods").replaceChildren(...sections.map(({section}) => section));
  active = undefined;
  syncActive();
}

function restoreTimelineLocation() {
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
  const year = active?.from;
  const keepPosition = $("#timeline-axis").getBoundingClientRect().top <= $(".visit-header").getBoundingClientRect().bottom;
  view = {step: Number($("#step").value), year: keepPosition ? year : undefined};
  renderTimeline();
  if (keepPosition && year !== undefined) {
    jumpToYear(year);
  } else if (view.step !== initialStep) {
    history.replaceState(null, "", "#step=" + view.step);
  } else {
    history.replaceState(null, "", location.pathname + location.search);
  }
}

async function initializeTimeline() {
  if (loading) return;
  loading = true;
  $("#retry").hidden = true;
  $("#load-status").textContent = "資料を読み込んでいます…";
  try {
    const preview = new URLSearchParams(location.search).get("preview") === "1";
    const [works, settings] = await Promise.all([loadVisitWorks(), loadVisitSettings({preview})]);
    setupVisitorEventFilters(settings.timelineEvents);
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

$("#previous").addEventListener("click", () => jumpToYear(sections[sections.indexOf(active) - 1].from));
$("#next").addEventListener("click", () => jumpToYear(sections[sections.indexOf(active) + 1].from));
$("#year-jump").addEventListener("submit", (event) => {
  event.preventDefault();
  jumpToYear($("#jump-year").valueAsNumber);
});
$("#undated").addEventListener("click", () => jumpToYear(null));
$("#step").addEventListener("change", updateFilters);
$("#images").addEventListener("change", updateFilters);
$("#event-filter-fields").addEventListener("change", updateFilters);
$("#retry").addEventListener("click", initializeTimeline);
window.addEventListener("scroll", () => {
  if (sections.length && !scrollFrame) scrollFrame = requestAnimationFrame(syncActive);
}, {passive: true});
window.addEventListener("hashchange", () => { if (bounds) restoreTimelineLocation(); });
wireVisitDialog();
initializeTimeline();
