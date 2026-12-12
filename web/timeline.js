"use strict";

const timelineSteps = [[1, "1年"], [5, "5年"], [10, "10年"], [50, "50年"]];
const timelinePriorities = [
  ["image", "画像ありを優先"], ["measured", "寸法がわかる資料を優先"],
  ["oldest", "制作年が古い順"], ["newest", "制作年が新しい順"], ["title", "作品名順"],
];
const defaultTimelinePeriod = {shown: 8, rangesOpen: true};
const timeline = {
  step: 5, group: "すべて", imagesOnly: false, showRanges: true,
  anchor: 1910, opened: new Map(), collapsed: new Set(), priority: "image",
  undatedShown: 16, undatedOpen: false, scrollLeft: null,
  selectedTags: new Map(), tagOptions: new Map(),
};
const timelinePage = defaultTimelinePeriod.shown;
const chronologyById = new Map(chronologyEvents.map((event) => [event.id, event]));
let timelineEventSettings = defaultChronologySettings;
let timelineIndex;
let timelineBounds;
let timelineObserver;

function timelineYearRange() {
  if (timelineBounds) return timelineBounds;
  let min = Math.min(...chronologyEvents.map((event) => event.year));
  let max = Math.max(...chronologyEvents.map((event) => event.year), new Date().getFullYear());
  for (const work of state.works) {
    if (work.first_year === null) continue;
    min = Math.min(min, work.first_year);
    max = Math.max(max, work.last_year);
  }
  timelineBounds = {min: Math.floor(min / 50) * 50, max};
  return timelineBounds;
}

function timelinePeriod(year) {
  return Math.floor(year / timeline.step) * timeline.step;
}

function restoreTimeline() {
  try {
    const saved = JSON.parse(localStorage.getItem("kcua-timeline") || "null");
    if (!saved) return;
    const categories = Array.isArray(saved.tracks) ? defaultChronologySettings.categories.filter((key) =>
      saved.tracks.includes(key === "kyotoArt" || key === "nihonga" ? "art" : key)) : defaultChronologySettings.categories;
    timelineEventSettings = normalizeChronologySettings(saved.events) || {...defaultChronologySettings, categories};
    if (typeof saved.showRanges === "boolean") timeline.showRanges = saved.showRanges;
    if (timelinePriorities.some(([priority]) => priority === saved.priority)) timeline.priority = saved.priority;
    if (timelineSteps.some(([step]) => step === saved.step)) setTimelineStep(saved.step);
  } catch { /* Browser settings are optional. */ }
}

function saveTimeline() {
  try {
    localStorage.setItem("kcua-timeline", JSON.stringify({
      step: timeline.step, showRanges: timeline.showRanges, priority: timeline.priority, events: timelineEventSettings,
    }));
  } catch { /* Browser settings are optional. */ }
}

function timelineWorks() {
  const tags = [...timeline.selectedTags.keys()];
  const key = JSON.stringify([timeline.group, timeline.imagesOnly, timeline.priority, tags]);
  if (timelineIndex?.key === key) return timelineIndex;
  const years = new Map();
  const spans = [];
  const undated = [];
  for (const work of state.works) {
    if (timeline.group !== "すべて" && !work.groups.includes(timeline.group)) continue;
    if (timeline.imagesOnly && !work.image) continue;
    if (!matchesTags(work, tags)) continue;
    if (work.first_year === null) undated.push(work);
    else if (work.first_year !== work.last_year) spans.push(work);
    else {
      if (!years.has(work.first_year)) years.set(work.first_year, []);
      years.get(work.first_year).push(work);
    }
  }
  spans.sort(compareTimelineWorks);
  undated.sort(compareTimelineWorks);
  timelineIndex = {key, years, spans, undated};
  return timelineIndex;
}

