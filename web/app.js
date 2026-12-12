"use strict";

const $ = (selector) => document.querySelector(selector);
const all = (selector) => Array.from(document.querySelectorAll(selector));
const number = new Intl.NumberFormat("ja-JP");
const scopes = {
  A: ["卒業制作", "卒業作品（美工図案科）"],
  B: ["卒業制作", "卒業作品（美工絵画科）"],
  C: ["卒業制作", "卒業作品（絵専美専）"],
  D: ["卒業制作", "卒業修了作品（美大芸大）"],
  E: ["絵手本", "絵手本（運筆用）"],
  F: ["絵手本", "絵手本（応用画用）"],
  H: ["模本", "模写手本（実習用）"],
  copy: ["模本", "属性「模本」"],
  G: ["参考資料", "教育用参考資料（日本・東洋画）"],
  I: ["参考資料", "田能村直入旧蔵資料"],
  J: ["参考資料", "田村宗立旧蔵仏画粉本"],
  K: ["参考資料", "土佐派絵画資料"],
  N: ["参考資料", "望月家絵画資料"],
  east: ["日本・東洋画", "カテゴリ「日本・東洋画」"],
  recovered: ["日本・東洋画", "全件照合で追加した日本・東洋絵画"],
};
const categories = ["すべて", "絵手本", "模本", "卒業制作", "日本・東洋画", "参考資料"];
const featured = ["137620165000", "201880001000", "114240001000", "116030001000",
  "201940001000", "114730001000", "116040001000", "201930001000"];
const pageSize = 32;
const sizeFilterFields = ["heightMin", "heightMax", "widthMin", "widthMax"];
const filterFields = ["search", "sort", "scope", "yearFrom", "yearTo", "tagQuery", "artistFilter", ...sizeFilterFields];
const galleryRoutes = ["gallery", "shortlist", "quarantine"];
const catalogRoutes = [...galleryRoutes, "compare", "timeline", "relations", "lists", "exhibition", "history"];
const mainTags = ["動物", "人物", "風景", "植物", "仏教", "建築", "文様", "道具", "芸能", "京都",
  "写生", "模写", "図案", "墨画", "屏風", "双幅", "三幅", "三幅対"];
const blankNote = {shortlisted: false, tags: [], note: ""};
const relationKinds = ["模写・原本", "師弟・指導", "構図・モチーフ", "技法・画材", "同時代・同課程", "その他"];

const state = {
  route: "", works: [], byId: new Map(), notes: {}, compare: [], relations: [], lists: [],
  category: "すべて", shown: pageSize, detailId: "", scale: null, viewerScale: 1, viewerWork: null,
  focus: "", relationDraft: {}, showMargins: false, queue: Promise.resolve(),
  selectedTags: new Map(), tagOptions: new Map(), tagSearch: null,
  quarantine: null, quarantineById: new Map(), quarantineCount: 0, quarantinePending: null, quarantineError: "",
};

const normalized = (value) => String(value ?? "").normalize("NFKC").toLowerCase();
const tagKey = (value) => normalized(value).trim();
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const display = (value, fallback = "記載なし") => value && !/^[-–―\s()]+$/.test(value) ? value : fallback;
const artistOf = (work) => display(work.artist, "作者の記載なし");
const titleOf = (work) => display(work.title, "名称の記載なし");
const noteOf = (id) => state.notes[id] || blankNote;
const selected = (id) => state.compare.includes(id);
const dateOf = (work) => display(work.date_label, "制作年不詳");
const options = (values, selectedValue) => values.map(([value, label]) =>
  `<option value="${escape(value)}"${value === selectedValue ? " selected" : ""}>${escape(label)}</option>`).join("");
const detailButton = (work) => `<button class="text-action" data-detail="${work.id}">${escape(titleOf(work))}</button>`;
const tagsOf = (work) => work.groups.map((group) =>
  `<span class="tag" data-group="${escape(group)}">${escape(group)}</span>`).join("");
const browseTag = (tag) => `<button type="button" class="tag" data-browse-tag="${escape(tag)}"
  aria-label="${escape(tag)}のタグで探す">${escape(tag)}</button>`;
const routeURL = () => location.hash.slice(1).split("?")[0] || "gallery";
const catalogRoute = () => catalogRoutes.includes(routeURL()) ? routeURL() : "gallery";

const shareableViews = ["gallery", "timeline"];
const publicTagLabels = new Map();
const galleryLinkFields = {q: "search", artist: "artistFilter", collection: "scope", from: "yearFrom", to: "yearTo", sort: "sort"};
const sharedYear = (value) => /^\d{1,4}$/.test(value || "") && Number(value) > 0 ? String(Number(value)) : "";
const sharedText = (value) => Array.from((value || "").trim()).slice(0, 240).join("");

function sizeBoundText(value) {
  const text = normalized(value).trim();
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && Number.isFinite(Number(text)) ? text : "";
}

const catalogArtistKey = (name) => normalized(name).trim().replace(/\s+/g, " ");

function catalogMetadataLink(label, params, description) {
  return `<a href="#gallery?${escape(params.toString())}" data-catalog-filter title="${escape(description)}">${escape(label)}</a>`;
}

function catalogArtistLink(work) {
  const label = artistOf(work);
  if (/^(?:(?:作者の?|作家の?|筆者の?)?[\s:：]*(?:不詳|不明|未詳|記載なし|無記名|unknown)|無款|匿名)$/i.test(catalogArtistKey(label))) {
    return escape(label);
  }
  const artist = sharedText(label);
  if (!artist || artist !== label.trim()) return escape(label);
  return catalogMetadataLink(label, new URLSearchParams({artist}), "同じ作者の資料を探す");
}

function catalogDateLink(work) {
  const label = dateOf(work);
  const from = sharedYear(work.first_year), to = sharedYear(work.last_year);
  if (!from || !to || Number(from) > Number(to) || /^(?:制作年)?(?:不詳|不明|未詳|記載なし)$/.test(label)) {
    return escape(label);
  }
  return catalogMetadataLink(label, new URLSearchParams({from, to}), "この年代に重なる資料を探す");
}

function addCatalogArtistFilter() {
  // Create before binding search events and restoring the URL.
  const label = document.createElement("label");
  label.textContent = "作者（完全一致）";
  const field = document.createElement("input");
  field.id = "artistFilter";
  field.type = "search";
  field.maxLength = 240;
  label.append(field);
  $("#scope").closest("label").after(label);
}

function shareTags(params) {
  const pairs = new Map();
  for (const label of params.getAll("tag").slice(0, 32)) {
    const key = tagKey(label);
    if (publicTagLabels.has(key)) pairs.set(key, publicTagLabels.get(key));
  }
  return pairs;
}

function searchLink(route) {
  if (!shareableViews.includes(route)) return null;
  const params = new URLSearchParams();
  const timelineView = route === "timeline";
  const filters = timelineView ? timeline : state;
  const add = (key, value) => { if (value) params.set(key, value); };
  if (timelineView) {
    add("category", timeline.group !== "すべて" ? timeline.group : "");
    add("images", timeline.imagesOnly ? "1" : "");
    add("ranges", timeline.showRanges ? "1" : "0");
    add("step", timeline.step);
    add("year", sharedYear(String(timeline.anchor)));
    add("sort", timeline.priority);
  } else {
    for (const [key, id] of Object.entries(galleryLinkFields)) {
      const value = $(`#${id}`).value;
      add(key, key === "q" || key === "artist" ? sharedText(value) :
        key === "from" || key === "to" ? sharedYear(value) :
        key === "sort" && value === "recommended" ? "" : value);
    }
    for (const id of sizeFilterFields) add(id, sizeBoundText($(`#${id}`).value));
    add("category", state.category !== "すべて" ? state.category : "");
    add("images", $("#imagesOnly").checked ? "1" : "");
    add("exhibited", $("#exhibitedOnly").checked ? "1" : "");
  }
  for (const key of [...filters.selectedTags.keys()].filter((key) => publicTagLabels.has(key)).slice(0, 32)) {
    params.append("tag", publicTagLabels.get(key));
  }
  const url = new URL(location.href);
  // Keep search terms in the fragment, so the host and any referrer do not receive them.
  url.hash = `${route}?${params.toString()}`;
  return url;
}

function syncSearchLink(replace = false) {
  const url = searchLink(state.route);
  if (url && url.href !== location.href) {
    updateViewURL(url.href, replace);
  }
}

function restoreSearchLink(route) {
  const fragment = location.hash.slice(1);
  const separator = fragment.indexOf("?");
  if (separator < 0 || !shareableViews.includes(route)) return;
  const params = new URLSearchParams(fragment.slice(separator + 1));
  const category = categories.includes(params.get("category")) ? params.get("category") : "すべて";
  const tags = shareTags(params);
  if (route === "timeline") {
    const step = Number(params.get("step"));
    if (timelineSteps.some(([value]) => value === step) && timeline.step !== step) setTimelineStep(step);
    const year = Number(sharedYear(params.get("year")));
    if (year) {
      const {min, max} = timelineYearRange();
      timeline.anchor = Math.max(min, Math.min(max, year));
    }
    timeline.scrollLeft = null;
    timeline.group = category;
    timeline.imagesOnly = params.get("images") === "1";
    timeline.showRanges = params.get("ranges") !== "0";
    timeline.priority = timelinePriorities.some(([value]) => value === params.get("sort")) ? params.get("sort") : "image";
    timeline.selectedTags = tags;
    timeline.undatedShown = 16;
    timelineIndex = null;
    showTagFilters(Boolean(tags.size), "chrono");
  } else {
    const sort = params.get("sort");
    $("#search").value = sharedText(params.get("q"));
    $("#artistFilter").value = sharedText(params.get("artist"));
    $("#scope").value = Object.hasOwn(scopes, params.get("collection")) ? params.get("collection") : "";
    $("#yearFrom").value = sharedYear(params.get("from"));
    $("#yearTo").value = sharedYear(params.get("to"));
    for (const id of sizeFilterFields) $(`#${id}`).value = sizeBoundText(params.get(id));
    $("#sort").value = [...$("#sort").options].some((item) => item.value === sort) ? sort : "recommended";
    $("#imagesOnly").checked = params.get("images") === "1";
    $("#exhibitedOnly").checked = params.get("exhibited") === "1";
    $("#extraFilters").hidden = !["scope", "artistFilter", "yearFrom", "yearTo", ...sizeFilterFields].some((id) => $(`#${id}`).value);
    $("#moreFilters").setAttribute("aria-expanded", !$("#extraFilters").hidden);
    state.category = category;
    state.selectedTags = tags;
    state.shown = pageSize;
    showTagFilters(Boolean(tags.size));
    resetDimensionOrder("gallery:gallery");
  }
}

function bindSearchLink(button, view) {
  if (!button) return;
  button.addEventListener("click", async () => {
    const url = searchLink(view);
    if (!url) return;
    syncSearchLink(true);
    const filters = view === "timeline" ? timeline : state;
    const privateTags = [...filters.selectedTags.keys()].some((key) => !publicTagLabels.has(key));
    try {
      await navigator.clipboard.writeText(url.href);
      toast(privateTags ? "検索リンクをコピーしました。自分のタグは含みません。" : "検索リンクをコピーしました。");
    } catch {
      toast("コピーできませんでした。アドレス欄からコピーしてください。");
    }
  });
}

