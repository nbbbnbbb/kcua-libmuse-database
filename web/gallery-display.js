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
let galleryDisplay = galleryDisplaySettings();

function galleryDisplaySettings(saved) {
  const validColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  return {
    placement: saved?.placement === "overlay" ? "overlay" : "separate",
    groupAccessions: saved?.groupAccessions !== false,
    fields: Object.fromEntries(Object.entries(galleryFields).map(([key, definition]) => {
      const field = saved?.fields?.[key];
      const size = field?.size;
      return [key, {
        enabled: typeof field?.enabled === "boolean" ? field.enabled : Boolean(definition.content),
        size: Number.isInteger(size) && size >= galleryFontRange.min && size <= galleryFontRange.max ? size : definition.size ?? 12,
        color: validColor(field?.color) ? field.color : definition.color ?? "#566259",
        background: validColor(field?.background) ? field.background : "#fffefa",
        useBackground: field?.useBackground === true,
      }];
    })),
  };
}

function restoreGalleryDisplay() {
  try { galleryDisplay = galleryDisplaySettings(JSON.parse(localStorage.getItem(galleryDisplayKey))); }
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

function bindGalleryDisplaySettings() {
  const dialog = $("#gallerySettingsDialog");
  $("#openGallerySettings").addEventListener("click", () => {
    fillGalleryDisplayForm(galleryDisplay);
    dialog.showModal();
  });
  $("#closeGallerySettings").addEventListener("click", () => dialog.close());
  $("#resetGallerySettings").addEventListener("click", () => fillGalleryDisplayForm(galleryDisplaySettings()));
  $("#galleryFieldSettings").addEventListener("input", (event) => {
    const input = event.target;
    if (input.name.endsWith("-background")) input.closest("fieldset").querySelector('[name$="-useBackground"]').checked = true;
  });
  $("#galleryDisplayForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    galleryDisplay = galleryDisplaySettings({
      placement: data.get("placement"), groupAccessions: data.has("groupAccessions"),
      fields: Object.fromEntries(Object.keys(galleryFields).map((key) => [key, {
        enabled: data.has(`${key}-enabled`), size: Number(data.get(`${key}-size`)),
        color: data.get(`${key}-color`), background: data.get(`${key}-background`),
        useBackground: data.has(`${key}-useBackground`),
      }])),
    });
    if (!galleryDisplay.groupAccessions) state.galleryFolder = null;
    try { localStorage.setItem(galleryDisplayKey, JSON.stringify(galleryDisplay)); }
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