function compareTimelineWorks(a, b) {
  const priority = timeline.priority;
  if (priority === "title") return titleOf(a).localeCompare(titleOf(b), "ja") || a.id.localeCompare(b.id);
  const first = priority === "measured" ? Number(Boolean(comparisonReason(a))) - Number(Boolean(comparisonReason(b)))
    : priority === "oldest" ? (a.first_year ?? Infinity) - (b.first_year ?? Infinity)
    : priority === "newest" ? (b.last_year ?? -Infinity) - (a.last_year ?? -Infinity)
    : Number(Boolean(b.image)) - Number(Boolean(a.image));
  return first || (a.first_year ?? Infinity) - (b.first_year ?? Infinity) || a.id.localeCompare(b.id);
}

function timelineExact(from, to) {
  const list = [];
  const {years} = timelineWorks();
  for (let year = from; year <= to; year++) list.push(...(years.get(year) || []));
  return list.sort(compareTimelineWorks);
}

function timelineCard(work, highlighted = false) {
  return `<article class="chrono-work${highlighted ? " is-highlight" : ""}" data-timeline-card="${work.id}">
    <button class="chrono-image" aria-label="${escape(titleOf(work))}の資料詳細" type="button" data-detail="${work.id}">${imageMarkup(work)}</button>
    <div class="chrono-work-body">
      <p class="chrono-work-date">${escape(dateOf(work))}</p>
      <h3>${detailButton(work)}</h3>
      <p class="chrono-artist">${escape(artistOf(work))}</p>
      <div class="chrono-work-actions">
        <button type="button" data-shortlist="${work.id}" aria-pressed="${noteOf(work.id).shortlisted}">${noteOf(work.id).shortlisted ? "候補に保存済み" : "候補に追加"}</button>
        <button type="button" data-compare="${work.id}" aria-pressed="${selected(work.id)}">${selected(work.id) ? "比較に追加済み" : "比較に追加"}</button>
        ${addToListButton(work.id)}
      </div>
    </div>
  </article>`;
}

function timelineEventButton(event, active) {
  const importance = chronologyImportance[event.importance];
  return `<button type="button" class="chrono-event" data-chrono-event="${event.id}" data-importance="${event.importance}"
    title="${escape(event.title)}（${importance}）" aria-pressed="${active === event.id}">
    <span>${event.year}</span><strong>${escape(event.title)}</strong><span class="sr-only">（${importance}）</span></button>`;
}

function timelineTrackEvents(events, track, active) {
  const items = events.filter((event) => event.track === track);
  const [featured, remaining] = chronologyPreview(items, timelineEventSettings.previewCount, active);
  return `<div class="chrono-track chrono-track-${track}">
    ${featured.map((event) => timelineEventButton(event, active)).join("")}
    ${remaining.length ? `<details class="chrono-overflow"><summary>ほか ${remaining.length}件</summary>
      <div>${remaining.map((event) => timelineEventButton(event, active)).join("")}</div></details>` : ""}
  </div>`;
}

function timelineEventDetail(event, details) {
  const [label, url] = chronologySources[event.source];
  return `<article class="chrono-event-detail" data-event-detail="${event.id}">
    <small>${event.year}年 ${eraLabel(event.year)} ・ ${chronologyTracks[event.track]} ・ ${chronologyImportance[event.importance]}</small>
    <h3>${escape(event.title)}</h3><p>${escape(event.description)}</p>
    <a href="${escape(url)}" target="_blank" rel="noopener">${escape(label)}</a>
    ${timeline.step > 1 ? `<div><button type="button" data-chrono-year-filter="${event.id}" aria-pressed="${Boolean(details.onlyEventYear)}">
      ${details.onlyEventYear ? "期間全体の資料を表示" : "出来事の年の資料だけ表示"}</button></div>` : ""}
  </article>`;
}

