"use strict";

const exhibitHost = $("#exhibit-works");
const exhibitStatus = $("#exhibit-status");
const exhibitRetry = $("#exhibit-retry");
let exhibitSettings = visitDefaultSettings;
let exhibitionWorks = [], displayedWorks = [], exhibitionWalls = [];
let isLoading = false, layoutWidth = 0;
const exhibitFilters = wireVisitFilters({defaultImages: false, onChange() {
  exhibitFilters.save(new URLSearchParams());
  renderExhibit();
}});

function exhibitionWorksFrom(entries, catalogWorks) {
  const exhibit = indexVisitChecklist(entries);
  const catalogById = new Map(catalogWorks.map(work => [work.id, work]));
  return [...exhibit].map(([id, placements]) => {
    const entry = placements[0];
    const work = catalogById.get(id) ?? prepare({
      id, title: entry.title, artist: entry.artist, date_label: entry.year,
    });
    const title = label(entry.title, work.title);
    const artist = label(entry.artist, work.artist);
    const date = label(entry.year, work.date);
    return {
      ...work, title, artist, date, phaseOne: placements,
      ratio: work.image ? work.ratio : Math.max(work.ratio ?? 1.45, 1.45),
      search: canon([work.search, title, artist, date, ...placements.map(item => item.wall)].join(" ")),
    };
  });
}

function rebuildExhibit() {
  const width = exhibitHost.clientWidth;
  if (!width) return;
  layoutWidth = width;
  const focused = document.activeElement?.dataset.work;
  exhibitHost.style.setProperty("--gap", exhibitSettings.gap + "px");
  const buffer = document.createDocumentFragment();
  const tiles = new Map();
  for (const {row, height} of galleryRows(displayedWorks, width, exhibitSettings)) {
    const lane = el("div", "", "gallery-row");
    lane.style.setProperty("--row-height", height + "px");
    for (const work of row) {
      const card = tile(work, {showDate: true, showArtist: true, markExhibit: false,
        trim: exhibitSettings.trim, onOpen: item => details(item, null, exhibitSettings.trim)});
      card.style.width = Math.min(width, artworkRatio(work) * height) + "px";
      tiles.set(work.id, card);
      lane.append(card);
    }
    buffer.append(lane);
  }
  exhibitHost.replaceChildren(buffer);
  tiles.get(focused)?.focus({preventScroll: true});
}

function renderExhibit() {
  if (!exhibitionWorks.length) return;
  displayedWorks = exhibitFilters.apply(exhibitionWorks);
  exhibitStatus.textContent = `出品資料 ${nf.format(exhibitionWorks.length)}点のうち ${nf.format(displayedWorks.length)}点を表示`;
  rebuildExhibit();
}

function jumpToExhibitionWall() {
  const match = /^#wall-(\d+)$/.exec(location.hash);
  if (!match) return;
  const wall = exhibitionWalls[Number(match[1]) - 1];
  const work = displayedWorks.find(item => item.phaseOne.some(placement => placement.wall === wall));
  if (work) exhibitHost.querySelector(`[data-work="${work.id}"]`)?.scrollIntoView({block: "start"});
}

async function loadExhibit() {
  if (isLoading) return;
  isLoading = true;
  exhibitRetry.hidden = true;
  exhibitStatus.textContent = "出品一覧を読み込んでいます…";
  try {
    const checklist = loadVisitChecklist();
    const preview = new URLSearchParams(location.search).get("preview") === "1";
    const [entries, catalogResult, settings] = await Promise.all([
      checklist,
      loadVisitWorks(checklist).then(works => ({works}), () => ({works: [], failed: true})),
      loadVisitSettings({preview}),
    ]);
    exhibitSettings = settings;
    applyVisitTypography(settings);
    exhibitionWalls = [...new Set(entries.map(entry => entry.wall))];
    exhibitionWorks = exhibitionWorksFrom(entries, catalogResult.works);
    exhibitFilters.setTags(exhibitionWorks);
    renderExhibit();
    jumpToExhibitionWall();
    exhibitRetry.hidden = !catalogResult.failed;
    if (catalogResult.failed) exhibitStatus.textContent += "。目録に接続できないため出品表の情報を表示しています。";
  } catch {
    exhibitStatus.textContent = "出品一覧を読み込めませんでした。";
    exhibitRetry.hidden = false;
  } finally {
    isLoading = false;
  }
}

new ResizeObserver(() => {
  if (exhibitHost.clientWidth !== layoutWidth) rebuildExhibit();
}).observe(exhibitHost);
window.addEventListener("hashchange", () => {
  exhibitFilters.restore();
  renderExhibit();
  jumpToExhibitionWall();
});
exhibitRetry.addEventListener("click", loadExhibit);
wireVisitDialog();
loadExhibit();
