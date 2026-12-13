"use strict";

const visitKinds = ["", "卒業制作", "絵手本・模本", "第1期の絵手本・模本", "その他"];

function matchesVisitKind(work, kind) {
  const graduation = work.kinds.includes("卒業制作");
  const studies = work.kinds.includes("絵手本") || work.kinds.includes("模本");
  switch (kind) {
    case "卒業制作": return graduation;
    case "絵手本・模本": return studies;
    case "第1期の絵手本・模本": return studies && Boolean(work.phaseOne?.length);
    case "その他": return !graduation && !studies;
    case "絵手本":
    case "模本": return work.kinds.includes(kind);
    default: return true;
  }
}

function filterVisitWorks(works, {kind, query, images, tags}) {
  const terms = canon(query).split(/\s+/).filter(Boolean);
  return works.filter(work => matchesVisitKind(work, kind) && (!images || work.image) &&
    terms.every(term => work.search.includes(term)) && tags.every(tag => work.tags.has(tag)));
}

function countVisitTags(works) {
  const counts = new Map();
  for (const work of works) {
    for (const [key, label] of work.tags) {
      const tag = counts.get(key);
      if (tag) tag.count++;
      else counts.set(key, {label, count: 1});
    }
  }
  return counts;
}

function wireVisitFilters({defaultImages = true, onChange}) {
  const header = $(".visit-header");
  const host = $("#visit-filters");
  host.innerHTML = `
    <div class="visit-filter-main">
      <div class="visit-kinds" role="group" aria-label="資料の種類"></div>
      <button id="open-finder" class="filter-toggle" type="button" aria-expanded="false" aria-controls="finder" data-visit-control="finder">検索</button>
    </div>
    <form id="finder" class="visit-finder" aria-label="作品を検索" hidden>
      <label class="visit-search-input">作品名・作家・番号<input type="search" id="q" maxlength="120"></label>
      <button type="submit">探す</button>
      <label class="image-filter"><input id="images" type="checkbox">画像のある作品のみ</label>
      <button id="clear-filters" type="button">条件を戻す</button>
    </form>
    <div class="visit-tagbar" hidden>
      <span>タグ</span><div class="visit-tags" id="visit-tags" role="group" aria-label="目録タグ"></div>
      <button class="filter-toggle" id="expand-tags" type="button" aria-expanded="false" aria-controls="visit-tags" data-visit-control="tags">展開</button>
    </div>`;
  const kindButtons = $(".visit-kinds"), tagBar = $(".visit-tagbar"), tagButtons = $("#visit-tags");
  const finder = $("#finder"), finderToggle = $("#open-finder"), expandTags = $("#expand-tags");
  const search = $("#q"), images = $("#images");
  const buttonsByTag = new Map();
  let state;

  function chip(text, data, value) {
    const button = el("button", text);
    button.type = "button";
    button.dataset[data] = value;
    return button;
  }

  function showFinder(open) {
    finder.hidden = !open;
    finderToggle.setAttribute("aria-expanded", String(open));
  }

  function writeFilters(params) {
    for (const key of ["q", "group", "images", "tag"]) params.delete(key);
    if (state.query) params.set("q", state.query);
    if (state.kind) params.set("group", state.kind);
    if (state.images !== defaultImages || images.dataset.changed) params.set("images", state.images ? "1" : "0");
    for (const tag of state.tags) params.append("tag", tag);
    return params;
  }

  function refresh() {
    const kind = ["絵手本", "模本"].includes(state.kind) ? "絵手本・模本" : state.kind;
    for (const button of kindButtons.children) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    const outgoing = writeFilters(new URLSearchParams()).toString();
    const preview = new URLSearchParams(location.search).get("preview") === "1" ? "?preview=1" : "";
    for (const link of header.querySelectorAll(".visit-views a")) {
      link.href = link.pathname + preview + (outgoing ? "#" + outgoing : "");
    }
  }

  function restore(params = new URLSearchParams(location.hash.slice(1))) {
    const group = params.get("group"), imageFilter = params.get("images");
    state = {
      query: (params.get("q") || "").slice(0, 120),
      kind: [...visitKinds, "絵手本", "模本"].includes(group) ? group : "",
      images: imageFilter === "1" || (imageFilter !== "0" && defaultImages),
      tags: [...new Set(params.getAll("tag").map(canon).filter(Boolean))],
    };
    search.value = state.query;
    images.checked = state.images;
    if (imageFilter === "0" || imageFilter === "1") images.dataset.changed = "true";
    else delete images.dataset.changed;
    if (state.query || imageFilter !== null) showFinder(true);
    refresh();
  }

  function save(params = new URLSearchParams(location.hash.slice(1))) {
    const query = writeFilters(params).toString();
    const hash = query ? "#" + query : "";
    if (location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash);
  }

  function changed() {
    refresh();
    onChange();
  }

  function updateTagCounts(works) {
    const counts = countVisitTags(works);
    for (const tag of state.tags) {
      if (buttonsByTag.has(tag)) continue;
      const button = chip("", "tag", tag);
      buttonsByTag.set(tag, button);
      tagButtons.append(button);
    }
    for (const [key, button] of buttonsByTag) {
      const selected = state.tags.includes(key);
      if (!selected && !button.dataset.catalogTag) {
        button.remove();
        buttonsByTag.delete(key);
        continue;
      }
      const label = button.dataset.catalogTag ?? key;
      const text = `${label}（${nf.format(counts.get(key)?.count ?? 0)}件）`;
      if (button.textContent !== text) button.textContent = text;
      button.setAttribute("aria-pressed", String(selected));
    }
    tagBar.hidden = buttonsByTag.size === 0;
    expandTags.hidden = buttonsByTag.size < 2;
  }

  kindButtons.append(...visitKinds.map(kind => chip(kind || "すべて", "kind", kind)));
  kindButtons.addEventListener("click", event => {
    const button = event.target.closest("[data-kind]");
    if (button) {
      state.kind = button.dataset.kind;
      globalThis.VisitAnalytics?.track("kind", {value: state.kind || "すべて"}, event);
      changed();
    }
  });
  tagButtons.addEventListener("click", event => {
    const button = event.target.closest("[data-tag]");
    const tag = button?.dataset.tag;
    if (!tag) return;
    const selected = !state.tags.includes(tag);
    state.tags = selected ? [...state.tags, tag] : state.tags.filter(value => value !== tag);
    if (button.dataset.catalogTag) globalThis.VisitAnalytics?.track("tag", {value: button.dataset.catalogTag, selected}, event);
    changed();
  });
  expandTags.addEventListener("click", () => {
    const expanded = expandTags.getAttribute("aria-expanded") !== "true";
    expandTags.setAttribute("aria-expanded", String(expanded));
    expandTags.textContent = expanded ? "閉じる" : "展開";
    tagBar.classList.toggle("expanded", expanded);
  });
  finderToggle.addEventListener("click", () => {
    showFinder(finder.hidden);
    if (!finder.hidden) search.focus();
  });
  finder.addEventListener("submit", event => {
    event.preventDefault();
    state.query = search.value.trim();
    globalThis.VisitAnalytics?.track("search", {}, event);
    changed();
  });
  search.addEventListener("search", () => {
    state.query = search.value.trim();
    changed();
  });
  images.addEventListener("change", event => {
    state.images = images.checked;
    globalThis.VisitAnalytics?.track("images", {selected: state.images}, event);
    images.dataset.changed = "true";
    changed();
  });
  $("#clear-filters").addEventListener("click", event => {
    globalThis.VisitAnalytics?.track("reset", {}, event);
    restore(new URLSearchParams());
    onChange();
  });

  restore();
  const measureHeader = () => document.documentElement.style.setProperty("--visit-header-height", header.offsetHeight + "px");
  measureHeader();
  new ResizeObserver(measureHeader).observe(header);

  return {
    restore, save,
    get imagesOnly() { return state.images; },
    apply(works, {images = state.images} = {}) {
      const filtered = filterVisitWorks(works, {...state, images});
      updateTagCounts(filtered);
      measureHeader();
      return filtered;
    },
    setTags(works) {
      const sorted = [...countVisitTags(works)].sort(([, a], [, b]) => b.count - a.count || a.label.localeCompare(b.label, "ja"));
      buttonsByTag.clear();
      for (const [key, {label}] of sorted) {
        const button = chip("", "tag", key);
        button.dataset.catalogTag = label;
        buttonsByTag.set(key, button);
      }
      tagButtons.replaceChildren(...buttonsByTag.values());
    },
  };
}