function chronologyPeriodBody(body, from, to, details) {
  const event = chronologyById.get(details.event);
  const start = event && details.onlyEventYear ? event.year : from;
  const end = event && details.onlyEventYear ? event.year : to;
  const first = timelineExact(start, end);
  const matching = timeline.showRanges ? timelineWorks().spans.filter((work) => work.first_year <= end && work.last_year >= start) : [];
  const highlighted = details.work;
  function withHighlight(works, shown) {
    const sample = works.slice(0, shown);
    if (highlighted && !sample.some((work) => work.id === highlighted)) {
      const work = works.find((item) => item.id === highlighted);
      if (work) sample.unshift(work);
    }
    return sample;
  }
  const exact = withHighlight(first, details.shown);
  const ranges = details.rangesOpen ? withHighlight(matching, details.rangeShown || timelinePage) : [];
  function list(works, key) {
    return dimensions.enabled ? `<div data-chrono-board="${key}"></div>`
      : works.map((work) => timelineCard(work, work.id === highlighted)).join("");
  }
  body.innerHTML = `${event ? timelineEventDetail(event, details) : ""}
    <h3 class="chrono-stack-title">${start === end ? `${start}年の資料` : "この期間の資料"} <span>${number.format(first.length)}件</span></h3>
    ${exact.length ? list(exact, "exact") : `<p class="chrono-empty">${timeline.selectedTags.size
      ? "条件に合う単年の資料はありません。" : "制作年をこの期間に特定できる資料はありません。"}</p>`}
    ${details.shown < first.length ? `<button type="button" class="chrono-more" data-chrono-more="${from}">資料をさらに表示</button>` : ""}
    ${matching.length ? `<details class="chrono-ranges" ${details.rangesOpen ? "open" : ""} data-chrono-ranges="${from}">
      <summary>年代幅が重なる資料 ${number.format(matching.length)}件</summary>
      <p class="chrono-empty">同じ資料が複数の期間に現れることがあります。</p>
      ${ranges.length ? list(ranges, "range") : ""}
      ${details.rangesOpen && matching.length > (details.rangeShown || timelinePage) ?
        `<button type="button" class="chrono-more" data-chrono-range-more="${from}">資料をさらに表示</button>` : ""}
    </details>` : ""}`;
  if (dimensions.enabled) {
    for (const [kind, works] of [["exact", exact], ["range", ranges]]) {
      const target = body.querySelector(`[data-chrono-board="${kind}"]`);
      if (target) renderDimensionBoard(target, works, `timeline:${timeline.step}:${from}:${kind}`, dimensions.layout, highlighted);
    }
  }
}

function timelinePeriodDetails(from, available) {
  if (timeline.collapsed.has(from)) return null;
  return timeline.opened.get(from) || (available ? defaultTimelinePeriod : null);
}

function chronologyColumn(from, to, events) {
  const {years: worksByYear, spans} = timelineWorks();
  let count = 0;
  for (let year = from; year <= to; year++) count += worksByYear.get(year)?.length || 0;
  const available = count > 0 || (timeline.showRanges && spans.some((work) => work.first_year <= to && work.last_year >= from));
  const details = timelinePeriodDetails(from, available);
  const years = from === to ? `${from}年` : `${from}–${to}`;
  const eras = from === to ? eraLabel(from) : `${eraLabel(from)} 〜 ${eraLabel(to)}`;
  return `<section class="chrono-column${details ? " is-expanded" : ""}" data-chrono-column="${from}" data-available="${available}">
    <button type="button" class="chrono-period" data-chrono-period="${from}" aria-controls="chrono-works-${from}" aria-expanded="${Boolean(details)}">
      <strong>${years}</strong><span class="chrono-eras">${eras}</span>
      <span class="chrono-period-bottom"><span>単年 ${number.format(count)}件</span><span aria-hidden="true">${details ? "閉じる" : "開く"}</span></span>
    </button>
    ${visibleChronologyTracks(timelineEventSettings).map((track) => timelineTrackEvents(events, track, details?.event)).join("")}
    <div class="chrono-works" id="chrono-works-${from}" ${details ? "" : "hidden"}></div>
  </section>`;
}