function addSearchLinkButton(nextTo, view) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet";
  button.textContent = "検索リンクをコピー";
  button.title = "目録の検索条件を共有します。個人メモや非公開の候補は含みません。";
  button.id = `copySearchLink-${view}`;
  nextTo.after(button);
  bindSearchLink(button, view);
}
const catalogAPI = $('meta[name="kcua-catalog-api"]').content;
const reviewKey = `kcua-review:${location.pathname.replace(/index\.html$/, "")}`;

async function request(url, method = "GET", body, createdListId) {
  if (!catalogAPI) return fetchJSON(url, method, body);
  if (url.startsWith("/api/lists")) return requestSharedLists(url, method, body, createdListId);
  return browserReview(url, method, body);
}

async function fetchJSON(url, method = "GET", body, extraHeaders = {}) {
  const response = await fetch(url, {
    method, headers: extraHeaders,
    ...(body === undefined ? {} : {
      headers: {...extraHeaders, "Content-Type": "application/json"}, body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error || "データを読み込めませんでした。");
  return data;
}

async function loadCatalog(section) {
  if (!catalogAPI) return request(`/api/${section}`);
  const {revision, [section]: info} = await fetchJSON(catalogAPI);
  const parts = await Promise.all(Array.from({length: info.parts}, async (_, part) => {
    const url = new URL(catalogAPI);
    url.search = new URLSearchParams({revision, section, part});
    const works = await fetchJSON(url.href);
    for (const work of works) {
      if (work.image) {
        url.searchParams.set("download", work.id);
        work.imageDownload = url.href;
      }
    }
    return works;
  }));
  const works = parts.flat();
  if (works.length !== info.count) throw new Error("目録の途中までしか読み込めませんでした。");
  return {...info, works};
}

function browserReview(url, method, body) {
  let review = {notes: {}, compare: [], relations: []};
  try {
    const saved = localStorage.getItem(reviewKey);
    if (saved) review = JSON.parse(saved);
  } catch {
    if (method !== "GET") throw new Error("このブラウザーに検討記録を保存できません。");
  }
  const save = (result) => {
    localStorage.setItem(reviewKey, JSON.stringify(review));
    return result;
  };
  if (url === "/api/review" && method === "GET") return review;
  const note = url.match(/^\/api\/notes\/(\d+)$/);
  if (note && method === "PUT") {
    const {shortlisted, note: text, tags} = body;
    const entry = {shortlisted, note: text, tags: [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))]};
    if (shortlisted || text || entry.tags.length) review.notes[note[1]] = entry;
    else delete review.notes[note[1]];
    return save(entry);
  }
  if (url === "/api/compare" && method === "PUT") {
    review.compare = [...new Set(body.order)];
    return save({order: review.compare});
  }
  if (url === "/api/relations" && method === "POST") {
    const {origin, target, kind, status, evidence} = body;
    if (origin === target) throw new Error("異なる2件の資料を選んでください。");
    if (status === "資料で確認" && !evidence.trim()) throw new Error("確認に使った資料や記述を入力してください。");
    const existing = review.relations.find((link) => link.origin === origin && link.target === target && link.kind === kind);
    if (existing) return save(Object.assign(existing, {status, evidence}));
    const relation = {id: 1 + Math.max(0, ...review.relations.map((link) => link.id)), origin, target, kind, status, evidence};
    review.relations.unshift(relation);
    return save(relation);
  }
  const relation = url.match(/^\/api\/relations\/(\d+)$/);
  if (relation && method === "DELETE") {
    const deleted = Number(relation[1]);
    review.relations = review.relations.filter((link) => link.id !== deleted);
    return save({deleted});
  }
  throw new Error("この操作を実行できませんでした。");
}

async function exportBrowserReview(event) {
  event.preventDefault();
  try {
    const review = await request("/api/review");
    const lists = await readPreviousBrowserLists();
    const json = JSON.stringify(lists.length ? {...review, lists} : review, null, 2);
    downloadCatalogFile(new Blob([json], {type: "application/json"}), "kcua-research.json");
  } catch {
    toast("検討記録を保存できませんでした。");
  }
}

let toastTimer;
function toast(message) {
  const status = $("#toast");
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden = true; }, 2600);
}

function writeTask(task) {
  const next = state.queue.then(task);
  state.queue = next.catch((error) => toast(error.message));
  return next;
}

function updateCounts() {
  $("#shortlistCount").textContent = number.format(state.works.filter((work) => noteOf(work.id).shortlisted).length);
  $("#compareCount").textContent = number.format(state.compare.filter((id) => state.byId.has(id)).length);
}

const cropBounds = (work) => ArtworkCrop.recorded(work);

function imageMarkup(work, eager = false, showMargins = false, inClosedFolder = false) {
  if (!work.image) return `<span class="no-image">${escape(imageStatus(work))}</span>`;
  const source = inClosedFolder ? "data-folder-src" : "src";
  const image = `<img ${showMargins ? "" : 'crossorigin="anonymous"'} ${source}="${escape(work.image)}" alt=""
    decoding="async" loading="${eager ? "eager" : "lazy"}" data-work-image="${work.id}">`;
  if (showMargins) return image;
  const [width, height] = work.pixels || [];
  const initial = cropBounds(work) || [0, 0, width, height];
  const style = width > 0 && height > 0 ? Object.entries(ArtworkCrop.properties(width, height, initial))
    .map(([name, value]) => `${name}:${value}`).join(";") : "";
  return `<span class="artwork-window" style="${style}"><span class="artwork-crop">${image}</span></span>`;
}

function imageStatus(work) {
  if (catalogAPI && work.image_url) return "画像の掲載条件を確認中";
  return work.image_status === "公開画像あり" ? (catalogAPI ? "公開画像を確認できません" : "画像未保存") : work.image_status;
}

const hasImage = (work) => Boolean(work.image);

function card(work, index, showDetail = false) {
  const overlay = galleryDisplay.placement === "overlay";
  const info = galleryInfo(work, overlay);
  const actions = galleryWorkActions(work);
  const picture = `<button class="card-picture" data-detail="${work.id}" aria-label="${escape(titleOf(work))}の資料詳細">${imageMarkup(work, index < 8)}</button>`;
  const caption = overlay ? "" : info + actions;
  return `<article class="card" data-card="${work.id}">
    ${showDetail ? galleryAccessionLabel(work) : ""}
    ${overlay ? galleryThumbnailOverlay(work, picture, info, actions) : picture}
    ${caption ? `<div class="card-body">${caption}</div>` : ""}
  </article>`;
}

function firstRank(work) {
  const rank = featured.indexOf(work.id);
  return rank < 0 ? featured.length : rank;
}

function matchesText(work, terms) {
  if (!terms.length) return true;
  const note = noteOf(work.id);
  const text = note === blankNote ? work.searchText : `${work.searchText} ${normalized([note.note, ...note.tags].join(" "))}`;
  return terms.every((term) => text.includes(term));
}

function searchableTags(work) {
  const personal = noteOf(work.id).tags;
  if (!personal.length) return work.catalogTags;
  const tags = new Map(work.catalogTags);
  for (const label of personal) {
    const key = tagKey(label);
    if (key && !tags.has(key)) tags.set(key, label);
  }
  return tags;
}

function matchesTags(work, selected) {
  if (!selected.length) return true;
  const tags = searchableTags(work);
  return selected.every((key) => tags.has(key));
}

const tagFilterId = (prefix, name) => prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name;
const tagFilterField = (prefix, name) => document.getElementById(tagFilterId(prefix, name));
const tagFilterState = (prefix) => prefix ? timeline : state;

function tagOption(active, label, count) {
  return `<button type="button" class="tag" data-select-tag="${escape(label)}" aria-pressed="${active}"
    ${!count && !active ? "disabled" : ""}>${escape(label)}<small>${number.format(count)}</small></button>`;
}

function renderTagOptions(prefix = "") {
  const {selectedTags, tagOptions} = tagFilterState(prefix);
  const query = tagKey(tagFilterField(prefix, "tagQuery").value);
  const major = mainTags.filter((tag) => tag.includes(query));
  const visible = [...tagOptions].filter(([key]) => !mainTags.includes(key) && key.includes(query));
  const majorList = tagFilterField(prefix, "mainTags");
  const otherList = tagFilterField(prefix, "tagOptions");
  majorList.hidden = !major.length;
  majorList.innerHTML = major.map((tag) => tagOption(selectedTags.has(tag), tag, tagOptions.get(tag)?.count || 0)).join("");
  otherList.hidden = !visible.length && Boolean(major.length);
  otherList.innerHTML = visible.map(([key, {label, count}]) => tagOption(selectedTags.has(key), label, count)).join("") ||
    '<p class="hint">該当するタグはありません。</p>';
}

function renderTagFilters(works, prefix = "") {
  const filters = tagFilterState(prefix);
  const selected = tagFilterField(prefix, "selectedTags");
  selected.hidden = !filters.selectedTags.size;
  selected.innerHTML = [...filters.selectedTags.values()].map((label) =>
    `<button type="button" class="tag" data-select-tag="${escape(label)}" aria-label="${escape(label)}を絞り込みから外す">${escape(label)} ×</button>`).join("");
  if (tagFilterField(prefix, "tagFilters").hidden) return;
  const counts = new Map();
  for (const work of works) {
    for (const [key, label] of searchableTags(work)) {
      if (counts.has(key)) counts.get(key).count += 1;
      else counts.set(key, {label, count: 1});
    }
  }
  filters.tagOptions = new Map([...counts].sort(([, a], [, b]) => b.count - a.count || a.label.localeCompare(b.label, "ja")));
  renderTagOptions(prefix);
}

function showTagFilters(open, prefix = "") {
  tagFilterField(prefix, "tagFilters").hidden = !open;
  tagFilterField(prefix, "tagFiltersToggle").setAttribute("aria-expanded", open);
}

function gallerySet() {
  if (state.route === "quarantine") return state.quarantine || [];
  return state.route === "shortlist" ? state.works.filter((work) => noteOf(work.id).shortlisted) : state.works;
}

function loadQuarantine() {
  if (state.quarantine !== null || state.quarantinePending) return state.quarantinePending;
  state.quarantineError = "";
  state.quarantinePending = loadCatalog("quarantine")
    .then((catalog) => {
      state.quarantine = prepareWorks(catalog.works);
      state.quarantineById = new Map(state.quarantine.map((work) => [work.id, work]));
    })
    .catch((error) => { state.quarantineError = error.message; })
    .finally(() => {
      state.quarantinePending = null;
      if (state.route === "quarantine") renderGallery();
      if (state.route === "lists") renderLists();
    });
  return state.quarantinePending;
}

