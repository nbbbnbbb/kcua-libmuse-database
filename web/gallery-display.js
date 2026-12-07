"use strict";

const galleryFields = {
  groups: {label: "分類", size: 12, color: "#344c3f", content: (work) => tagsOf(work)},
  date: {label: "制作年", size: 12, content: (work) => escape(dateOf(work))},
  title: {label: "作品名", size: 17, color: "#242c25", content: (work) => detailButton(work)},
  artist: {label: "作者", size: 14, content: (work) => escape(artistOf(work))},
  catalogTags: {label: "主要な目録タグ", size: 12, color: "#344c3f",
    content: (work) => mainTags.filter((tag) => work.catalogTags.has(tag)).map(browseTag).join("")},
  personalTags: {label: "自分のタグ", size: 12, content: (work) => escape(noteOf(work.id).tags.join("・"))},
  id: {label: "資料番号", value: (work) => work.id},
  collection: {label: "コレクション・属性", value: (work) => work.scopes.map((scope) => scopes[scope][1]).join("、")},
  attribute: {label: "資料の属性", value: (work) => work.attribute},
  size: {label: "法量", value: (work) => work.size_label},
  measuredSize: {label: "寸法・確認状況（寸法比較表示）", dimensionOnly: true, content: (work) => {
    const reason = comparisonReason(work);
    return reason ? `<span title="${escape(reason)}">寸法要確認</span>` : `縦 ${work.height} × 横 ${work.width} cm`;
  }},
  form: {label: "形態・員数", value: (work) => work.form},
  technique: {label: "技法", value: (work) => work.technique},
  material: {label: "材質", value: (work) => work.material},
  remark: {label: "備考", value: (work) => work.remark},
  acquisition: {label: "受入", value: (work) => work.acquisition},
  note: {label: "検討メモ", value: (work) => noteOf(work.id).note},
};

const galleryDisplayKey = "kcua-gallery-display";
const galleryFontRange = {min: 8, max: 48};
const galleryGroupPageSize = 8;
let galleryDefaults = galleryDisplaySettings();
let galleryDisplay = galleryDefaults;

function galleryDisplaySettings(saved, defaults) {
  const validColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  const boolean = (value, fallback) => typeof value === "boolean" ? value : fallback;
  return {
    placement: ["overlay", "separate"].includes(saved?.placement) ? saved.placement : (defaults?.placement ?? "separate"),
    groupAccessions: boolean(saved?.groupAccessions, defaults?.groupAccessions ?? true),
    accessionGrouping: ["base", "full"].includes(saved?.accessionGrouping) ? saved.accessionGrouping : (defaults?.accessionGrouping ?? "base"),
    fields: Object.fromEntries(Object.entries(galleryFields).map(([key, definition]) => {
      const field = saved?.fields?.[key];
      const fallback = defaults?.fields[key];
      const size = field?.size;
      const opacity = field?.backgroundOpacity;
      return [key, {
        enabled: boolean(field?.enabled, fallback?.enabled ?? Boolean(definition.content)),
        size: Number.isInteger(size) && size >= galleryFontRange.min && size <= galleryFontRange.max ? size : fallback?.size ?? definition.size ?? 12,
        color: validColor(field?.color) ? field.color.toLowerCase() : fallback?.color ?? definition.color ?? "#566259",
        background: validColor(field?.background) ? field.background.toLowerCase() : fallback?.background ?? "#fffefa",
        useBackground: boolean(field?.useBackground, fallback?.useBackground ?? false),
        backgroundOpacity: Number.isInteger(opacity) && opacity >= 0 && opacity <= 100 ? opacity : fallback?.backgroundOpacity ?? 50,
      }];
    })),
  };
}

async function restoreGalleryDisplay() {
  if (catalogAPI) {
    try {
      const response = await fetch("./gallery-defaults.json", {cache: "no-cache"});
      if (response.ok) galleryDefaults = galleryDisplaySettings(await response.json());
    } catch { /* Keep the built-in defaults if the public file cannot be loaded. */ }
  }
  galleryDisplay = galleryDefaults;
  try { galleryDisplay = galleryDisplaySettings(JSON.parse(localStorage.getItem(galleryDisplayKey)), galleryDefaults); }
  catch { /* Keep defaults if browser storage is unavailable or invalid. */ }
}