function drawTimelineAxis() {
  timelineObserver?.disconnect();
  const scroll = $("#chronoScroll");
  const {min, max} = timelineYearRange();
  const tracks = visibleChronologyTracks(timelineEventSettings);
  for (const details of timeline.opened.values()) {
    const event = chronologyById.get(details.event);
    if (details.event && (!event || !showChronologyEvent(event, timelineEventSettings))) {
      delete details.event;
      details.onlyEventYear = false;
    }
  }
  const tagged = new Map();
  for (const event of chronologyEvents) {
    if (!showChronologyEvent(event, timelineEventSettings)) continue;
    const year = timelinePeriod(event.year);
    if (!tagged.has(year)) tagged.set(year, []);
    tagged.get(year).push(event);
  }
  const columns = [];
  for (let from = timelinePeriod(min); from <= max; from += timeline.step) {
    const to = Math.min(max, from + timeline.step - 1);
    columns.push(chronologyColumn(from, to, tagged.get(from) || []));
  }
  const rowLabels = tracks.map((track) => `<div class="chrono-track chrono-track-${track}">${chronologyTracks[track]}</div>`).join("");
  const rows = ["var(--chrono-axis-height)", ...tracks.map(() => "var(--chrono-track-height)"), "1fr"].join(" ");
  scroll.innerHTML = `<div class="chrono-grid" style="--chrono-rows:${rows};--chrono-event-count:${timelineEventSettings.previewCount}">
    <div class="chrono-axis-labels"><div class="chrono-axis-caption">西暦<br>元号</div>${rowLabels}<div class="chrono-axis-docs">収蔵資料</div></div>
    ${columns.join("")}
  </div>`;
  if (timeline.scrollLeft !== null) scroll.scrollLeft = timeline.scrollLeft;
  else scrollToTimelineYear(timeline.anchor, false);
  timelineObserver = new IntersectionObserver((entries, observer) => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      const body = target.querySelector(".chrono-works");
      if (!body.hidden && !body.hasChildNodes()) refreshTimelineColumn(Number(target.dataset.chronoColumn));
    }
  }, {root: scroll, rootMargin: "0px 200px"});
  for (const column of scroll.querySelectorAll(".chrono-column.is-expanded")) timelineObserver.observe(column);
}

function displayUndatedWorks() {
  const details = $("#chronoUndated");
  const {undated} = timelineWorks();
  details.querySelector("summary").textContent = `年代未特定の資料 ${number.format(undated.length)}件`;
  const list = details.querySelector(".chrono-undated-list");
  const works = timeline.undatedOpen ? undated.slice(0, timeline.undatedShown) : [];
  list.classList.toggle("is-dimension-grid", dimensions.enabled);
  if (dimensions.enabled && works.length) renderDimensionBoard(list, works, "timeline:undated");
  else list.innerHTML = works.map((work) => timelineCard(work)).join("");
  $("#chronoUndatedMore").hidden = !timeline.undatedOpen || undated.length <= timeline.undatedShown;
}

function renderTimelineTagFilters() {
  let works = [];
  if (!$("#chronoTagFilters").hidden) {
    const {years, spans, undated} = timelineWorks();
    works = [...years.values()].flat().concat(undated, timeline.showRanges ? spans : []);
  }
  renderTagFilters(works, "chrono");
}