function readSizeRange(axis, label) {
  const fields = [$(`#${axis}Min`), $(`#${axis}Max`)];
  const bounds = fields.map(({value}) => {
    if (!value.trim()) return null;
    const text = sizeBoundText(value);
    // Parse the conversion directly to cm so a bound can equal a stored decimal dimension.
    return text ? Number(`${text}e-1`) : NaN;
  });
  const [min, max] = bounds;
  const reversed = min !== null && max !== null && min > max;
  fields.forEach((field, index) => {
    if (reversed || Number.isNaN(bounds[index])) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  });
  const error = bounds.some(Number.isNaN) ? `${label}の寸法は0以上の数値で入力してください。`
    : reversed ? `${label}の下限は上限以下にしてください。` : "";
  return {min, max, error};
}

function matchesSize(value, {min, max}) {
  return (min === null && max === null) || (Number.isFinite(value) && value > 0 &&
    (min === null || value >= min) && (max === null || value <= max));
}

function filteredGallery() {
  const terms = normalized($("#search").value).trim().split(/\s+/).filter(Boolean);
  const scope = $("#scope").value;
  const artist = catalogArtistKey($("#artistFilter").value);
  const from = $("#yearFrom").valueAsNumber;
  const to = $("#yearTo").valueAsNumber;
  const hasRange = Number.isFinite(from) || Number.isFinite(to);
  const height = readSizeRange("height", "縦");
  const width = readSizeRange("width", "横");
  const sizeError = [height.error, width.error].filter(Boolean).join(" ");
  if ($("#sizeFilterError").textContent !== sizeError) $("#sizeFilterError").textContent = sizeError;
  if (sizeError || (Number.isFinite(from) && Number.isFinite(to) && from > to)) return [];
  const sort = $("#sort").value;
  const selected = [...state.selectedTags.keys()];
  const relevance = new Map();
  const rankSearch = sort === "relevance" && terms.length;
  const filtered = gallerySet().filter((work) =>
    (state.category === "すべて" || work.groups.includes(state.category)) &&
    (!scope || work.scopes.includes(scope)) &&
    (!artist || catalogArtistKey(work.artist) === artist) &&
    (!$("#imagesOnly").checked || hasImage(work)) &&
    (!$("#exhibitedOnly").checked || historyByWork?.has(work.id)) &&
    (!hasRange || (work.first_year !== null &&
      (!Number.isFinite(from) || work.last_year >= from) &&
      (!Number.isFinite(to) || work.first_year <= to))) &&
    matchesSize(work.height, height) && matchesSize(work.width, width) &&
    matchesText(work, terms) && matchesTags(work, selected));
  if (rankSearch) {
    const phrase = terms.join(" ");
    for (const w of filtered) {
      const title = normalized(w.title || "");
      const artist = normalized(w.artist || "");
      const id = normalized(w.id);
      const score = (title === phrase || id === phrase ? 150 : 0) +
        terms.reduce((total, term) => total + (id === term ? 36 :
          title.startsWith(term) ? 24 : title.includes(term) ? 16 :
          artist.includes(term) ? 9 : 1), 0);
      relevance.set(w.id, score);
    }
  }
  const area = (w) => Number.isFinite(w.width) && Number.isFinite(w.height) && w.width > 0 && w.height > 0
    ? w.width * w.height : 0;
  return filtered.sort((a, b) => {
    if (sort === "area") return area(b) - area(a) || firstRank(a) - firstRank(b) || a.id.localeCompare(b.id);
    if (rankSearch) return relevance.get(b.id) - relevance.get(a.id) || firstRank(a) - firstRank(b) || a.id.localeCompare(b.id);
    if (sort === "exhibit-most" || sort === "exhibit-fewest") {
      const ac = historyByWork?.get(a.id)?.size || 0;
      const bc = historyByWork?.get(b.id)?.size || 0;
      return Number(!ac) - Number(!bc) || (sort === "exhibit-most" ? bc - ac : ac - bc) || a.id.localeCompare(b.id);
    }
    if (sort === "source") return a.id.localeCompare(b.id);
    if (sort === "artist") return (a.artist || "\uffff").localeCompare(b.artist || "\uffff", "ja");
    if (sort === "oldest") return (a.first_year ?? Infinity) - (b.first_year ?? Infinity);
    if (sort === "newest") return (b.last_year ?? -Infinity) - (a.last_year ?? -Infinity);
    if (sort === "measured") return Number(Boolean(comparisonReason(a))) - Number(Boolean(comparisonReason(b)));
    return Number(hasImage(b)) - Number(hasImage(a)) || firstRank(a) - firstRank(b);
  });
}

function renderGallery() {
  if (galleryNeedsExhibitionHistory() && !historyByWork) {
    ensureGalleryHistoryFilter();
    return;
  }
  $("#exhibitedStatus").textContent = "";

  const list = gallerySet();
  const filtered = filteredGallery();
  renderTagFilters(filtered);
  const candidateView = state.route === "shortlist";
  const isolated = state.route === "quarantine";
  $("#hero").hidden = candidateView || isolated;
  $("#quarantineNotice").hidden = !isolated;
  $("#categoryTabs").hidden = isolated;
  $("#galleryDimensions").innerHTML = dimensionToolbar(isolated);
  $("#galleryActionsOption").hidden = isolated;
  $("#galleryActionVisibility").checked = galleryDisplay.showActions;
  $("#galleryTitle").textContent = isolated ? "隔離資料" : candidateView ? "検討候補" : "収蔵品一覧";
  $("#catalogStats").textContent = candidateView
    ? `候補 ${number.format(list.length)}件`
    : `資料 ${number.format(isolated && state.quarantine === null ? state.quarantineCount : list.length)}件${
      !isolated || state.quarantine !== null ? ` / ${catalogAPI ? "表示画像あり" : "保存画像あり"} ${number.format(list.filter(hasImage).length)}件` : ""}`;
  $("#categoryTabs").innerHTML = categories.map((category) => {
    const quantity = category === "すべて" ? list.length : list.filter((work) => work.groups.includes(category)).length;
    return `<button type="button" data-category="${category}" aria-pressed="${state.category === category}">${category}<small>${number.format(quantity)}</small></button>`;
  }).join("");
  renderGalleryResults(filtered);
  if (isolated && state.quarantine === null) {
    $("#galleryResult").textContent = "";
    $("#galleryGrid").innerHTML = state.quarantineError
      ? `<div class="empty">読み込みに失敗しました。${escape(state.quarantineError)}
        <button type="button" id="retryQuarantine">再読み込み</button></div>`
      : '<div class="empty">隔離資料を読み込んでいます。</div>';
  }
}

function renderGalleryResults(filtered, appendFrom = 0) {
  const entries = galleryEntries(filtered);
  const shown = state.shown;
  const visible = entries.slice(0, shown);
  const count = filtered.length;
  const grouped = entries.length !== count;
  $("#galleryResult").textContent = `${number.format(count)} 件${grouped ? ` / 一覧 ${number.format(entries.length)} 項目` : ""}${
    entries.length > shown ? `（${number.format(shown)} ${grouped ? "項目" : "件"}を表示）` : ""}`;
  const grid = $("#galleryGrid");
  rememberGalleryGroupToggles(grid);
  grid.style.setProperty("--display-scale", displaySize() / 100);
  grid.style.setProperty("--dimension-unit", `${dimensions.scale}px`);
  const compare = state.route !== "quarantine" && dimensions.enabled && visible.length > 0;
  grid.classList.toggle("is-dimension-grid", compare);
  if (compare) renderGalleryDimensions(grid, visible);
  else if (visible.length) renderGalleryCards(grid, visible, appendFrom);
  else grid.innerHTML =
    `<div class="empty">${state.route === "shortlist" && !gallerySet().length ? '候補は収蔵品一覧の「候補に追加」から保存できます。<br><a href="#gallery">収蔵品一覧</a>' : "条件に合う資料がありません。"}</div>`;
  $("#loadMore").hidden = entries.length <= shown;
  return visible;
}

function focusGalleryEntry(entry) {
  if (!entry) return;
  const grid = $("#galleryGrid");
  const group = entry.items && grid.querySelector(`[data-gallery-group="${CSS.escape(entry.id)}"]`);
  const heading = group?.querySelector(":scope > summary, :scope > header h3");
  const id = CSS.escape(entry.items?.[0].id ?? entry.id);
  (heading || grid.querySelector(`[data-card="${id}"] .card-picture, [data-dimension-card="${id}"] button`))?.focus();
}

function refreshWorkButtons(id) {
  for (const button of all(`[data-shortlist="${id}"]`)) {
    const active = noteOf(id).shortlisted;
    button.setAttribute("aria-pressed", active);
    button.textContent = active ? "候補に保存済み" : "候補に追加";
  }
  for (const button of all(`[data-compare="${id}"]`)) {
    const active = selected(id);
    button.setAttribute("aria-pressed", active);
    button.textContent = active ? "比較に追加済み" : "比較に追加";
  }
  updateCounts();
}

async function saveNote(id, update) {
  const saved = await request(`/api/notes/${id}`, "PUT", {...noteOf(id), ...update});
  state.notes[id] = saved;
  if (update.tags) timelineIndex = null;
  refreshWorkButtons(id);
}

async function setCompare(order) {
  const saved = await request("/api/compare", "PUT", {order});
  const changed = new Set([...state.compare, ...saved.order]);
  state.compare = saved.order;
  for (const id of changed) refreshWorkButtons(id);
  if (state.route === "compare") renderCompare();
}

function visibleWork(id) {
  return state.byId.get(id) || (["quarantine", "lists", "exhibition", "history"].includes(state.route) ? state.quarantineById.get(id) : undefined);
}

