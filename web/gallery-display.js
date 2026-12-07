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
let galleryDefaults = galleryDisplaySettings();
let galleryDisplay = galleryDefaults;

function galleryDisplaySettings(saved, defaults) {
  const validColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  const boolean = (value, fallback) => typeof value === "boolean" ? value : fallback;
  return {
    placement: ["overlay", "separate"].includes(saved?.placement) ? saved.placement : (defaults?.placement ?? "separate"),
    groupAccessions: boolean(saved?.groupAccessions, defaults?.groupAccessions ?? true),
    fields: Object.fromEntries(Object.entries(galleryFields).map(([key, definition]) => {
      const field = saved?.fields?.[key];
      const fallback = defaults?.fields[key];
      const size = field?.size;
      return [key, {
        enabled: boolean(field?.enabled, fallback?.enabled ?? Boolean(definition.content)),
        size: Number.isInteger(size) && size >= galleryFontRange.min && size <= galleryFontRange.max ? size : fallback?.size ?? definition.size ?? 12,
        color: validColor(field?.color) ? field.color.toLowerCase() : fallback?.color ?? definition.color ?? "#566259",
        background: validColor(field?.background) ? field.background.toLowerCase() : fallback?.background ?? "#fffefa",
        useBackground: boolean(field?.useBackground, fallback?.useBackground ?? false),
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
  $("#galleryFieldSettings").innerHTML = Object.entries(galleryFields).map(([key, {label}]) => {
    const field = settings.fields[key];
    return `<fieldset class="gallery-field-settings"><legend>${label}</legend>
      <label class="checkbox"><input type="checkbox" name="${key}-enabled" ${field.enabled ? "checked" : ""}>表示する</label>
      <label>文字サイズ (px)<input type="number" name="${key}-size" value="${field.size}"
        min="${galleryFontRange.min}" max="${galleryFontRange.max}" required></label>
      <label>文字色<input type="color" name="${key}-color" value="${field.color}"></label>
      <label>背景色<input type="color" name="${key}-background" value="${field.background}"></label>
      <label class="checkbox"><input type="checkbox" name="${key}-useBackground" ${field.useBackground ? "checked" : ""}>背景色を使う</label>
    </fieldset>`;
  }).join("");
}

function readGalleryDisplayForm(form) {
  const data = new FormData(form);
  return galleryDisplaySettings({
    placement: data.get("placement"), groupAccessions: data.has("groupAccessions"),
    fields: Object.fromEntries(Object.keys(galleryFields).map((key) => [key, {
      enabled: data.has(`${key}-enabled`), size: Number(data.get(`${key}-size`)),
      color: data.get(`${key}-color`), background: data.get(`${key}-background`),
      useBackground: data.has(`${key}-useBackground`),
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
    if (input.name.endsWith("-background")) input.closest("fieldset").querySelector('[name$="-useBackground"]').checked = true;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    galleryDisplay = readGalleryDisplayForm(form);
    if (!galleryDisplay.groupAccessions) state.galleryFolder = null;
    try {
      const settings = JSON.stringify(galleryDisplay);
      if (settings === JSON.stringify(galleryDefaults)) localStorage.removeItem(galleryDisplayKey);
      else localStorage.setItem(galleryDisplayKey, settings);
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
    const style = `--field-size:${field.size}px;--field-color:${field.color};--field-background:${background}`;
    const tag = key === "title" ? "h3" : "div";
    return `<${tag} class="gallery-field gallery-field-${key}${field.useBackground ? " has-background" : ""}" style="${style}">${content}</${tag}>`;
  }).join("");
  return fields ? `<div class="gallery-info${overlay ? " is-overlay" : ""}">${fields}</div>` : "";
}

function galleryMedia(picture, info, overlay) {
  return overlay && info ? `<div class="gallery-media">${picture}${info}</div>` : picture;
}

const accessionOf = (work) => /^\d{12}$/.test(work.id) ? work.id.slice(0, -3) : work.id;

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

function galleryFolderCard(folder, dimension = false, movable = false) {
  const first = folder.items[0];
  const title = folder.items.every((work) => work.title === first.title) ? display(first.title, "") : "";
  const cover = folder.items.find(hasImage);
  return `<article class="${dimension ? "dimension-card" : "card"} gallery-folder-card"
    ${dimension ? `data-dimension-card="${folder.id}"` : ""}>
    <button type="button" class="gallery-folder-button" data-gallery-folder="${folder.id}">
      <span class="gallery-folder-cover" aria-hidden="true">${cover ? imageMarkup(cover) : ""}</span>
      <span>資料番号 ${folder.id}</span>
      ${title && galleryDisplay.fields.title.enabled ? `<strong>${escape(title)}</strong>` : ""}
      <small>${number.format(folder.items.length)}件を開く</small>
    </button>
    ${movable ? dimensionHandle(`資料番号 ${folder.id}`) : ""}
  </article>`;
}