function renderTimeline(preserveScroll = true) {
  const {min, max} = timelineYearRange();
  const previous = preserveScroll ? $("#chronoScroll") : null;
  if (previous?.clientWidth && timeline.scrollLeft !== null) timeline.scrollLeft = previous.scrollLeft;
  const previousWidth = previous?.querySelector(".chrono-column")?.offsetWidth;
  const periodOffset = previousWidth && previous.classList.contains("chrono-measured") !== dimensions.enabled && timeline.scrollLeft !== null
    ? previous.scrollLeft / previousWidth : null;
  const content = $("#timelineContent");
  content.style.setProperty("--display-scale", dimensions.enabled ? 1 : displaySize() / 100);
  content.style.setProperty("--dimension-unit", `${dimensions.scale}px`);
  content.innerHTML = `<div class="chrono-controls">
    <form id="chronoJump" class="chrono-jump">
      <label class="form-stack">西暦で移動<input id="chronoYear" name="year" type="number" inputmode="numeric" min="${min}" max="${max}" value="${timeline.anchor}" required></label>
      <button type="submit" class="primary">移動</button>
    </form>
    <label class="form-stack">目盛<select id="chronoStep">${options(timelineSteps, timeline.step)}</select></label>
    <label class="form-stack">資料の分類<select id="chronoGroup">${options(categories.map((group) => [group, group]), timeline.group)}</select></label>
    <label class="form-stack">資料の表示順<select id="chronoPriority">${options(timelinePriorities, timeline.priority)}</select></label>
    <label class="checkbox"><input type="checkbox" id="chronoImages" ${timeline.imagesOnly ? "checked" : ""}>画像あり</label>
  </div>
  <div class="chrono-tools">
    <button type="button" id="openChronoSettings" aria-haspopup="dialog">出来事の設定</button>
    <label class="checkbox"><input type="checkbox" id="chronoRanges" ${timeline.showRanges ? "checked" : ""}>年代幅のある資料も表示</label>
    <div class="chrono-scroll-buttons">
      <button type="button" data-chrono-scroll="-1">前の年代へ</button><button type="button" data-chrono-scroll="1">後の年代へ</button>
    </div>
  </div>
  ${dimensionToolbar()}
  <div class="chrono-scroll${dimensions.enabled ? " chrono-measured" : ""}" id="chronoScroll" tabindex="0" aria-label="横にスクロールして年代を見る"></div>
  <details class="chrono-undated" id="chronoUndated" ${timeline.undatedOpen ? "open" : ""}><summary></summary>
    <div class="chrono-undated-list"></div>
    <button type="button" id="chronoUndatedMore" hidden>さらに表示</button>
  </details>`;
  const scroll = $("#chronoScroll");
  scroll.addEventListener("scroll", () => { timeline.scrollLeft = scroll.scrollLeft; }, {passive: true});
  $("#chronoUndated").addEventListener("toggle", (event) => {
    timeline.undatedOpen = event.currentTarget.open;
    displayUndatedWorks();
  });
  drawTimelineAxis();
  if (periodOffset !== null) {
    timeline.scrollLeft = periodOffset * scroll.querySelector(".chrono-column").offsetWidth;
    scroll.scrollLeft = timeline.scrollLeft;
  }
  displayUndatedWorks();
  renderTimelineTagFilters();
}

function resizeTimelineWorks(size) {
  const scroll = $("#chronoScroll");
  const column = scroll.querySelector(".chrono-column");
  const offset = column && scroll.scrollLeft / column.getBoundingClientRect().width;
  $("#timelineContent").style.setProperty("--display-scale", size / 100);
  if (column) {
    scroll.scrollLeft = offset * column.getBoundingClientRect().width;
    timeline.scrollLeft = scroll.scrollLeft;
  }
}

function scrollToTimelineYear(year, smooth = true) {
  const scroll = $("#chronoScroll");
  const column = $(`[data-chrono-column="${timelinePeriod(year)}"]`);
  if (!column) return;
  const offset = $(".chrono-axis-labels").offsetWidth;
  const previous = Math.max(0, Math.floor((scroll.clientWidth - offset - column.offsetWidth) * .36 / column.offsetWidth));
  const animated = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  scroll.scrollTo({left: column.offsetLeft - offset - previous * column.offsetWidth,
    behavior: animated ? "smooth" : "instant"});
  if (!animated) timeline.scrollLeft = scroll.scrollLeft;
}