function openDetail(id) {
  const work = visibleWork(id);
  if (!work) return;
  const isolated = state.quarantineById.has(id);
  state.detailId = id;
  const note = noteOf(id);
  const fields = [
    ["資料番号", work.id], ["制作年", dateOf(work)], ["コレクション・属性", work.scopes.map((scope) => scopes[scope][1]).join("、")],
    ["資料館カテゴリ", work.source_categories?.join("、")],
    ["収録根拠", work.coverage_reason],
    ["資料の属性", work.attribute], ["法量", display(work.size_label, "法量の記載なし")],
    ["形態・員数", work.form], ["技法", work.technique], ["材質", work.material],
    ["備考", work.remark], ["受入", work.acquisition],
    ["元画像の解像度", work.pixels ? `${work.pixels[0]} × ${work.pixels[1]} px` : ""],
    catalogAPI
      ? ["画像の出典", work.image ? work.image_credit || "京都市立芸術大学芸術資料館" : ""]
      : ["ローカル画像の出典", work.image_credit],
  ];
  $("#detailContent").innerHTML = `<div class="detail-layout">
    <div class="detail-art">
      <div class="detail-picture">${imageMarkup(work, true)}</div>
      ${work.image ? `<button class="primary" data-viewer="${id}">フルサイズ画像を開く</button>` : ""}
      ${work.imageDownload ? `<a href="${escape(work.imageDownload)}" download>画像ファイルを保存</a>` : ""}
      ${work.image && !catalogAPI ? `<a href="${escape(work.image)}" download="${id}.${work.image.split(".").at(-1)}">画像ファイルを保存</a>` : ""}
      <a href="${escape(work.source_url)}" target="_blank" rel="noopener">資料館の掲載ページ</a>
      ${work.image_url && !catalogAPI ? `<a href="${escape(work.image_url)}" target="_blank" rel="noopener">資料館の公開画像</a>` : ""}
      ${work.other_image_url && !work.image ? '<p class="hint">収蔵品検索には別番号の画像が登録されています。この資料の画像欄には表示していません。</p>' : ""}
    </div>
    <div>
      <div class="card-meta">${tagsOf(work)}</div>
      <h2 id="detailTitle">${escape(titleOf(work))}</h2><p>${catalogArtistLink(work)}</p>
      ${work.catalogTags.size ? `<div class="detail-tags"><p class="hint">目録タグ</p>
        <div class="tag-list" aria-label="目録タグ">${[...work.catalogTags.values()].map(browseTag).join("")}</div></div>` : ""}
      <dl>${fields.filter(([, value]) => display(value, "")).map(([label, value]) =>
        `<dt>${label}</dt><dd>${label === "制作年" ? catalogDateLink(work) : escape(value)}</dd>`).join("")}</dl>
      <section class="history-detail" aria-label="資料館展示履歴"><h3>資料館展示履歴</h3><div id="workExhibitionHistory" class="hint">読み込み中…</div></section>
      ${isolated ? '<p class="hint">隔離資料</p>' : ""}
      <div class="toolbar">
        ${isolated ? "" : `
        <button data-shortlist="${id}" aria-pressed="${note.shortlisted}">${note.shortlisted ? "候補に保存済み" : "候補に追加"}</button>
        <button data-compare="${id}" aria-pressed="${selected(id)}">${selected(id) ? "比較に追加済み" : "比較に追加"}</button>
        <button data-graph-focus="${id}" data-graph-editor>図で調べる</button>
        ${work.first_year !== null ? `<button data-chrono-work="${id}">年表で見る</button>` : ""}
        <button data-link-from="${id}">関係を記録</button>`}
        ${addToListButton(id)}
      </div>
      ${!isolated || note.tags.length || note.note ? `<form id="noteForm" class="form-stack">
        <label class="form-stack">自分のタグ（読点区切り）<input name="tags" placeholder="例　運筆、屏風" value="${escape(note.tags.join("、"))}" ${isolated ? "readonly" : ""}></label>
        <label class="form-stack">検討メモ<textarea name="note" rows="3" ${isolated ? "readonly" : ""}>${escape(note.note)}</textarea></label>
        ${isolated ? "" : '<button class="primary" type="submit">メモを保存</button>'}
      </form>` : ""}
    </div>
  </div>`;
  updateWorkExhibitionHistory(id, $("#workExhibitionHistory"));
  if (!$("#detailDialog").open) $("#detailDialog").showModal();
}

function viewerBounds(image) {
  return $("#viewerMargins").checked ? [0, 0, image.naturalWidth, image.naturalHeight]
    : ArtworkCrop.bounds(state.viewerWork, image);
}

function zoomViewer(scale) {
  const image = $("#viewerImage");
  if (!image.naturalWidth) return;
  const [left, top, right, bottom] = viewerBounds(image);
  const viewport = $("#viewerViewport");
  const pan = $("#viewerPan");
  const previous = state.viewerScale;
  const x = (pan.scrollLeft + pan.clientWidth / 2) / Math.max(pan.scrollWidth, 1);
  const y = (pan.scrollTop + pan.clientHeight / 2) / Math.max(pan.scrollHeight, 1);
  state.viewerScale = Math.min(5, Math.max(0.03, scale));
  image.style.width = `${image.naturalWidth * state.viewerScale}px`;
  image.style.height = `${image.naturalHeight * state.viewerScale}px`;
  image.style.left = `${-left * state.viewerScale}px`;
  image.style.top = `${-top * state.viewerScale}px`;
  viewport.style.width = `${(right - left) * state.viewerScale}px`;
  viewport.style.height = `${(bottom - top) * state.viewerScale}px`;
  $("#viewerTitle").textContent = `${titleOf(state.viewerWork)}　${right - left} × ${bottom - top} px`;
  $("#zoomReadout").textContent = `${Math.round(state.viewerScale * 100)}%`;
  if (previous !== state.viewerScale) {
    pan.scrollLeft = Math.max(0, x * pan.scrollWidth - pan.clientWidth / 2);
    pan.scrollTop = Math.max(0, y * pan.scrollHeight - pan.clientHeight / 2);
  }
}

function fitViewer() {
  const image = $("#viewerImage");
  const pan = $("#viewerPan");
  if (!image.naturalWidth) return;
  const [left, top, right, bottom] = viewerBounds(image);
  zoomViewer(Math.min(1, (pan.clientWidth - 14) / (right - left), (pan.clientHeight - 14) / (bottom - top)));
}

let viewerRestore;

function initializeViewerImage() {
  // A cached image can already be complete when opened and still dispatch load afterward.
  if (!$("#viewer").open || $("#zoomReadout").textContent) return;
  const image = $("#viewerImage");
  const [left, top, right, bottom] = ArtworkCrop.bounds(state.viewerWork, image);
  $("#viewerMarginOption").hidden = !left && !top && right === image.naturalWidth && bottom === image.naturalHeight;
  if (viewerRestore?.scale != null) {
    zoomViewer(viewerRestore.scale);
    $("#viewerPan").scrollTo(...viewerRestore.pan);
  } else fitViewer();
  viewerRestore = null;
  rememberView();
}

function openViewer(id, view) {
  const work = visibleWork(id);
  if (!work?.image) return;
  state.viewerWork = work;
  const image = $("#viewerImage");
  $("#viewerViewport").removeAttribute("style");
  viewerRestore = view;
  $("#viewerMargins").checked = Boolean(view?.margins);
  $("#viewerMarginOption").hidden = true;
  image.alt = titleOf(work);
  $("#viewerTitle").textContent = titleOf(work);
  $("#viewerAddToList").dataset.addToList = id;
  $("#zoomReadout").textContent = "";
  if (!$("#viewer").open) $("#viewer").showModal();
  image.crossOrigin = "anonymous";
  image.src = work.image;
  if (image.complete && image.naturalWidth) initializeViewerImage();
}

// Shared dimension layouts for the gallery, timeline, and comparison views.
const dimensionLayouts = [["packed", "自動で詰める"], ["swap", "ドラッグで入れ替える"], ["free", "自由に移動する"]];
const dimensionScaleRange = {min: .05, max: 12, step: .05};
const displaySizeRange = {min: 60, max: 180, step: 1};
const dimensions = {enabled: false, layout: "packed", compareLayout: "wrapped", scale: 1, displaySizes: {}};
const dimensionOrders = new Map();
const dimensionPositions = new Map();
const dimensionBoards = new WeakMap();
const dimensionResize = new ResizeObserver((entries, observer) => {
  for (const {target, contentRect} of entries) {
    if (!target.isConnected) observer.unobserve(target);
    else if (contentRect.width) dimensionBoards.get(target)(true);
  }
});

function restoreDimensions() {
  try {
    const saved = JSON.parse(localStorage.getItem("kcua-dimensions") || "{}");
    if (typeof saved.enabled === "boolean") dimensions.enabled = saved.enabled;
    if (dimensionLayouts.some(([key]) => key === saved.layout)) dimensions.layout = saved.layout;
    if (saved.compareLayout === "wrapped" || dimensionLayouts.some(([key]) => key === saved.compareLayout)) {
      dimensions.compareLayout = saved.compareLayout;
    }
    if (Number.isFinite(saved.scale) && saved.scale >= dimensionScaleRange.min && saved.scale <= dimensionScaleRange.max) {
      dimensions.scale = saved.scale;
    }
    for (const route of [...galleryRoutes, "timeline"]) {
      const size = saved.displaySizes?.[route];
      if (Number.isInteger(size) && size >= displaySizeRange.min && size <= displaySizeRange.max) {
        dimensions.displaySizes[route] = size;
      }
    }
  } catch { /* Browser settings are optional. */ }
}

function saveDimensions() {
  try { localStorage.setItem("kcua-dimensions", JSON.stringify(dimensions)); }
  catch { /* Browser settings are optional. */ }
}

const displaySize = () => dimensions.displaySizes[state.route] ?? 100;
const scaleFormat = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 3});
const scaleLabel = (scale) => `${scaleFormat.format(scale)} px/cm`;
const percentLabel = (size) => `${Math.round(size)}%`;

function sizeSlider(id, label, value, {min, max, step}, text) {
  return `<label class="checkbox size-control"><span class="size-label">${label}</span>
    <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" aria-valuetext="${text}">
    <span class="size-value" aria-hidden="true">${text}</span></label>`;
}

function showSliderValue(input, text) {
  if (input.getAttribute("aria-valuetext") === text) return;
  input.setAttribute("aria-valuetext", text);
  input.nextElementSibling.textContent = text;
}

function rulerLength(scale) {
  return [50, 20, 10, 5, 2, 1].find((cm) => cm * scale <= 160) ?? 1;
}

function dimensionRuler(scale) {
  const cm = rulerLength(scale);
  return `<span class="compare-ruler"><i style="width:${cm * scale}px"></i><span>${cm} cm</span></span>`;
}

function updateRuler(ruler, scale) {
  const cm = rulerLength(scale);
  ruler.firstElementChild.style.width = `${cm * scale}px`;
  ruler.lastElementChild.textContent = `${cm} cm`;
}

function dimensionLayoutSelect(compare = false) {
  const layouts = compare ? [["wrapped", "横から順に並べる"], ...dimensionLayouts] : dimensionLayouts;
  return `<label class="checkbox">配置 <select data-dimension-control="${compare ? "compareLayout" : "layout"}">
    ${options(layouts, compare ? dimensions.compareLayout : dimensions.layout)}</select></label>`;
}

function dimensionToolbar(isolated = false) {
  const measured = !isolated && dimensions.enabled;
  const prefix = state.route === "timeline" ? "timeline" : "gallery";
  return `<div class="dimension-tools">
    ${isolated ? "" : `<label class="checkbox"><input type="checkbox" data-dimension-control="enabled" ${dimensions.enabled ? "checked" : ""}>寸法比較表示</label>`}
    ${measured ? `${dimensionLayoutSelect()}
      ${sizeSlider(prefix + "DimensionScale", "縮尺", dimensions.scale, dimensionScaleRange, scaleLabel(dimensions.scale))}
      ${dimensionRuler(dimensions.scale)}
      <label class="checkbox"><input type="checkbox" data-dimension-control="showMargins" ${state.showMargins ? "checked" : ""}>配信画像の余白を表示</label>`
      : sizeSlider(prefix + "DisplaySize", "表示サイズ", displaySize(), displaySizeRange, percentLabel(displaySize()))}
  </div>`;
}

function updateDimensionControl(input) {
  const key = input.dataset.dimensionControl;
  if (!key) return;
  if (key === "showMargins") state.showMargins = input.checked;
  else {
    dimensions[key] = key === "enabled" ? input.checked : input.value;
    saveDimensions();
  }
  if (state.route === "timeline") renderTimeline();
  else if (state.route === "compare") renderCompare();
  else renderGallery();
  const panel = state.route === "compare" ? "#comparePanel" : state.route === "timeline" ? "#timelinePanel" : "#galleryPanel";
  $(`${panel} [data-dimension-control="${key}"]`)?.focus({preventScroll: true});
}

