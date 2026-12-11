"use strict";

const initialYear = 1910;
const initialStep = 5;
const batchSize = 16;
const imageOptions = {trim: true, showDate: true};
const trackInputs = [...document.querySelectorAll("[name=track]")];
const eventsById = new Map(chronologyEvents.map((event) => [event.id, event]));
const worksById = new Map();
let datedWorks = [], undatedWorks = [], bounds, periods, view, exactWorks, rangeWorks;
let loading = false, lastDatedYear = initialYear;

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
  const step = Number(params.get("step"));
  const work = worksById.get(params.get("work"));
  const requested = params.get("year");
  const requestedYear = requested === "undated" ? null :
    /^\d{1,4}$/.test(requested ?? "") ? Number(requested) : initialYear;
  const target = work ? work.firstYear : requestedYear;
  const year = target === null ? null : Math.max(bounds.min, Math.min(bounds.max, target));
  const event = eventsById.get(Number(params.get("event")));
  view = {year, step: [1, 5, 10, 50].includes(step) ? step : initialStep, event: null, work};
  if (year !== null) lastDatedYear = year;
  if (!work && event && year !== null && event.year >= startOfPeriod(year) && event.year <= endOfPeriod(year)) view.event = event;
  if (work && !work.image) $("#images").checked = false;
  if (view.event) trackInputs.find((input) => input.value === event.track).checked = true;
}

function saveTimelineLocation() {
  const params = new URLSearchParams({year: view.year ?? "undated"});
  if (view.step !== initialStep) params.set("step", view.step);
  if (view.event) params.set("event", view.event.id);
  if (view.work) params.set("work", view.work.id);
  history.replaceState(null, "", "#" + params);
}

function getPeriods() {
  const starts = new Set(chronologyEvents.map(({year}) => startOfPeriod(year)));
  const bucket = (year) => Math.floor(year / view.step) * view.step;
  for (const {firstYear, lastYear} of datedWorks) {
    for (let year = bucket(firstYear); year <= lastYear; year += view.step) starts.add(Math.max(bounds.min, year));
  }
  return [...starts].sort((a, b) => a - b);
}

function renderAxis() {
  const from = view.year === null ? null : startOfPeriod(view.year);
  const options = from === null || periods.includes(from) ? periods : [...periods, from].sort((a, b) => a - b);
  const rail = $("#years");
  rail.replaceChildren(...options.map((year) => {
    const to = endOfPeriod(year);
    const button = el("button", String(year));
    button.type = "button";
    button.dataset.year = year;
    button.setAttribute("aria-label", periodLabel(year, to));
    if (year === from) button.setAttribute("aria-current", "true");
    return button;
  }));
  const current = rail.querySelector("[aria-current]");
  if (current) rail.scrollLeft = current.offsetLeft + (current.offsetWidth - rail.clientWidth) / 2;
  $("#previous").disabled = from === null || !periods.some((year) => year < from);
  $("#next").disabled = from === null || !periods.some((year) => year > from);
}

function appendWorks(container, works, offset) {
  for (const work of works.slice(offset, offset + batchSize)) {
    const card = tile(work, imageOptions);
    if (work === view.work) card.classList.add("highlighted");
    container.append(card);
  }
}

function renderWorks(works, container, more) {
  container.replaceChildren();
  appendWorks(container, works, 0);
  more.hidden = works.length <= batchSize;
}

function showMore(works, container, more) {
  const offset = container.childElementCount;
  appendWorks(container, works, offset);
  more.hidden = container.childElementCount >= works.length;
  container.children[offset]?.focus();
}

function putLinkedWorkFirst(works) {
  const index = works.indexOf(view.work);
  if (index > 0) works.unshift(...works.splice(index, 1));
  return works;
}

function renderEvents(from, to) {
  const tracks = trackInputs.filter((input) => input.checked).map((input) => input.value);
  const events = chronologyEvents.filter((event) => tracks.includes(event.track) && event.year >= from && event.year <= to);
  $("#events").replaceChildren(...events.map((event) => {
    const entry = el("li", "", "timeline-event");
    const button = el("button", "", "event-button");
    const active = view.event === event;
    button.type = "button";
    button.dataset.event = event.id;
    button.setAttribute("aria-expanded", String(active));
    button.setAttribute("aria-controls", `event-${event.id}`);
    button.append(el("span", `${event.year}年 ・ ${chronologyTracks[event.track]}`, "event-year"), el("strong", event.title));
    const detail = el("div", "", "event-detail");
    detail.id = `event-${event.id}`;
    detail.hidden = !active;
    const [source, url] = chronologySources[event.source];
    const link = el("a", source);
    link.href = url;
    detail.append(el("p", event.description), link);
    entry.append(button, detail);
    return entry;
  }));
  $("#event-empty").hidden = events.length > 0;
}