function refreshTimelineColumn(from) {
  const column = $(`[data-chrono-column="${from}"]`);
  if (!column) return;
  const details = timelinePeriodDetails(from, column.dataset.available === "true");
  const button = column.querySelector(".chrono-period");
  button.setAttribute("aria-expanded", Boolean(details));
  button.querySelector(".chrono-period-bottom span:last-child").textContent = details ? "閉じる" : "開く";
  column.classList.toggle("is-expanded", Boolean(details));
  for (const trigger of column.querySelectorAll("[data-chrono-event]")) {
    trigger.setAttribute("aria-pressed", Number(trigger.dataset.chronoEvent) === details?.event);
  }
  const body = column.querySelector(".chrono-works");
  body.hidden = !details;
  if (details) chronologyPeriodBody(body, from, Math.min(timelineYearRange().max, from + timeline.step - 1), details);
  else body.replaceChildren();
  wireTimelineRange(body, from);
}

function wireTimelineRange(body, from) {
  const details = body.querySelector("[data-chrono-ranges]");
  if (!details) return;
  details.addEventListener("toggle", () => {
    const selected = timeline.opened.get(from) || {...defaultTimelinePeriod};
    if (!details.isConnected || selected.rangesOpen === details.open) return;
    selected.rangesOpen = details.open;
    timeline.opened.set(from, selected);
    refreshTimelineColumn(from);
    $(`#chrono-works-${from} .chrono-ranges summary`)?.focus({preventScroll: true});
  });
}

function setTimelineStep(step) {
  if (timeline.step === step) return;
  const previous = [...timeline.opened];
  timeline.step = step;
  const next = new Map();
  const anchors = previous.sort(([a], [b]) => Number(timelinePeriod(a) === timelinePeriod(timeline.anchor)) -
    Number(timelinePeriod(b) === timelinePeriod(timeline.anchor)));
  for (const [old, details] of anchors) {
    const originalYear = chronologyById.get(details.event)?.year ?? details.targetYear ?? old;
    next.set(timelinePeriod(originalYear), details);
  }
  timeline.opened = next;
  timeline.collapsed.clear();
  timeline.scrollLeft = null;
}

function gotoTimelineYear(year, work = null) {
  const from = timelinePeriod(year);
  timeline.anchor = year;
  const active = timeline.opened.get(from) || {...defaultTimelinePeriod};
  let redrawControls = false;
  if (work) {
    active.work = work.id;
    active.rangesOpen = true;
    if (work.first_year !== work.last_year && !timeline.showRanges) {
      timeline.showRanges = true;
      redrawControls = true;
    }
    if (timeline.group !== "すべて" && !work.groups.includes(timeline.group)) {
      timeline.group = "すべて";
      redrawControls = true;
    }
    if (timeline.imagesOnly && !work.image) {
      timeline.imagesOnly = false;
      redrawControls = true;
    }
    if (!matchesTags(work, [...timeline.selectedTags.keys()])) {
      timeline.selectedTags.clear();
      $("#chronoTagQuery").value = "";
      redrawControls = true;
    }
    delete active.event;
    active.onlyEventYear = false;
  } else if (active.event && chronologyById.get(active.event).year !== year) {
    delete active.event;
    active.onlyEventYear = false;
  }
  active.targetYear = year;
  timeline.collapsed.delete(from);
  timeline.opened.set(from, active);
  if (state.route !== "timeline") {
    timeline.scrollLeft = null;
    navigateView("timeline", false);
  } else {
    if (redrawControls) renderTimeline();
    else refreshTimelineColumn(from);
    $("#chronoYear").value = year;
    scrollToTimelineYear(year);
  }
}