function updateDisplaySize(input) {
  const size = input.valueAsNumber;
  dimensions.displaySizes[state.route] = size;
  showSliderValue(input, percentLabel(size));
  if (state.route === "timeline") resizeTimelineWorks(size);
  else $("#galleryGrid").style.setProperty("--display-scale", size / 100);
}

function applyDimensionScale(area, scale) {
  area.style.setProperty("--dimension-unit", `${scale}px`);
  for (const board of area.querySelectorAll(".dimension-board")) dimensionBoards.get(board)?.();
}

function updateDimensionScale(input) {
  dimensions.scale = input.valueAsNumber;
  const panel = input.closest(".panel");
  showSliderValue(input, scaleLabel(dimensions.scale));
  updateRuler(panel.querySelector(".compare-ruler"), dimensions.scale);
  applyDimensionScale(state.route === "timeline" ? $("#timelineContent") : $("#galleryGrid"), dimensions.scale);
}

function resetDimensionOrder(prefix) {
  for (const key of dimensionOrders.keys()) if (key.startsWith(prefix)) dimensionOrders.delete(key);
}

function measuredBoxStyle(work) {
  return `width:calc(${work.width} * var(--dimension-unit));height:calc(${work.height} * var(--dimension-unit))`;
}

function dimensionHandle(title) {
  return `<button type="button" class="dimension-handle" aria-label="${escape(`${title}の配置`)}"
    title="ドラッグまたは矢印キーで配置を変更">↕ 移動</button>`;
}

function dimensionCard(work, key, highlighted, movable) {
  const reason = comparisonReason(work);
  const size = reason ? "" : `style="${measuredBoxStyle(work)}"`;
  const picture = imageMarkup(work, false, state.showMargins);
  const label = escape(`${titleOf(work)}のフルサイズ画像`);
  const gallery = key.startsWith("gallery:");
  const overlay = gallery && galleryDisplay.placement === "overlay";
  const info = gallery ? galleryInfo(work, overlay, true) : "";
  const actions = gallery ? galleryWorkActions(work) : "";
  const imageLabel = work.image ? "" : imageStatus(work);
  const media = work.image ? `<button type="button" class="measure-box" data-viewer="${work.id}" aria-label="${label}" ${size}>${picture}</button>` :
    `<div class="measure-box is-image-missing" ${size} aria-label="${escape(imageLabel)}"></div>`;
  const controls = gallery ? (overlay ? "" : actions) : key === "compare" ? `<button type="button" data-remove="${work.id}">外す</button>` : `
    <button type="button" data-compare="${work.id}" aria-pressed="${selected(work.id)}">${selected(work.id) ? "比較に追加済み" : "比較に追加"}</button>
    <button type="button" data-shortlist="${work.id}" aria-pressed="${noteOf(work.id).shortlisted}">${noteOf(work.id).shortlisted ? "候補に保存済み" : "候補に追加"}</button>`;
  const toolbar = `${movable ? dimensionHandle(titleOf(work)) : ""}${gallery && !galleryDisplay.fields.title.enabled
    ? `<button type="button" data-detail="${work.id}">資料詳細</button>` : ""}${controls}${gallery ? "" : addToListButton(work.id)}`;
  return `<article class="dimension-card${highlighted === work.id ? " is-highlight" : ""}" data-dimension-card="${work.id}">
    ${gallery && galleryDisplay.groupAccessions ? galleryAccessionLabel(work, true) : ""}
    ${overlay ? galleryMeasureOverlay(media, info, actions, imageLabel) : media}
    <div class="dimension-caption">
      ${gallery ? (overlay ? "" : `${info}${imageLabel ? `<p class="hint">${escape(imageLabel)}</p>` : ""}`) :
      `<h3 class="card-title">${detailButton(work)}</h3>
      <p class="hint">${catalogArtistLink(work)} · ${catalogDateLink(work)}</p>
      <p class="hint"${reason ? ` title="${escape(reason)}"` : ""}>${reason ? "寸法要確認" : `縦 ${work.height} × 横 ${work.width} cm`}${imageLabel ? ` · ${escape(imageLabel)}` : ""}</p>`}
      ${toolbar ? `<div class="dimension-actions">${toolbar}</div>` : ""}
    </div>
  </article>`;
}

function packDimensionCards(sizes, width, gap) {
  let skyline = [{left: gap, right: width - gap, y: gap}];
  const positions = new Map();
  for (const size of sizes) {
    if (size.width + gap * 2 > width) {
      const y = Math.max(...skyline.map((segment) => segment.y));
      positions.set(size.id, {x: gap, y});
      skyline = [{left: gap, right: width - gap, y: y + size.height + gap}];
      continue;
    }
    const span = size.width + gap;
    let best = {x: gap, y: Infinity};
    for (let index = 0; index < skyline.length; index++) {
      const {left} = skyline[index];
      if (left + size.width > width - gap) break;
      let y = gap;
      for (let next = index; next < skyline.length && skyline[next].left < left + span; next++) {
        y = Math.max(y, skyline[next].y);
      }
      if (y < best.y) best = {x: left, y};
      if (y === gap) break;
    }
    positions.set(size.id, best);
    const right = Math.min(width - gap, best.x + span);
    skyline = skyline.flatMap((segment) => {
      if (segment.right <= best.x || segment.left >= right) return [segment];
      const pieces = [];
      if (segment.left < best.x) pieces.push({...segment, right: best.x});
      if (segment.right > right) pieces.push({...segment, left: right});
      return pieces;
    });
    // Keep the skyline ordered so equal-height positions use the leftmost slot.
    skyline.push({left: best.x, right, y: best.y + size.height + gap});
    skyline.sort((a, b) => a.left - b.left);
  }
  return positions;
}

function renderDimensionBoard(host, works, key, layout = dimensions.layout, highlighted = "") {
  const gap = 10;
  const free = layout === "free";
  host.innerHTML = `<div class="dimension-board${free ? " is-free" : ""}" role="region"
    aria-label="作品の寸法比較" tabindex="0"><div class="dimension-surface">
    ${works.map((work) => dimensionCard(work, key, highlighted, layout !== "packed")).join("")}</div></div>`;
  const board = host.firstElementChild;
  const surface = board.firstElementChild;
  let cards = [...surface.children];
  const byId = new Map(cards.map((card) => [card.dataset.dimensionCard, card]));
  const ordered = dimensionOrders.get(key);
  if (layout === "swap" && ordered) {
    const ranked = new Set(ordered);
    cards = [...ordered.map((id) => byId.get(id)).filter(Boolean), ...cards.filter((card) => !ranked.has(card.dataset.dimensionCard))];
    surface.append(...cards);
  }
  let manual = dimensionPositions.get(key);
  let positions;
  let drag;
  let lastWidth = 0;

  function place(card, point) {
    card.style.left = `${point.x}px`;
    card.style.top = `${point.y}px`;
  }

  function arrange() {
    lastWidth = board.clientWidth || lastWidth;
    if (!lastWidth) return;
    const sizes = cards.map((card) => ({card, id: card.dataset.dimensionCard, width: card.offsetWidth, height: card.offsetHeight}));
    positions = packDimensionCards(sizes, lastWidth, gap);
    let width = lastWidth;
    let height = 0;
    for (const {id, card, width: cardWidth, height: cardHeight} of sizes) {
      const point = (free && manual?.get(id)) || positions.get(id);
      positions.set(id, point);
      place(card, point);
      width = Math.max(width, point.x + cardWidth + gap);
      height = Math.max(height, point.y + cardHeight + gap);
    }
    surface.style.width = `${width + (free ? 90 : 0)}px`;
    surface.style.height = `${height + (free ? 80 : 0)}px`;
  }

  function move(card, point) {
    if (!manual) {
      manual = new Map();
      dimensionPositions.set(key, manual);
    }
    // Keep the rest of this board in place, including after resizing it.
    for (const [id, position] of positions) if (!manual.has(id)) manual.set(id, position);
    manual.set(card.dataset.dimensionCard, {x: Math.max(0, point.x), y: Math.max(0, point.y)});
    arrange();
  }

  function swap(card, target) {
    if (!target || target === card) return;
    const a = cards.indexOf(card);
    const b = cards.indexOf(target);
    [cards[a], cards[b]] = [cards[b], cards[a]];
    const active = document.activeElement;
    surface.append(...cards);
    dimensionOrders.set(key, cards.map((item) => item.dataset.dimensionCard));
    arrange();
    if (card.contains(active)) active.focus({preventScroll: true});
  }

  arrange();
  dimensionBoards.set(board, (resized = false) => { if (!drag && (!resized || board.clientWidth !== lastWidth)) arrange(); });
  dimensionResize.observe(board);

  if (layout === "packed") return;
  board.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest(".dimension-handle");
    if (!handle || event.button !== 0 || drag) return;
    const card = handle.closest(".dimension-card");
    const origin = positions.get(card.dataset.dimensionCard);
    drag = {id: event.pointerId, card, origin, x: event.clientX + board.scrollLeft, y: event.clientY + board.scrollTop};
    handle.setPointerCapture(event.pointerId);
    card.classList.add("is-dragged");
  });
  board.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    const rect = board.getBoundingClientRect();
    if (free) {
      if (event.clientX > rect.right - 22) board.scrollLeft += 12;
      if (event.clientX < rect.left + 22) board.scrollLeft -= 12;
      if (event.clientY > rect.bottom - 22) board.scrollTop += 12;
      if (event.clientY < rect.top + 22) board.scrollTop -= 12;
    }
    const x = drag.origin.x + event.clientX + board.scrollLeft - drag.x;
    const y = drag.origin.y + event.clientY + board.scrollTop - drag.y;
    drag.point = free ? {x: Math.max(0, x), y: Math.max(0, y)} : {x, y};
    if (free) {
      surface.style.width = `${Math.max(surface.offsetWidth, drag.point.x + drag.card.offsetWidth + 90)}px`;
      surface.style.height = `${Math.max(surface.offsetHeight, drag.point.y + drag.card.offsetHeight + 80)}px`;
    }
    place(drag.card, drag.point);
  });
  board.addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    const {card, origin, point} = drag;
    drag = null;
    if (free && point) move(card, point);
    else if (point) {
      const target = document.elementsFromPoint(event.clientX, event.clientY)
        .map((element) => element.closest("[data-dimension-card]"))
        .find((item) => item && item !== card && surface.contains(item));
      place(card, origin);
      swap(card, target);
    }
    card.classList.remove("is-dragged");
  });
  for (const eventName of ["pointercancel", "lostpointercapture"]) {
    board.addEventListener(eventName, (event) => {
      if (event.pointerId !== drag?.id) return;
      drag.card.classList.remove("is-dragged");
      drag = null;
      arrange();
    });
  }
  board.addEventListener("keydown", (event) => {
    const handle = event.target.closest(".dimension-handle");
    const offsets = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
    if (!handle || !Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const card = handle.closest(".dimension-card");
    const [dx, dy] = offsets[event.key];
    if (free) {
      const point = positions.get(card.dataset.dimensionCard);
      const step = event.shiftKey ? 32 : 8;
      move(card, {x: point.x + dx * step, y: point.y + dy * step});
    } else {
      swap(card, cards[cards.indexOf(card) + dx + dy]);
    }
    handle.scrollIntoView({block: "nearest", inline: "nearest"});
  });
}