function fillGalleryDisplayForm(settings) {
  const form = $("#galleryDisplayForm");
  form.elements.placement.value = settings.placement;
  form.elements.groupAccessions.checked = settings.groupAccessions;
  form.elements.accessionGrouping.value = settings.accessionGrouping;
  $("#galleryFieldSettings").innerHTML = Object.entries(galleryFields).map(([key, {label}]) => {
    const field = settings.fields[key];
    return `<fieldset class="gallery-field-settings"><legend>${label}</legend>
      <label class="checkbox"><input type="checkbox" name="${key}-enabled" ${field.enabled ? "checked" : ""}>表示する</label>
      <label>文字サイズ (px)<input type="number" name="${key}-size" value="${field.size}"
        min="${galleryFontRange.min}" max="${galleryFontRange.max}" required></label>
      <label>文字色<input type="color" name="${key}-color" value="${field.color}"></label>
      <label>背景色<input type="color" name="${key}-background" value="${field.background}"></label>
      <label class="checkbox"><input type="checkbox" name="${key}-useBackground" ${field.useBackground ? "checked" : ""}>背景色を使う</label>
      <label>重ねた背景の不透明度 (%)<input type="number" name="${key}-backgroundOpacity"
        value="${field.backgroundOpacity}" min="0" max="100" required></label>
    </fieldset>`;
  }).join("");
}

function readGalleryDisplayForm(form) {
  const data = new FormData(form);
  return galleryDisplaySettings({
    placement: data.get("placement"), groupAccessions: data.has("groupAccessions"), accessionGrouping: data.get("accessionGrouping"),
    fields: Object.fromEntries(Object.keys(galleryFields).map((key) => [key, {
      enabled: data.has(`${key}-enabled`), size: Number(data.get(`${key}-size`)),
      color: data.get(`${key}-color`), background: data.get(`${key}-background`),
      useBackground: data.has(`${key}-useBackground`),
      backgroundOpacity: Number(data.get(`${key}-backgroundOpacity`)),
    }])),
  });
}