function handleTimelineClick(button) {
  const action = button.dataset;
  if (action.chronoScroll) {
    const scroll = $("#chronoScroll");
    scroll.scrollBy({left: Number(action.chronoScroll) * scroll.clientWidth * .72,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    return;
  }
  if (action.chronoPeriod) {
    const year = Number(action.chronoPeriod);
    timeline.anchor = year;
    $("#chronoYear").value = year;
    if (button.getAttribute("aria-expanded") === "true") timeline.collapsed.add(year);
    else {
      timeline.collapsed.delete(year);
      if (!timeline.opened.has(year)) timeline.opened.set(year, {...defaultTimelinePeriod, targetYear: year});
    }
    refreshTimelineColumn(year);
  }
  if (action.chronoEvent) {
    const event = chronologyById.get(Number(action.chronoEvent));
    const year = timelinePeriod(event.year);
    timeline.anchor = event.year;
    $("#chronoYear").value = event.year;
    timeline.collapsed.delete(year);
    timeline.opened.set(year, {...defaultTimelinePeriod, event: event.id, onlyEventYear: true, targetYear: event.year});
    refreshTimelineColumn(year);
    button.closest(".chrono-overflow")?.removeAttribute("open");
  }
  if (action.chronoYearFilter) {
    const event = chronologyById.get(Number(action.chronoYearFilter));
    const year = timelinePeriod(event.year);
    const details = timeline.opened.get(year);
    details.onlyEventYear = !details.onlyEventYear;
    refreshTimelineColumn(year);
    $(`[data-chrono-year-filter="${event.id}"]`)?.focus({preventScroll: true});
  }
  if (action.chronoMore || action.chronoRangeMore) {
    const year = Number(action.chronoMore || action.chronoRangeMore);
    const details = timeline.opened.get(year) || {...defaultTimelinePeriod};
    if (action.chronoMore) details.shown += timelinePage;
    else details.rangeShown = (details.rangeShown || timelinePage) + timelinePage;
    timeline.opened.set(year, details);
    refreshTimelineColumn(year);
    const key = action.chronoMore ? "data-chrono-more" : "data-chrono-range-more";
    ($(`[${key}="${year}"]`) || $(`[data-chrono-period="${year}"]`))?.focus({preventScroll: true});
  }
  if (button.id === "chronoUndatedMore") {
    timeline.undatedShown += 16;
    displayUndatedWorks();
  }
}

function handleTimelineChange(input) {
  if (input.id === "chronoStep") {
    setTimelineStep(Number(input.value));
  } else if (input.id === "chronoGroup") {
    timeline.group = input.value;
    timeline.undatedShown = 16;
  } else if (input.id === "chronoImages") {
    timeline.imagesOnly = input.checked;
    timeline.undatedShown = 16;
  } else if (input.id === "chronoRanges") {
    timeline.showRanges = input.checked;
  } else if (input.id === "chronoPriority") {
    timeline.priority = input.value;
    resetDimensionOrder("timeline:");
  } else {
    return;
  }
  if (input.id !== "chronoStep") timeline.scrollLeft = $("#chronoScroll").scrollLeft;
  saveTimeline();
  drawTimelineAxis();
  displayUndatedWorks();
  renderTimelineTagFilters();
}

function bindTimelineSettings() {
  const dialog = $("#chronoSettingsDialog");
  const fields = $("#chronoSettingsFields");
  fields.innerHTML = chronologyFields();
  $("#timelineContent").addEventListener("click", (event) => {
    if (event.target.id !== "openChronoSettings") return;
    fillChronologyFields(fields, timelineEventSettings);
    dialog.showModal();
  });
  $("#closeChronoSettings").addEventListener("click", () => dialog.close());
  $("#resetChronoSettings").addEventListener("click", () => fillChronologyFields(fields, defaultChronologySettings));
  $("#chronoSettingsForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = readChronologyFields(fields);
    if (!settings) return;
    timelineEventSettings = settings;
    timeline.scrollLeft = $("#chronoScroll").scrollLeft;
    saveTimeline();
    drawTimelineAxis();
    dialog.close();
  });
}