function renderPeriod({resetRanges = false} = {}) {
  const undated = view.year === null;
  const from = undated ? null : startOfPeriod(view.year);
  const to = undated ? null : endOfPeriod(view.year);
  const year = view.event?.year;
  const start = year ?? from, end = year ?? to;
  const imagesOnly = $("#images").checked;
  const visible = (work) => !imagesOnly || work.image;
  const eraStart = undated ? "" : eraLabel(from);
  const eraEnd = undated ? "" : eraLabel(to);
  $("#period-title").textContent = undated ? "制作年不詳" : periodLabel(from, to);
  $("#period-era").textContent = eraStart === eraEnd ? eraStart : `${eraStart} — ${eraEnd}`;
  $("#jump-year").value = view.year ?? "";
  $("#step").value = view.step;
  $("#undated").setAttribute("aria-pressed", String(undated));
  $("#all-period").hidden = !view.event;
  $("#works-title").textContent = undated ? "制作年がわかっていない作品" :
    view.event ? `${year}年の作品` : "この時期の作品";
  $("#jump-to-events").hidden = undated;
  $("#period-history").hidden = undated;
  if (!undated) renderEvents(from, to);

  exactWorks = putLinkedWorkFirst(undated ? undatedWorks.filter(visible) : datedWorks.filter((work) =>
    work.firstYear === work.lastYear && work.firstYear >= start && work.firstYear <= end && visible(work)));
  rangeWorks = undated ? [] : putLinkedWorkFirst(datedWorks.filter((work) => work.firstYear !== work.lastYear &&
    work.firstYear <= end && work.lastYear >= start && visible(work)));
  $("#work-status").textContent = exactWorks.length ? `${nf.format(exactWorks.length)}件` :
    rangeWorks.length ? "制作年が単年で記録されている作品はありません。" : "表示条件に合う作品はありません。";
  const ranges = $("#range-panel");
  ranges.hidden = !rangeWorks.length;
  if (resetRanges) ranges.open = !exactWorks.length || rangeWorks.includes(view.work);
  $("#range-title").textContent = `制作年代に幅のある作品（${nf.format(rangeWorks.length)}件）`;
  renderWorks(exactWorks, $("#exact"), $("#more-exact"));
  renderWorks(rangeWorks, $("#ranges"), $("#more-ranges"));
}

function selectYear(year) {
  if (year !== null) lastDatedYear = year;
  view = {...view, year, event: null, work: null};
  saveTimelineLocation();
  renderAxis();
  renderPeriod({resetRanges: true});
}

function selectEvent(event) {
  view.event = view.event === event ? null : event;
  if (view.event) lastDatedYear = view.year = event.year;
  view.work = null;
  saveTimelineLocation();
  renderPeriod({resetRanges: true});
  if (event) document.querySelector(`[data-event="${event.id}"]`)?.focus({preventScroll: true});
}

function restoreTimelineLocation() {
  readTimelineLocation();
  periods = getPeriods();
  renderAxis();
  renderPeriod({resetRanges: true});
  const linked = $(".timeline-gallery .highlighted");
  if (linked) requestAnimationFrame(() => {
    if (!linked.isConnected) return;
    linked.focus({preventScroll: true});
    linked.scrollIntoView({block: "nearest"});
  });
}

async function initializeTimeline() {
  if (loading) return;
  loading = true;
  $("#retry").hidden = true;
  $("#load-status").textContent = "資料を読み込んでいます…";
  try {
    const works = await loadVisitWorks();
    const years = chronologyEvents.map((event) => event.year);
    bounds = {min: Math.min(...years), max: Math.max(...years)};
    for (const work of works) {
      worksById.set(work.id, work);
      if (work.firstYear === null) undatedWorks.push(work);
      else {
        datedWorks.push(work);
        bounds.min = Math.min(bounds.min, work.firstYear);
        bounds.max = Math.max(bounds.max, work.lastYear);
      }
    }
    datedWorks.sort((a, b) => a.firstYear - b.firstYear || a.id.localeCompare(b.id));
    $("#jump-year").min = bounds.min;
    $("#jump-year").max = bounds.max;
    $("#visit-timeline").hidden = false;
    restoreTimelineLocation();
    $("#load-status").hidden = true;
  } catch {
    worksById.clear();
    datedWorks = [];
    undatedWorks = [];
    bounds = null;
    $("#visit-timeline").hidden = true;
    $("#load-status").textContent = "目録を読み込めませんでした。接続を確認してから、もう一度お試しください。";
    $("#retry").hidden = false;
  } finally {
    loading = false;
  }
}

$("#years").addEventListener("click", (event) => {
  const button = event.target.closest("[data-year]");
  if (!button) return;
  selectYear(Number(button.dataset.year));
  $("#years [aria-current]").focus({preventScroll: true});
});
$("#previous").addEventListener("click", () => {
  selectYear(periods.findLast((year) => year < startOfPeriod(view.year)));
  if ($("#previous").disabled) $("#years [aria-current]").focus({preventScroll: true});
});
$("#next").addEventListener("click", () => {
  selectYear(periods.find((year) => year > startOfPeriod(view.year)));
  if ($("#next").disabled) $("#years [aria-current]").focus({preventScroll: true});
});
$("#year-jump").addEventListener("submit", (event) => {
  event.preventDefault();
  selectYear($("#jump-year").valueAsNumber);
});
$("#step").addEventListener("change", (event) => {
  view.step = Number(event.target.value);
  periods = getPeriods();
  selectYear(view.year);
});
$("#images").addEventListener("change", () => renderPeriod({resetRanges: true}));
$("#undated").addEventListener("click", () => selectYear(view.year === null ? lastDatedYear : null));
$("#jump-to-events").addEventListener("click", () => $("#events-title").focus());
$("#jump-to-works").addEventListener("click", () => $("#works-title").focus());
$("#events").addEventListener("click", (event) => {
  const button = event.target.closest("[data-event]");
  if (button) selectEvent(eventsById.get(Number(button.dataset.event)));
});
$("#all-period").addEventListener("click", () => selectEvent(view.event));
for (const input of trackInputs) input.addEventListener("change", () => {
  if (view.event?.track === input.value && !input.checked) {
    view.event = null;
    saveTimelineLocation();
  }
  renderPeriod();
});
$("#more-exact").addEventListener("click", () => showMore(exactWorks, $("#exact"), $("#more-exact")));
$("#more-ranges").addEventListener("click", () => showMore(rangeWorks, $("#ranges"), $("#more-ranges")));
$("#retry").addEventListener("click", initializeTimeline);
window.addEventListener("hashchange", () => { if (bounds) restoreTimelineLocation(); });
wireVisitDialog();
initializeTimeline();