function comparisonReason(work) {
  if (!Number.isFinite(work.height) || !Number.isFinite(work.width) || work.height <= 0 || work.width <= 0) {
    return "縦横寸法を特定できない資料";
  }
  const linkedId = work.image_url?.match(/\/(\d+)\.\w+$/)?.[1];
  if (work.image && !work.image_credit && linkedId && linkedId !== work.id) {
    return "収蔵品検索の画像が別の資料番号を参照しているため要確認";
  }
  const parent = work.id.endsWith("000") ? null : state.byId.get(work.id.slice(0, -3) + "000");
  if (parent && parent.height === work.height && parent.width === work.width) {
    return "枝番号の資料。親資料と同じ法量のため個別寸法は要確認";
  }
  return "";
}

function comparisonItem(work, index, total) {
  const attrs = `aria-label="${escape(titleOf(work))}のフルサイズ画像" style="${measuredBoxStyle(work)}"`;
  const box = work.image
    ? `<button type="button" class="measure-box" data-viewer="${work.id}" ${attrs}>${imageMarkup(work, false, state.showMargins)}</button>`
    : `<div class="measure-box" ${attrs}>${imageMarkup(work)}</div>`;
  return `<article class="compare-item" style="--item-width:calc(${work.width} * var(--dimension-unit))">
    ${box}<div class="compare-caption">
      <h3 class="card-title">${detailButton(work)}</h3>
      <p class="hint">${catalogArtistLink(work)}</p>
      <p class="hint">縦 ${work.height} × 横 ${work.width} cm</p>
      ${compareControls(work, index, total)}
    </div></article>`;
}

function compareControls(work, index, total) {
  return `<div class="card-controls">
    <button type="button" data-move="${work.id}" data-offset="-1" ${index === 0 ? "disabled" : ""}>前へ</button>
    <button type="button" data-move="${work.id}" data-offset="1" ${index === total - 1 ? "disabled" : ""}>後へ</button>
    <button type="button" data-remove="${work.id}">外す</button>
    ${addToListButton(work.id)}
  </div>`;
}

let compareResize;
let fitComparison;

function renderCompare() {
  const content = $("#compareContent");
  compareResize?.disconnect();
  fitComparison = null;
  const items = state.compare.map((id) => state.byId.get(id)).filter(Boolean);
  const notes = $("#compareNotes");
  notes.innerHTML = "";
  if (!items.length) {
    content.innerHTML = '<div class="empty">収蔵品一覧で作品を「比較に追加」してください。<br><a href="#gallery">収蔵品一覧</a></div>';
    return;
  }
  const wrapped = dimensions.compareLayout === "wrapped";
  const measured = items.filter((work) => !comparisonReason(work));
  const unmeasured = items.filter((work) => comparisonReason(work));
  const oldCanvas = content.querySelector(".compare-strip, .dimension-board");
  const oldScroll = oldCanvas && [oldCanvas.scrollLeft, oldCanvas.scrollTop];
  const scale = state.scale ?? 1;
  content.style.setProperty("--dimension-unit", `${scale}px`);
  content.innerHTML = `<div class="dimension-tools">
    <a href="#gallery">収蔵品一覧</a>
    ${dimensionLayoutSelect(true)}
    ${measured.length ? `${sizeSlider("compareScale", "縮尺", scale, dimensionScaleRange, scaleLabel(scale))}
      <button type="button" id="autoScale">画面に合わせる</button>
      ${dimensionRuler(scale)}` : ""}
    ${items.some(hasImage) ? `<label class="checkbox"><input type="checkbox" data-dimension-control="showMargins" ${state.showMargins ? "checked" : ""}>配信画像の余白を表示</label>` : ""}
  </div>
  ${wrapped ? `<div class="compare-strip" tabindex="0" role="region" aria-label="作品の寸法比較">
    ${measured.length ? `<div class="compare-row">${measured.map((work, index) => comparisonItem(work, index, measured.length)).join("")}</div>` : ""}
    ${unmeasured.length ? `<div class="compare-unscaled"><h3>寸法要確認</h3>
    <div class="gallery-grid">${unmeasured.map((work, index) => `<article class="card">
      <button class="card-picture" data-detail="${work.id}">${imageMarkup(work, false, state.showMargins)}</button>
      <div class="card-body"><h3 class="card-title">${detailButton(work)}</h3>
      <p class="hint">${escape(comparisonReason(work))}</p>${compareControls(work, index, unmeasured.length)}</div>
    </article>`).join("")}</div></div>` : ""}
  </div>` : '<div id="compareBoard"></div>'}`;
  if (!wrapped) renderDimensionBoard($("#compareBoard"), items, "compare", dimensions.compareLayout);
  const canvas = content.querySelector(".compare-strip, .dimension-board");
  if (measured.length) {
    notes.innerHTML = '<p class="result-line">枠は資料館の法量に基づきます。画像は検出した白い余白を除いて表示します。</p>';
    const maxHeight = Math.max(...measured.map((work) => work.height));
    const maxWidth = Math.max(...measured.map((work) => work.width));
    fitComparison = () => {
      if (state.scale !== null || !canvas.clientWidth) return;
      const {min, max, step} = dimensionScaleRange;
      const padding = getComputedStyle(canvas);
      const horizontalPadding = parseFloat(padding.paddingLeft) + parseFloat(padding.paddingRight);
      const verticalPadding = parseFloat(padding.paddingTop) + parseFloat(padding.paddingBottom);
      const captions = Array.from(canvas.querySelectorAll(".compare-caption, .dimension-caption"));
      const captionHeight = Math.max(...captions.map((caption) => caption.offsetHeight));
      const available = Math.min((canvas.clientWidth - horizontalPadding - 32) / maxWidth,
        (canvas.clientHeight - verticalPadding - captionHeight - 38) / maxHeight);
      const fit = Math.max(min, Math.min(max, Number((Math.floor(available / step) * step).toFixed(2))));
      if ($("#compareScale").valueAsNumber !== fit) updateCompareScale(fit);
    };
    fitComparison();
    compareResize = new ResizeObserver(fitComparison);
    compareResize.observe(canvas);
  }
  if (oldScroll) canvas.scrollTo(...oldScroll);
}

function updateCompareScale(scale) {
  const input = $("#compareScale");
  input.value = scale;
  showSliderValue(input, scaleLabel(scale));
  updateRuler($("#comparePanel .compare-ruler"), scale);
  applyDimensionScale($("#compareContent"), scale);
}

function moveCompared(id, offset) {
  const index = state.compare.indexOf(id);
  const reason = Boolean(comparisonReason(state.byId.get(id)));
  let neighbor = index + offset;
  while (neighbor >= 0 && neighbor < state.compare.length) {
    const work = state.byId.get(state.compare[neighbor]);
    if (work && Boolean(comparisonReason(work)) === reason) break;
    neighbor += offset;
  }
  if (index < 0 || neighbor < 0 || neighbor >= state.compare.length) return;
  const order = [...state.compare];
  [order[index], order[neighbor]] = [order[neighbor], order[index]];
  return setCompare(order);
}

function workLabel(work) {
  return work ? `${titleOf(work)} / ${artistOf(work)} · ${work.id}` : "";
}

function relationWork(value) {
  const match = value.trim().match(/(?:^| · )(\d+)$/);
  return match ? state.byId.get(match[1]) : null;
}

function fillWorkOptions(value) {
  const list = $("#workOptions");
  if (!list) return;
  const terms = normalized(value).trim().split(/\s+/).filter(Boolean);
  const suggested = terms.length
    ? state.works.filter((work) => terms.every((term) => work.searchText.includes(term)))
    : [...state.compare, ...featured].map((id) => state.byId.get(id)).filter(Boolean);
  list.innerHTML = options([...new Set(suggested)].slice(0, 24).map((work) => [workLabel(work), work.id]));
}

function gatherRelationDraft() {
  const form = $("#relationForm");
  if (form) state.relationDraft = {
    ...Object.fromEntries(new FormData(form)), kind: form.elements.kind.value,
  };
}

function relationFields(draft = {}) {
  return `<label>関係<select name="kind">${options(relationKinds.map((kind) => [kind, kind]), draft.kind)}</select></label>
    <label>確度<select name="status">${options([["仮説", "仮説"], ["資料で確認", "資料で確認"]], draft.status)}</select></label>
    <label>根拠・メモ<textarea name="evidence" rows="4" placeholder="共通点や文献のページなど">${escape(draft.evidence)}</textarea></label>`;
}