function bindGalleryDisplaySettings() {
  const dialog = $("#gallerySettingsDialog");
  const form = $("#galleryDisplayForm");
  const publish = $("#galleryPublishSettings");
  const publishStatus = $("#galleryPublishStatus");
  const publishText = $("#galleryPublishText");
  const reset = $("#resetGallerySettings");
  if (catalogAPI) {
    publish.hidden = false;
    reset.textContent = "公開版の既定値に戻す";
  }
  $("#openGallerySettings").addEventListener("click", () => {
    fillGalleryDisplayForm(galleryDisplay);
    publish.open = false;
    publishStatus.textContent = "";
    publishText.hidden = true;
    dialog.showModal();
  });
  $("#closeGallerySettings").addEventListener("click", () => dialog.close());
  reset.addEventListener("click", () => fillGalleryDisplayForm(galleryDefaults));
  $("#copyGalleryDefaults").addEventListener("click", async () => {
    if (!form.reportValidity()) return;
    const json = JSON.stringify(readGalleryDisplayForm(form), null, 2) + "\n";
    try {
      await navigator.clipboard.writeText(json);
      publishStatus.textContent = "設定をコピーしました。GitHub の編集画面に貼り付けてください。";
      publishText.hidden = true;
    } catch {
      publishStatus.textContent = "表示された設定をコピーして、GitHub の編集画面に貼り付けてください。";
      publishText.hidden = false;
      const text = publishText.querySelector("textarea");
      text.value = json;
      text.select();
    }
  });
  $("#galleryFieldSettings").addEventListener("input", (event) => {
    const input = event.target;
    if (input.matches('[name$="-background"], [name$="-backgroundOpacity"]')) {
      input.closest("fieldset").querySelector('[name$="-useBackground"]').checked = true;
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = readGalleryDisplayForm(form);
    if (settings.groupAccessions !== galleryDisplay.groupAccessions || settings.accessionGrouping !== galleryDisplay.accessionGrouping) {
      state.galleryGroupLimits.clear();
    }
    galleryDisplay = settings;
    try {
      const json = JSON.stringify(galleryDisplay);
      if (json === JSON.stringify(galleryDefaults)) localStorage.removeItem(galleryDisplayKey);
      else localStorage.setItem(galleryDisplayKey, json);
    }
    catch { toast("このブラウザーに一覧の設定を保存できません。現在開いている画面に適用しました。"); }
    renderGallery();
    dialog.close();
  });
}

function galleryInfo(work, overlay, dimension = false) {
  const fields = Object.entries(galleryFields).map(([key, definition]) => {
    const field = galleryDisplay.fields[key];
    if (!field.enabled || (definition.dimensionOnly && !dimension)) return "";
    const value = definition.value && display(definition.value(work), "");
    const content = definition.content ? definition.content(work) : value && `<span>${definition.label}：</span>${escape(value)}`;
    if (!content) return "";
    const background = field.useBackground ? field.background : "transparent";
    const style = `--field-size:${field.size}px;--field-color:${field.color};--field-background:${background};--field-opacity:${field.backgroundOpacity}%`;
    const tag = key === "title" ? "h3" : "div";
    const text = ["groups", "catalogTags"].includes(key) ? content : `<span class="gallery-field-text">${content}</span>`;
    return `<${tag} class="gallery-field gallery-field-${key}${field.useBackground ? " has-background" : ""}" style="${style}">${text}</${tag}>`;
  }).join("");
  return fields ? `<div class="gallery-info${overlay ? " is-overlay" : ""}">${fields}</div>` : "";
}

function galleryMedia(picture, info, overlay, work, showMargins = false) {
  if (!overlay || !info) return picture;
  const bounds = !showMargins && cropBounds(work);
  const ratio = bounds ? (bounds[2] - bounds[0]) / (bounds[3] - bounds[1]) : work.pixels?.[0] / work.pixels?.[1];
  const fit = Number.isFinite(ratio) && ratio > 0;
  return `<div class="gallery-media">${picture}
    <div class="gallery-overlay-frame">
      <div class="gallery-overlay-art${fit ? " is-fit" : ""}" ${fit ? `style="--art-ratio:${ratio}"` : ""}>${info}</div>
    </div>
  </div>`;
}

function accessionOf(work) {
  return galleryDisplay.accessionGrouping === "base" && /^\d{12}$/.test(work.id) ? work.id.slice(0, -3) : work.id;
}

function galleryEntries(works) {
  if (!galleryDisplay.groupAccessions) return works;
  const groups = new Map();
  for (const work of works) {
    const id = accessionOf(work);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(work);
  }
  return Array.from(groups, ([id, items]) => items.length === 1 ? items[0] : {id, items});
}

const galleryGroupLimit = (id) => state.galleryGroupLimits.get(id) ?? galleryGroupPageSize;
const galleryGroupCount = (total, shown) => shown >= total ? `${number.format(total)}件` : `${number.format(total)}件中${number.format(shown)}件を表示`;
const galleryDimensionKey = () => `gallery:${state.route}`;

function galleryGroupMarkup(group, cards = "") {
  const id = escape(group.id);
  const limit = galleryGroupLimit(group.id);
  return `<section class="gallery-group" data-gallery-group="${id}" aria-labelledby="galleryGroup-${id}">
    <header class="gallery-group-heading">
      <h3 id="galleryGroup-${id}" tabindex="-1">資料番号 ${id}</h3>
      <small class="gallery-group-count" aria-live="polite">${galleryGroupCount(group.items.length, limit)}</small>
    </header>
    <div class="gallery-group-items">${cards}</div>
    <button type="button" class="gallery-group-more quiet" data-gallery-group-more="${id}"
      aria-label="グループ内をさらに表示（資料番号 ${id}）" ${group.items.length <= limit ? "hidden" : ""}>グループ内をさらに表示</button>
  </section>`;
}

function renderGalleryCards(grid, entries, appendFrom) {
  const markup = entries.slice(appendFrom).map((entry, index) => {
    if (!entry.items) return card(entry, appendFrom + index);
    const cards = entry.items.slice(0, galleryGroupLimit(entry.id)).map((work) => card(work, pageSize)).join("");
    return galleryGroupMarkup(entry, cards);
  }).join("");
  if (appendFrom) grid.insertAdjacentHTML("beforeend", markup);
  else grid.innerHTML = markup;
}

function renderGalleryDimensions(grid, entries) {
  const sections = [];
  let singles;
  for (const entry of entries) {
    if (entry.items) {
      sections.push(entry);
      singles = null;
    } else {
      if (!singles) {
        singles = [];
        sections.push(singles);
      }
      singles.push(entry);
    }
  }
  grid.innerHTML = sections.map((section) => Array.isArray(section) ? "<div></div>" : galleryGroupMarkup(section)).join("");
  sections.forEach((section, index) => {
    const host = grid.children[index];
    if (Array.isArray(section)) {
      const key = sections.length === 1 ? galleryDimensionKey() : `${galleryDimensionKey()}:works:${section[0].id}`;
      renderDimensionBoard(host, section, key);
    } else {
      const items = section.items.slice(0, galleryGroupLimit(section.id));
      renderDimensionBoard(host.querySelector(".gallery-group-items"), items, `${galleryDimensionKey()}:group:${section.id}`);
    }
  });
}

function loadMoreGalleryGroup(button) {
  const id = button.dataset.galleryGroupMore;
  const items = filteredGallery().filter((work) => accessionOf(work) === id);
  const start = galleryGroupLimit(id);
  const limit = Math.min(items.length, start + galleryGroupPageSize);
  if (limit <= start) return;
  state.galleryGroupLimits.set(id, limit);
  const section = button.closest(".gallery-group");
  const host = section.querySelector(".gallery-group-items");
  if ($("#galleryGrid").classList.contains("is-dimension-grid")) {
    renderDimensionBoard(host, items.slice(0, limit), `${galleryDimensionKey()}:group:${id}`);
  } else {
    host.insertAdjacentHTML("beforeend", items.slice(start, limit).map((work) => card(work, pageSize)).join(""));
  }
  section.querySelector(".gallery-group-count").textContent = galleryGroupCount(items.length, limit);
  button.hidden = items.length <= limit;
  focusGalleryEntry(items[start]);
}