function renderRelations() {
  const related = state.relations.filter((relation) => state.byId.has(relation.origin) && state.byId.has(relation.target));
  state.focus = [state.focus, related[0]?.origin, "201880001000", state.works[0]?.id].find((id) => state.byId.has(id));
  const focused = state.byId.get(state.focus);
  if (!focused) return;
  if (graphResults?.nodes[0].id !== focused.id) resetNetworkWorkspace();
  const visible = related.filter((relation) => relation.origin === state.focus || relation.target === state.focus);
  const draft = state.relationDraft;
  $("#relationsContent").innerHTML = `${networkToolbar(focused)}
  <section class="network-display" aria-label="資料のネットワーク">
    <div class="network-bar">
      <p id="networkSummary" class="hint" aria-live="polite"></p>
      <div>
        <span id="graphRuler" class="compare-ruler" hidden><i></i><span></span></span>
        <button type="button" id="graphMinus" aria-label="ネットワークを縮小">−</button>
        ${sizeSlider("graphZoom", "表示サイズ", 100, graphZoomRange, "100%")}
        <button type="button" id="graphPlus" aria-label="ネットワークを拡大">＋</button>
        <button type="button" id="graphFit">全体を収める</button>
      </div>
    </div>
    <p id="editorHelp" class="editor-help" data-editor-only>接続口をクリックして展開。見出しをドラッグして作品を移動。空白のドラッグで画面を移動。</p>
    <div id="networkViewport" tabindex="0" aria-label="作品の関係図。ドラッグまたは矢印キーで移動、ホイールで拡大縮小" ${graph.display === "node" ? 'aria-describedby="editorHelp"' : ""}>
      <canvas aria-hidden="true"></canvas><div id="networkNodes"></div>
    </div>
    <div class="network-footer">
      <div id="networkLegend"></div>
      <div class="network-footer-actions">
        <button type="button" id="graphMore">図に追加表示</button>
        <button type="button" id="graphExport">表示中の関係をCSV保存</button>
      </div>
    </div>
  </section>
  <details id="networkLinksPanel" class="network-links-panel">
    <summary>中心と直接つながる資料と根拠</summary>
    <ul id="networkLinks"></ul>
    <button id="graphListMore" type="button" hidden>一覧をさらに表示</button>
  </details>
  <div class="relationship-layout">
    <div>
      <h2 class="network-subheading">この資料に記録した関係</h2>
      <div class="relationship-list">
        ${visible.map((relation) => `<article class="relation">
          <p>${detailButton(state.byId.get(relation.origin))} と ${detailButton(state.byId.get(relation.target))}</p>
          <div class="card-meta"><span class="tag">${escape(relation.kind)}</span><span>${escape(relation.status)}</span></div>
          <p>${escape(relation.evidence)}</p>
          <div class="toolbar"><button type="button" data-edit-relation="${relation.id}">編集</button>
          <button type="button" class="quiet" data-delete-relation="${relation.id}">削除</button></div>
        </article>`).join("") || '<p class="hint">比較や調査で見つけた関係は、根拠を添えて記録できます。</p>'}
      </div>
    </div>
    <form id="relationForm" class="relationship-form">
      <h2>関係を記録</h2>
      <datalist id="workOptions"></datalist>
      <label>作品 A<input name="origin" list="workOptions" required autocomplete="off" placeholder="作品名・作者・資料番号" value="${escape(draft.origin)}"></label>
      <label>作品 B<input name="target" list="workOptions" required autocomplete="off" placeholder="作品名・作者・資料番号" value="${escape(draft.target)}"></label>
      ${relationFields(draft)}
      <button type="submit" class="primary">関係を保存</button>
    </form>
  </div>
  <dialog id="graphExpandDialog" class="graph-expand-dialog" aria-labelledby="graphExpandTitle">
    <form id="graphExpandForm">
      <h2 id="graphExpandTitle"></h2>
      <fieldset class="network-checks"><legend>展開するつながり</legend>
        ${Object.entries(networkModes).map(([key, [label]]) =>
          `<label class="checkbox"><input type="checkbox" name="expandMode" value="${key}">${label}</label>`).join("")}
      </fieldset>
      <p id="graphExpandError" class="hint" role="alert" hidden>展開するつながりを1つ以上選んでください。</p>
      <div class="toolbar"><button type="submit" value="cancel" formmethod="dialog">キャンセル</button>
        <button type="submit" class="primary">展開する</button></div>
    </form>
  </dialog>
  <dialog id="graphConnectionDialog" class="graph-expand-dialog" aria-labelledby="graphConnectionTitle">
    <form id="graphConnectionForm" class="relationship-form">
      <h2 id="graphConnectionTitle">作品をつなぐ</h2>
      <p id="graphConnectionWorks"></p>
      ${relationFields()}
      <p id="graphConnectionError" class="hint" role="alert" hidden></p>
      <div class="toolbar"><button type="submit" value="cancel" formmethod="dialog">キャンセル</button>
        <button type="submit" class="primary">関係を保存</button></div>
    </form>
  </dialog>`;
  fillGraphSuggestions("");
  fillWorkOptions("");
  $("#graphSettings").addEventListener("toggle", (event) => {
    graph.optionsOpen = event.currentTarget.open;
    saveNetwork();
  });
  $("#graphLineSettings").addEventListener("toggle", (event) => {
    graph.lineSettingsOpen = event.currentTarget.open;
    saveNetwork();
  });
  showNetwork(focused);
}

function updateDocumentTitle(route) {
  const label = $(`[data-route="${route}"] .route-label`).textContent;
  document.title = `${label}ー資料館データベース`;
}

function renderRoute(view) {
  const route = catalogRoute();
  const previousRoute = state.route;
  if (route !== previousRoute) {
    if (state.route === "relations") {
      gatherRelationDraft();
      networkView?.destroy();
    }
    if (state.route === "timeline") timelineObserver?.disconnect();
  }
  if (galleryRoutes.includes(route)) {
    $("#galleryGrid").replaceChildren();
    selectScopes(route === "quarantine");
    restoreGalleryView(route, view?.gallery);
  }
  if (view?.timeline) {
    const {opened, collapsed, tags, ...settings} = view.timeline;
    Object.assign(timeline, settings, {opened: new Map(structuredClone(opened)),
      collapsed: new Set(collapsed), selectedTags: new Map(tags)});
    $("#chronoTagQuery").value = view.tagQuery;
    showTagFilters(view.tagsOpen, "chrono");
    timelineIndex = null;
  }
  if (view?.list) Object.assign(listView, view.list);
  if (view?.route === "compare") state.scale = view.scale;
  state.route = route;
  updateDocumentTitle(route);
  if (!view) restoreSearchLink(route);
  $("#copySearchLink-gallery").hidden = route !== "gallery";
  const panel = galleryRoutes.includes(route) ? "gallery" : route;
  for (const element of all(".panel")) element.hidden = element.id !== panel + "Panel";
  for (const link of all("[data-route]")) {
    if (link.dataset.route === route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (panel === "gallery") {
    if (route === "quarantine") loadQuarantine();
    if (state.tagSearch?.route === route) {
      const {tag} = state.tagSearch;
      state.tagSearch = null;
      clearGalleryFilters();
      state.selectedTags.set(tagKey(tag), tag);
      showTagFilters(true);
      syncSearchLink(true);
      resetDimensionOrder(`gallery:${route}`);
      renderGallery();
      $("#tagFiltersToggle").focus({preventScroll: true});
    } else renderGallery();
  }
  if (panel === "compare") renderCompare();
  if (panel === "timeline") renderTimeline(false);
  if (panel === "relations") renderRelations();
  if (panel === "exhibition") renderExhibition();
  if (panel === "history") renderExhibitionHistory();
  if (panel === "lists") {
    renderLists();
    if (previousRoute !== route && (catalogAPI || previousRoute)) refreshLists();
  }
}

function applyFilters(replace = false) {
  syncSearchLink(replace);
  state.shown = pageSize;
  resetDimensionOrder(`gallery:${state.route}`);
  renderGallery();
}

function clearGalleryFilters() {
  for (const id of filterFields) $(`#${id}`).value = id === "sort" ? "recommended" : "";
  $("#imagesOnly").checked = false;
  $("#exhibitedOnly").checked = false;
  state.category = "すべて";
  state.selectedTags.clear();
}

function handleClick(event) {
  const link = event.target.closest('a[href^="#"]');
  const fragment = link?.getAttribute("href").slice(1);
  if (catalogRoutes.includes(fragment?.split("?")[0]) && !link.target && !event.defaultPrevented && event.button === 0 &&
      !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    navigateView(fragment);
    return;
  }
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const action = button.dataset;
  if (action.addToList) openListDialog({work: visibleWork(action.addToList)});
  if (action.detail) openDetail(action.detail);
  if (action.viewer) openViewer(action.viewer);
  if (action.browseTag) {
    if (state.route === "timeline") {
      $("#detailDialog").close();
      timeline.selectedTags = new Map([[tagKey(action.browseTag), action.browseTag]]);
      $("#chronoTagQuery").value = "";
      showTagFilters(true, "chrono");
      renderTimeline();
      syncSearchLink();
      $("#chronoTagFiltersToggle").focus();
      return;
    }
    const route = state.route === "quarantine" ? "quarantine" : "gallery";
    state.tagSearch = {route, tag: action.browseTag};
    navigateView(route, false);
  }
  if (action.selectTag) {
    const group = button.parentElement;
    const key = tagKey(action.selectTag);
    const prefix = state.route === "timeline" ? "chrono" : "";
    const {selectedTags} = tagFilterState(prefix);
    if (!selectedTags.delete(key)) selectedTags.set(key, action.selectTag);
    if (prefix) {
      renderTimeline();
      syncSearchLink();
    } else applyFilters();
    const target = [...group.querySelectorAll("[data-select-tag]")].find((item) =>
      tagKey(item.dataset.selectTag) === key && !item.disabled);
    const fallback = tagFilterField(prefix, "tagFilters").hidden ? "tagFiltersToggle" : "tagQuery";
    (target || tagFilterField(prefix, fallback)).focus();
  }
  if (action.category) {
    state.category = action.category;
    applyFilters();
    $(`[data-category="${action.category}"]`)?.focus();
  }
  if (action.shortlist) writeTask(async () => {
    await saveNote(action.shortlist, {shortlisted: !noteOf(action.shortlist).shortlisted});
    if (state.route === "shortlist") renderGallery();
    toast(noteOf(action.shortlist).shortlisted ? "検討候補に保存しました。" : "検討候補から外しました。");
  });
  if (action.compare) writeTask(async () => {
    const active = selected(action.compare);
    await setCompare(active ? state.compare.filter((id) => id !== action.compare) : [...state.compare, action.compare]);
    toast(active ? "寸法比較から外しました。" : "寸法比較に追加しました。");
  });
  if (action.remove) writeTask(() => {
    const order = dimensionOrders.get("compare");
    if (order) dimensionOrders.set("compare", order.filter((id) => id !== action.remove));
    dimensionPositions.get("compare")?.delete(action.remove);
    return setCompare(state.compare.filter((id) => id !== action.remove));
  });
  if (action.move) writeTask(() => moveCompared(action.move, Number(action.offset)));
  if (action.linkFrom) {
    gatherRelationDraft();
    state.relationDraft.origin = workLabel(state.byId.get(action.linkFrom));
    if (state.route === "relations") {
      $("#detailDialog").close();
      renderRelations();
    } else navigateView("relations", false);
  }
  if (action.chronoWork) {
    const work = state.byId.get(action.chronoWork);
    if (state.route === "timeline") $("#detailDialog").close();
    gotoTimelineYear(work.first_year, work);
    if (state.route === "timeline") syncSearchLink();
  }
  if (action.graphFocus) {
    if (state.route === "relations" && $("#detailDialog").open) $("#detailDialog").close();
    networkFocus(action.graphFocus, button.hasAttribute("data-graph-editor"));
    $("#graphQuery")?.focus({preventScroll: true});
  }
  if (action.graphExpand) openNetworkExpansion(action.graphExpand);
  if (action.editorPort) expandEditorPort(button);
  if (action.editRelation) {
    const relation = state.relations.find((item) => item.id === Number(action.editRelation));
    state.relationDraft = {...relation, origin: workLabel(state.byId.get(relation.origin)),
      target: workLabel(state.byId.get(relation.target))};
    renderRelations();
    const form = $("#relationForm");
    form.elements.origin.readOnly = true;
    form.elements.target.readOnly = true;
    form.elements.kind.disabled = true;
    form.elements.status.focus();
  }
  if (action.deleteRelation && window.confirm("この関係の記録を削除しますか？")) writeTask(async () => {
    gatherRelationDraft();
    const deleted = await request(`/api/relations/${action.deleteRelation}`, "DELETE");
    state.relations = state.relations.filter((item) => item.id !== deleted.deleted);
    if (state.route === "relations") renderRelations();
    toast("関係を削除しました。");
  });
  if (button.id === "loadMore") {
    const start = state.shown;
    state.shown += pageSize;
    focusGalleryEntry(renderGalleryResults(filteredGallery(), start)[start]);
  }
  if (button.id === "autoScale") {
    state.scale = null;
    fitComparison?.();
  }
  if (state.route === "timeline") {
    handleTimelineClick(button);
    if (action.chronoPeriod || action.chronoEvent) syncSearchLink(true);
  }
  if (button.id === "graphPlus") networkView?.zoomBy(1.28);
  if (button.id === "graphMinus") networkView?.zoomBy(1 / 1.28);
  if (button.id === "graphFit") networkView?.fit();
  if (button.id === "graphExport") exportNetwork();
  if (button.id === "graphMore") {
    graph.limit = Math.min(40, graph.limit + 10);
    showNetwork(state.byId.get(state.focus));
  }
  if (button.id === "graphListMore") {
    graph.links += 20;
    renderNetworkLinks(graphResults);
  }
  if (button.id === "retryQuarantine") {
    loadQuarantine();
    renderGallery();
  }
}

function handleChange(event) {
  const input = event.target;
  updateDimensionControl(input);
  if (input.id.endsWith("DimensionScale") || input.id.endsWith("DisplaySize")) saveDimensions();
  if (["imagesOnly", "exhibitedOnly", "sort", "scope", "yearFrom", "yearTo"].includes(input.id)) applyFilters();
  if (state.route === "timeline") {
    handleTimelineChange(input);
    if (["chronoStep", "chronoGroup", "chronoImages", "chronoRanges", "chronoPriority"].includes(input.id)) syncSearchLink();
  }
  updateNetworkControl(input);
}

function handleSubmit(event) {
  const form = event.target;
  if (form.id === "graphExpandForm" && event.submitter?.value !== "cancel") {
    event.preventDefault();
    expandNetwork(form);
  }
  if (form.id === "chronoJump") {
    event.preventDefault();
    const year = form.elements.year.valueAsNumber;
    if (Number.isInteger(year)) {
      gotoTimelineYear(year);
      syncSearchLink();
    }
  }
  if (form.id === "graphSearch") {
    event.preventDefault();
    const work = selectNetworkWork(form.elements.work.value);
    if (work && event.submitter?.value === "add") {
      addEditorNode(work.id);
      form.elements.work.value = workLabel(state.byId.get(state.focus));
    } else if (work) networkFocus(work.id);
    else toast("候補から作品を選ぶか、資料番号を入力してください。");
  }
  if (form.id === "noteForm") {
    event.preventDefault();
    const id = state.detailId;
    if (!state.byId.has(id)) return;
    const data = new FormData(form);
    const tags = data.get("tags").split(/[,、，\n]/);
    const note = data.get("note");
    writeTask(async () => {
      await saveNote(id, {note, tags});
      if (["gallery", "shortlist"].includes(state.route)) renderGallery();
      if (state.route === "timeline") renderTimeline();
      toast("メモを保存しました。");
    });
  }
  const editorConnection = form.id === "graphConnectionForm" && event.submitter?.value !== "cancel";
  if (form.id === "relationForm" || editorConnection) {
    event.preventDefault();
    const origin = editorConnection ? state.byId.get(form.dataset.origin) : relationWork(form.elements.origin.value);
    const target = editorConnection ? state.byId.get(form.dataset.target) : relationWork(form.elements.target.value);
    if (!origin || !target) {
      toast("候補から作品を選ぶか、資料番号を入力してください。");
      return;
    }
    const kind = form.elements.kind.value;
    const status = form.elements.status.value;
    const evidence = form.elements.evidence.value;
    const submit = event.submitter;
    const errorText = editorConnection ? $("#graphConnectionError") : null;
    if (errorText) errorText.hidden = true;
    if (submit) submit.disabled = true;
    writeTask(async () => {
      try {
        const saved = await request("/api/relations", "POST", {origin: origin.id, target: target.id, kind, status, evidence});
        state.relations = [saved, ...state.relations.filter((item) => item.id !== saved.id)];
        if (editorConnection) {
          form.closest("dialog").close();
          if (state.route === "relations") gatherRelationDraft();
        } else {
          state.focus = saved.origin;
          state.relationDraft = {};
        }
        if (state.route === "relations") renderRelations();
        if (editorConnection) $(`[data-network-node="${origin.id}"] [data-editor-wire]`)?.focus({preventScroll: true});
        saveNetwork();
        toast("関係を保存しました。");
      } catch (error) {
        if (!errorText?.closest("dialog").open) throw error;
        errorText.textContent = error.message;
        errorText.hidden = false;
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  }
}

function bindEvents() {
  addCatalogArtistFilter();
  bindGalleryDisplaySettings();
  bindTimelineSettings();
  bindCloudGalleryDefaults();
  bindLists();
  bindExhibition();
  addSearchLinkButton($("#moreFilters"), "gallery");
  addSearchLinkButton($("#chronoTagFiltersToggle"), "timeline");
  for (const prefix of ["", "chrono"]) {
    const fields = $("#tagFilterFields").content.cloneNode(true);
    for (const field of fields.querySelectorAll("[id]")) field.id = tagFilterId(prefix, field.id);
    const panel = tagFilterField(prefix, "tagFilters");
    panel.append(fields);
    tagFilterField(prefix, "tagQuery").addEventListener("input", () => renderTagOptions(prefix));
    tagFilterField(prefix, "tagFiltersToggle").addEventListener("click", () => {
      showTagFilters(panel.hidden, prefix);
      if (!panel.hidden) {
        if (prefix) renderTimelineTagFilters();
        else renderTagFilters(filteredGallery());
      }
    });
  }
  document.addEventListener("click", handleClick);
  document.addEventListener("change", handleChange);
  document.addEventListener("submit", handleSubmit);
  document.addEventListener("input", (event) => {
    const input = event.target;
    if (input.id === "search" || input.id === "artistFilter" || sizeFilterFields.includes(input.id)) applyFilters(true);
    if (input.id.endsWith("DisplaySize")) updateDisplaySize(input);
    if (input.id.endsWith("DimensionScale")) updateDimensionScale(input);
    if (input.id === "compareScale") {
      state.scale = input.valueAsNumber;
      updateCompareScale(state.scale);
    }
    if (input.id === "graphZoom") networkView?.zoomTo(input.valueAsNumber / 100);
    if (input.list?.id === "workOptions") fillWorkOptions(input.value);
    if (input.id === "graphQuery") fillGraphSuggestions(input.value);
  });
  const sidebar = $(".sidebar");
  new ResizeObserver(() => {
    $("#comparePanel").style.setProperty("--sidebar-height", `${sidebar.offsetHeight}px`);
  }).observe(sidebar);
  document.addEventListener("load", (event) => {
    const image = event.target;
    if (image.dataset?.workImage) ArtworkCrop.updateFrame(image, visibleWork(image.dataset.workImage));
  }, true);
  document.addEventListener("error", (event) => {
    if (!event.target.dataset?.workImage) return;
    if (ArtworkCrop.retryWithoutCors(event.target)) return;
    const folderImage = event.target.closest(".gallery-folder-image");
    if (folderImage) {
      folderImage.remove();
      return;
    }
    const replacement = document.createElement("span");
    replacement.className = "no-image";
    replacement.textContent = "画像を読み込めません";
    (event.target.closest(".artwork-window") || event.target).replaceWith(replacement);
  }, true);
  $("#moreFilters").addEventListener("click", () => {
    $("#extraFilters").hidden = !$("#extraFilters").hidden;
    $("#moreFilters").setAttribute("aria-expanded", !$("#extraFilters").hidden);
  });
  $("#resetFilters").addEventListener("click", () => {
    clearGalleryFilters();
    applyFilters();
  });
  $("#closeDetail").addEventListener("click", () => $("#detailDialog").close());
  $("#closeViewer").addEventListener("click", () => $("#viewer").close());
  $("#viewerImage").addEventListener("load", initializeViewerImage);
  $("#viewerImage").addEventListener("error", (event) => {
    if (!ArtworkCrop.retryWithoutCors(event.target)) toast("画像を読み込めません。");
  });
  $("#viewerMargins").addEventListener("change", fitViewer);
  $("#fitImage").addEventListener("click", fitViewer);
  $("#actualImage").addEventListener("click", () => zoomViewer(1));
  $("#zoomIn").addEventListener("click", () => zoomViewer(state.viewerScale * 1.25));
  $("#zoomOut").addEventListener("click", () => zoomViewer(state.viewerScale / 1.25));
  bindViewHistory();
}

function prepareWorks(works) {
  return works.map((work) => ({
    ...work, groups: [...new Set(work.scopes.map((scope) => scopes[scope][0]))],
    catalogTags: new Map((work.catalog_tags || []).map((label) => [tagKey(label), label])),
    searchText: normalized([work.title, work.artist, work.id, work.remark, work.material, work.technique,
      work.date_label, work.attribute, ...work.scopes.map((scope) => scopes[scope][1]), ...(work.catalog_tags || [])].join(" ")),
  }));
}

function selectScopes(isolated) {
  const groups = Object.entries(scopes).filter(([, [group]]) => !isolated || group === "卒業制作");
  $("#scope").innerHTML = options([["", "指定なし"], ...groups.map(([scope, [, label]]) => [scope, label])]);
}

async function initialize() {
  if (catalogAPI) {
    $("#editionLabel").textContent = "公開資料室";
    $("#listsHeadingTitle").textContent = "共有リスト";
    $('[data-route="lists"] .route-label').textContent = "共有リスト";
    $("#catalogSource").textContent = "出典　京都市立芸術大学芸術資料館";
    $("#quarantineNotice").textContent = "資料館の「日本・東洋画」に該当しなかった卒業・修了作品です。公開目録と掲載条件を確認できた画像を閲覧できます。";
    const exportLink = $("#reviewExport");
    exportLink.href = "#";
    exportLink.title = "このブラウザーの検討記録をJSONで書き出す";
    exportLink.addEventListener("click", exportBrowserReview);
  }
  updateDocumentTitle(catalogRoute());
  const [catalog, review] = await Promise.all([loadCatalog("catalog"), request("/api/review"), restorePublicGalleryDisplay()]);
  state.works = prepareWorks(catalog.works);
  state.byId = new Map(state.works.map((work) => [work.id, work]));
  for (const work of state.works) {
    for (const [key, label] of work.catalogTags) publicTagLabels.set(key, label);
  }
  state.quarantineCount = catalog.quarantine_count;
  $("#quarantineCount").textContent = number.format(state.quarantineCount);
  Object.assign(state, review);
  restoreNetwork();
  restoreTimeline();
  restoreDimensions();
  selectScopes(false);
  $("#heroImages").innerHTML = featured.slice(0, 3).map((id) => state.byId.get(id))
    .filter((work) => work?.image).map((work) => `<button class="hero-image" data-detail="${work.id}"
      aria-label="${escape(titleOf(work))}の資料詳細">${imageMarkup(work, true)}<span class="hero-title">${escape(titleOf(work))}</span></button>`).join("");
  $("#heroImages").hidden = !$("#heroImages").childElementCount;
  $("#appMessage").hidden = true;
  updateCounts();
  bindEvents();
  bindExhibitionHistory();
  activateView();
}

initialize().catch((error) => {
  $("#appMessage").textContent = `読み込みに失敗しました。${error.message}`;
});
