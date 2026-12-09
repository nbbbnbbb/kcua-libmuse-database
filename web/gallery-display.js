"use strict";

const galleryFields = {
  groups: {label: "分類", size: 12, color: "#344c3f", content: (work) => tagsOf(work)},
  date: {label: "制作年", size: 12, content: (work) => catalogDateLink(work)},
  title: {label: "作品名", size: 17, color: "#242c25", content: (work, preview) => preview ? escape(titleOf(work)) : detailButton(work)},
  artist: {label: "作者", size: 14, content: (work) => catalogArtistLink(work)},
  catalogTags: {label: "主要な目録タグ", size: 12, color: "#344c3f",
    content: (work, preview) => mainTags.filter((tag) => work.catalogTags.has(tag))
      .map((tag) => preview ? `<span class="tag">${escape(tag)}</span>` : browseTag(tag)).join("")},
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
const galleryFieldKeys = Object.keys(galleryFields);
const galleryFontRange = {min: 8, max: 48};
const accessionLengths = {parent: 5, branch: 8, detail: 12};
const galleryFolderModes = ["open", "parent", "closed"];
const galleryFolderOverrides = new Map();
let galleryDefaults = galleryDisplaySettings();
let galleryDisplay = galleryDefaults;

function galleryDisplaySettings(saved, defaults) {
  const validColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  const boolean = (value, fallback) => typeof value === "boolean" ? value : fallback;
  const fallbackOrder = defaults?.fieldOrder ?? galleryFieldKeys;
  const fieldOrder = Array.isArray(saved?.fieldOrder)
    ? [...new Set([...saved.fieldOrder.filter((key) => galleryFieldKeys.includes(key)), ...fallbackOrder])]
    : fallbackOrder;
  const fields = Object.fromEntries(Object.entries(galleryFields).map(([key, definition]) => {
    const field = saved?.fields?.[key];
    const fallback = defaults?.fields[key];
    const size = field?.size;
    return [key, {
      enabled: boolean(field?.enabled, fallback?.enabled ?? Boolean(definition.content)),
      size: Number.isInteger(size) && size >= galleryFontRange.min && size <= galleryFontRange.max ? size : fallback?.size ?? definition.size ?? 12,
      color: validColor(field?.color) ? field.color.toLowerCase() : fallback?.color ?? definition.color ?? "#566259",
    }];
  }));
  const legacy = fieldOrder.filter((key) => fields[key].enabled).map((key) => saved?.fields?.[key])
    .find((field) => field?.useBackground === true);
  const background = saved?.infoBackground ?? (legacy && {enabled: true, color: legacy.background, opacity: legacy.backgroundOpacity});
  const opacity = background?.opacity;
  const grouping = saved?.accessionGrouping;
  const accessionGrouping = grouping === "base" ? "parent" : grouping === "full" ? "detail" : grouping;
  return {
    placement: ["overlay", "separate"].includes(saved?.placement) ? saved.placement : (defaults?.placement ?? "separate"),
    showActions: boolean(saved?.showActions, defaults?.showActions ?? true),
    groupAccessions: boolean(saved?.groupAccessions, defaults?.groupAccessions ?? true),
    // This is a browser preference, not a shared default.
    folderMode: galleryFolderModes.includes(saved?.folderMode) ? saved.folderMode : "open",
    accessionGrouping: Object.hasOwn(accessionLengths, accessionGrouping) ? accessionGrouping : defaults?.accessionGrouping ?? "parent",
    infoBackground: {
      enabled: boolean(background?.enabled, defaults?.infoBackground.enabled ?? false),
      color: validColor(background?.color) ? background.color.toLowerCase() : defaults?.infoBackground.color ?? "#fffefa",
      opacity: Number.isInteger(opacity) && opacity >= 0 && opacity <= 100 ? opacity : defaults?.infoBackground.opacity ?? 50,
    },
    fieldOrder,
    fields,
  };
}

async function restoreGalleryDisplay() {
  if (catalogAPI) {
    try {
      const response = await fetch("./gallery-defaults.json", {cache: "no-cache"});
      if (response.ok) galleryDefaults = galleryDisplaySettings({...await response.json(), folderMode: "open"});
    } catch { /* Keep the built-in defaults if the public file cannot be loaded. */ }
  }
  galleryDisplay = galleryDefaults;
  try { galleryDisplay = galleryDisplaySettings(JSON.parse(localStorage.getItem(galleryDisplayKey)), galleryDefaults); }
  catch { /* Keep defaults if browser storage is unavailable or invalid. */ }
}

function fillGalleryDisplayForm(settings) {
  const form = $("#galleryDisplayForm");
  form.elements.placement.value = settings.placement;
  form.elements.showActions.value = String(settings.showActions);
  form.elements.groupAccessions.checked = settings.groupAccessions;
  form.elements.accessionGrouping.value = settings.accessionGrouping;
  form.elements.folderMode.value = settings.folderMode;
  form.elements.infoBackgroundEnabled.checked = settings.infoBackground.enabled;
  form.elements.infoBackgroundColor.value = settings.infoBackground.color;
  form.elements.infoBackgroundOpacity.value = settings.infoBackground.opacity;
  $("#galleryFieldSettings").innerHTML = settings.fieldOrder.map((key) => {
    const {label} = galleryFields[key];
    const field = settings.fields[key];
    return `<li class="gallery-field-row" data-gallery-field="${key}">
      <button type="button" class="gallery-field-handle quiet" aria-label="${label}の順序を変更"
        title="ドラッグまたは上下の矢印キーで移動"><span aria-hidden="true">⠿</span></button>
      <details><summary>${label}</summary>
        <div class="gallery-field-detail">
          <label class="form-stack">文字サイズ (px)<input type="number" name="${key}-size" value="${field.size}"
            min="${galleryFontRange.min}" max="${galleryFontRange.max}" required></label>
          <label class="form-stack">文字色<input type="color" name="${key}-color" value="${field.color}"></label>
        </div>
      </details>
      <label class="checkbox gallery-field-visible"><input type="checkbox" name="${key}-enabled" ${field.enabled ? "checked" : ""} aria-label="${label}を表示"></label>
    </li>`;
  }).join("");
}

function readGalleryDisplayForm(form) {
  const data = new FormData(form);
  return galleryDisplaySettings({
    placement: data.get("placement"), groupAccessions: data.has("groupAccessions"), accessionGrouping: data.get("accessionGrouping"),
    folderMode: data.get("folderMode"),
    showActions: data.get("showActions") === "true",
    infoBackground: {
      enabled: data.has("infoBackgroundEnabled"), color: data.get("infoBackgroundColor"), opacity: Number(data.get("infoBackgroundOpacity")),
    },
    fieldOrder: Array.from($("#galleryFieldSettings").children, (row) => row.dataset.galleryField),
    fields: Object.fromEntries(galleryFieldKeys.map((key) => [key, {
      enabled: data.has(`${key}-enabled`), size: Number(data.get(`${key}-size`)),
      color: data.get(`${key}-color`),
    }])),
  });
}

function readSharedGalleryDisplayForm(form) {
  const {folderMode, ...sharedSettings} = readGalleryDisplayForm(form);
  return sharedSettings;
}

function bindGalleryFieldOrder(dialog, updatePreview) {
  const list = $("#galleryFieldSettings");
  const status = $("#galleryFieldOrderStatus");
  const header = dialog.querySelector(".dialog-top");
  const footer = dialog.querySelector(".gallery-settings-actions");
  const preview = dialog.querySelector(".gallery-settings-preview");
  let drag;

  function moveField(row, before, handle) {
    if (row.parentElement !== list || before === row.nextElementSibling) return;
    list.insertBefore(row, before);
    handle.focus({preventScroll: true});
    row.scrollIntoView({block: "nearest"});
    const position = [...list.children].indexOf(row) + 1;
    status.textContent = `${galleryFields[row.dataset.galleryField].label}を${position}番目に移動しました。`;
    updatePreview();
  }

  function markDrop() {
    drag.before?.classList.remove("is-drop-before");
    drag.before = [...list.children].find((row) => {
      if (row === drag.row) return false;
      const {top, height} = row.getBoundingClientRect();
      return drag.y < top + height / 2;
    }) || null;
    drag.before?.classList.add("is-drop-before");
    list.classList.toggle("is-drop-last", !drag.before);
  }

  function trackDrop() {
    const headerBottom = header.getBoundingClientRect().bottom;
    const previewBox = preview.getBoundingClientRect();
    const top = drag.x >= previewBox.left && drag.x <= previewBox.right ? Math.max(headerBottom, previewBox.bottom) : headerBottom;
    if (drag.y < top + 18) dialog.scrollTop -= 10;
    else if (drag.y > footer.getBoundingClientRect().top - 18) dialog.scrollTop += 10;
    markDrop();
    drag.frame = requestAnimationFrame(trackDrop);
  }

  function stopDrag(commit) {
    if (!drag) return;
    const {row, before, handle, frame, moving} = drag;
    drag = null;
    if (!moving) return;
    cancelAnimationFrame(frame);
    row.classList.remove("is-dragging");
    before?.classList.remove("is-drop-before");
    list.classList.remove("is-drop-last");
    if (commit) moveField(row, before, handle);
  }

  list.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest(".gallery-field-handle");
    if (!handle || event.button !== 0 || drag) return;
    const row = handle.closest(".gallery-field-row");
    drag = {row, handle, id: event.pointerId, start: event.clientY, x: event.clientX, y: event.clientY, before: null};
    list.setPointerCapture(event.pointerId);
  });
  list.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.moving && Math.abs(drag.y - drag.start) >= 4) {
      drag.moving = true;
      drag.row.classList.add("is-dragging");
      trackDrop();
    }
  });
  list.addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    if (drag.moving) {
      drag.y = event.clientY;
      markDrop();
    }
    stopDrag(true);
  });
  for (const name of ["pointercancel", "lostpointercapture"]) {
    list.addEventListener(name, (event) => { if (event.pointerId === drag?.id) stopDrag(false); });
  }
  dialog.addEventListener("close", () => stopDrag(false));

  list.addEventListener("keydown", (event) => {
    const handle = event.target.closest(".gallery-field-handle");
    if (!handle || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const row = handle.closest(".gallery-field-row");
    const sibling = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
    if (sibling) moveField(row, event.key === "ArrowUp" ? sibling : sibling.nextElementSibling, handle);
  });
}

function renderGallerySettingsPreview(work, settings) {
  const preview = $("#gallerySettingsPreview");
  if (!work) {
    preview.textContent = "プレビューに表示できる資料がありません。";
    return;
  }
  const dimension = state.route !== "quarantine" && dimensions.enabled;
  const showMargins = dimension && state.showMargins;
  const overlay = settings.placement === "overlay";
  const info = galleryInfo(work, overlay, dimension, settings, true);
  const actions = galleryWorkActions(work, settings, true);
  if (dimension && overlay) {
    const size = comparisonReason(work) ? "" : ` style="${measuredBoxStyle(work)}"`;
    const picture = `<div class="measure-box${hasImage(work) ? "" : " is-image-missing"}"${size}>${hasImage(work) ? imageMarkup(work, true, showMargins) : ""}</div>`;
    preview.innerHTML = `<article class="card gallery-dimension-preview" style="--dimension-unit:${dimensions.scale}px">
      ${galleryMeasureOverlay(picture, info, actions, hasImage(work) ? "" : imageStatus(work))}
    </article>`;
    return;
  }
  const picture = `<div class="card-picture">${imageMarkup(work, true, showMargins)}</div>`;
  const caption = overlay ? "" : info + actions;
  preview.innerHTML = `<article class="card">
    ${overlay ? galleryThumbnailOverlay(work, picture, info, actions, showMargins) : picture}
    ${caption ? `<div class="card-body">${caption}</div>` : ""}
  </article>`;
}

function syncGalleryPlacementPicker() {
  for (const button of document.querySelectorAll("#galleryPlacementPicker [data-gallery-placement]")) {
    button.setAttribute("aria-pressed", String(button.dataset.galleryPlacement === galleryDisplay.placement));
  }
}

function bindGalleryPlacementPicker() {
  const picker = document.createElement("div");
  picker.id = "galleryPlacementPicker";
  picker.className = "gallery-placement-picker";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "作品情報の表示位置");
  picker.innerHTML = '<button type="button" data-gallery-placement="separate" aria-pressed="false">画像の下</button>' +
    '<button type="button" data-gallery-placement="overlay" aria-pressed="false">画像に重ねる</button>';
  $("#galleryDimensions").before(picker);
  picker.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-gallery-placement]");
    if (button && button.dataset.galleryPlacement !== galleryDisplay.placement) {
      applyGalleryDisplay({...galleryDisplay, placement: button.dataset.galleryPlacement});
    }
  });
  syncGalleryPlacementPicker();
}

function applyGalleryDisplay(settings) {
  if (settings.folderMode !== galleryDisplay.folderMode) galleryFolderOverrides.clear();
  galleryDisplay = settings;
  syncGalleryPlacementPicker();
  try {
    const json = JSON.stringify(settings);
    if (json === JSON.stringify(galleryDefaults)) localStorage.removeItem(galleryDisplayKey);
    else localStorage.setItem(galleryDisplayKey, json);
  }
  catch { toast("このブラウザーに一覧の設定を保存できません。現在開いている画面に適用しました。"); }
  renderGallery();
}

function bindGalleryDisplaySettings() {
  bindGalleryPlacementPicker();
  const grid = $("#galleryGrid");
  grid.addEventListener("toggle", (event) => {
    const folder = event.target;
    if (!folder.matches?.("details[data-gallery-group-key]")) return;
    rememberGalleryFolder(folder);
    if (folder.open) syncGalleryFolderPreviews(folder);
    else syncGalleryFolderPreview(folder);
  }, true);
  grid.addEventListener("error", (event) => {
    if (event.target.matches?.("img[data-folder-thumb]")) event.target.hidden = true;
  }, true);
  const dialog = $("#gallerySettingsDialog");
  const form = $("#galleryDisplayForm");
  const publish = $("#galleryPublishSettings");
  const publishStatus = $("#galleryPublishStatus");
  const publishText = $("#galleryPublishText");
  const reset = $("#resetGallerySettings");
  $("#galleryActionVisibility").addEventListener("change", (event) => {
    applyGalleryDisplay({...galleryDisplay, showActions: event.target.checked});
  });
  let previewWork;
  const updatePreview = () => renderGallerySettingsPreview(previewWork, readGalleryDisplayForm(form));
  bindGalleryFieldOrder(dialog, updatePreview);
  if (catalogAPI) {
    publish.hidden = false;
    reset.textContent = "公開版の既定値に戻す";
  }
  $("#openGallerySettings").addEventListener("click", () => {
    fillGalleryDisplayForm(galleryDisplay);
    const matching = filteredGallery();
    previewWork = matching.find(hasImage) || state.works.find(hasImage) || matching[0] || state.works[0];
    renderGallerySettingsPreview(previewWork, galleryDisplay);
    $("#galleryFieldOrderStatus").textContent = "";
    publish.open = false;
    publishStatus.textContent = "";
    publishText.hidden = true;
    dialog.showModal();
  });
  $("#closeGallerySettings").addEventListener("click", () => dialog.close());
  reset.addEventListener("click", () => {
    fillGalleryDisplayForm(galleryDefaults);
    renderGallerySettingsPreview(previewWork, galleryDefaults);
  });
  $("#copyGalleryDefaults").addEventListener("click", async () => {
    if (!form.reportValidity()) return;
    const json = JSON.stringify(readSharedGalleryDisplayForm(form), null, 2) + "\n";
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
  form.addEventListener("input", (event) => {
    if (["infoBackgroundColor", "infoBackgroundOpacity"].includes(event.target.name)) form.elements.infoBackgroundEnabled.checked = true;
    updatePreview();
  });
  form.addEventListener("invalid", (event) => {
    const details = event.target.closest(".gallery-field-row details");
    if (details) details.open = true;
  }, true);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    applyGalleryDisplay(readGalleryDisplayForm(form));
    dialog.close();
  });
}

function galleryInfo(work, overlay, dimension = false, settings = galleryDisplay, preview = false) {
  const fields = settings.fieldOrder.map((key) => {
    const definition = galleryFields[key];
    const field = settings.fields[key];
    if (!field.enabled || (definition.dimensionOnly && !dimension)) return "";
    const value = definition.value && display(definition.value(work), "");
    const original = definition.content ? definition.content(work, preview) : value && `<span>${definition.label}：</span>${escape(value)}`;
    const content = original || (preview ? `${definition.label}の表示例` : "");
    if (!content) return "";
    const style = `--field-size:${field.size}px;--field-color:${field.color}`;
    const tag = key === "title" ? "h3" : "div";
    return `<${tag} class="gallery-field gallery-field-${key}" style="${style}">${content}</${tag}>`;
  }).join("");
  if (!fields) return "";
  const {enabled, color, opacity} = settings.infoBackground;
  const tint = enabled && opacity > 0;
  const style = tint ? ` style="--gallery-info-tint:color-mix(in srgb, ${color} ${opacity}%, transparent)"` : "";
  return `<div class="gallery-info${overlay ? " is-overlay" : ""}${tint ? " has-background" : ""}"${style}>${fields}</div>`;
}

function galleryWorkActions(work, settings = galleryDisplay, preview = false) {
  if (!settings.showActions) return "";
  const compared = selected(work.id);
  const shortlisted = noteOf(work.id).shortlisted;
  const id = escape(work.id);
  const buttons = state.route === "quarantine" ? [] : [
    [compared ? "比較に追加済み" : "比較に追加", `data-compare="${id}" aria-pressed="${compared}"`],
    [shortlisted ? "候補に保存済み" : "候補に追加", `data-shortlist="${id}" aria-pressed="${shortlisted}"`],
    ["関係図で見る", `data-graph-focus="${id}" data-graph-editor`],
  ];
  return `<div class="card-controls gallery-work-actions">${buttons.map(([label, attrs]) => preview
    ? `<span class="gallery-preview-action">${label}</span>` : `<button type="button" ${attrs}>${label}</button>`).join("")}${addToListButton(work.id, preview)}</div>`;
}

function galleryOverlayContent(info, actions, status = "") {
  if (!info && !actions && !status) return "";
  const caption = info || status ? `<div class="gallery-overlay-caption">
    ${status ? `<p class="gallery-overlay-status">${escape(status)}</p>` : ""}${info}</div>` : "";
  return `<div class="gallery-overlay-content">${actions}${caption}</div>`;
}

function galleryMeasureOverlay(picture, info, actions, status) {
  return `<div class="gallery-measure-overlay">${picture}${galleryOverlayContent(info, actions, status)}</div>`;
}

function galleryThumbnailOverlay(work, picture, info, actions, showMargins = false) {
  if (!info && !actions) return picture;
  const bounds = !showMargins && cropBounds(work);
  const ratio = bounds ? (bounds[2] - bounds[0]) / (bounds[3] - bounds[1]) : work.pixels?.[0] / work.pixels?.[1];
  const fit = Number.isFinite(ratio) && ratio > 0;
  return `<div class="gallery-media${actions ? " has-overlay-actions" : ""}">${picture}
    <div class="gallery-overlay-frame">
      <div class="gallery-overlay-art${fit ? " is-fit" : ""}" ${fit ? `style="--art-ratio:${ratio}"` : ""}>${galleryOverlayContent(info, actions)}</div>
    </div>
  </div>`;
}

function accessionParts(id) {
  if (typeof id !== "string" || !/^\d{12}$/.test(id)) return null;
  return {parent: id.slice(0, accessionLengths.parent), branch: id.slice(accessionLengths.parent, accessionLengths.branch), detail: id.slice(accessionLengths.branch)};
}

function galleryAccessionLabel(work, showPath = false) {
  const parts = accessionParts(work.id);
  if (!parts) return "";
  const path = showPath ? `親番 ${parts.parent} / 枝番 ${parts.branch} / ` : "";
  return `<small class="gallery-accession-label">${path}細分類 ${parts.detail}</small>`;
}

function groupAccessions(works, level) {
  const groups = new Map();
  const entries = [];
  for (const work of works) {
    if (!accessionParts(work.id)) {
      entries.push(work);
      continue;
    }
    const id = work.id.slice(0, accessionLengths[level]);
    if (!groups.has(id)) {
      const group = {id, level, items: [], count: 0};
      groups.set(id, group);
      entries.push(group);
    }
    const group = groups.get(id);
    group.items.push(work);
    group.count++;
  }
  if (level === "parent") {
    for (const group of groups.values()) {
      if (group.count > 1) group.items = groupAccessions(group.items, "branch");
    }
  }
  return entries;
}

function galleryEntries(works) {
  return galleryDisplay.groupAccessions ? groupAccessions(works, galleryDisplay.accessionGrouping) : works;
}

function galleryFolderStartsOpen(level) {
  return galleryDisplay.folderMode === "open"
    || (galleryDisplay.folderMode === "parent" && level === "parent");
}

function rememberGalleryFolder(folder) {
  if (folder.dataset.galleryGroupMode !== galleryDisplay.folderMode) return;
  const key = folder.dataset.galleryGroupKey;
  if (folder.open === galleryFolderStartsOpen(folder.dataset.level)) galleryFolderOverrides.delete(key);
  else galleryFolderOverrides.set(key,folder.open);
}

function rememberGalleryGroupToggles(grid) {
  for (const folder of grid.querySelectorAll("details[data-gallery-group-key]")) rememberGalleryFolder(folder);
}

function syncGalleryFolderPreview(folder) {
  if (folder.open) return;
  // Do not load previews in descendants of a closed folder.
  for (let parent = folder.parentElement?.closest("details[data-gallery-group-key]"); parent; parent = parent.parentElement?.closest("details[data-gallery-group-key]")) {
    if (!parent.open) return;
  }
  for (const image of folder.querySelectorAll(":scope > summary img[data-folder-src]")) {
    image.src = image.dataset.folderSrc;
    delete image.dataset.folderSrc;
  }
}

function syncGalleryFolderPreviews(grid) {
  for (const folder of grid.querySelectorAll("details[data-gallery-group-key]:not([open])")) syncGalleryFolderPreview(folder);
}

function galleryFolderPreview(group) {
  const images = [];
  function add(work) {
    if (work.image && !images.some(entry => entry.image === work.image)) images.push(work);
  }
  // Prefer different branches when a parent groups several, then fill remaining slots.
  for (const work of group.items) {
    if (images.length >= 3) break;
    if (work.items) {
      const representative = work.items.find(w => w.image && !images.some(entry => entry.image === w.image));
      if (representative) add(representative);
    } else add(work);
  }
  for (const work of group.items) {
    if (images.length >= 3) break;
    for (const child of work.items || [work]) {
      if (images.length >= 3) break;
      add(child);
    }
  }
  if (!images.length) return "";
  return `<span class="gallery-folder-preview" aria-hidden="true">${images.map((work) =>
    `<img data-folder-thumb data-folder-src="${escape(work.image)}" alt="" loading="lazy" decoding="async" width="64" height="54">`).join("")}</span>`;
}

// These headings summarize catalog entries, not the current search results or official group names.
const groupLabelCache = new WeakMap();
const groupSubjectTags = [
  "曼荼羅", "如来", "菩薩", "明王", "天部", "仏教", "文学・物語", "物語", "古画", "山水",
  "花鳥", "草花", "樹木", "竹", "鳥", "魚", "昆虫", "馬", "動物", "人物", "風景", "植物",
  "建築", "器物", "文様", "障壁画", "絵手本", "粉本", "模本", "模写", "写生", "素描", "運筆"
];
const groupTechniqueTags = ["写真", "木版", "拓本", "墨画", "膠彩", "鉛筆画", "木炭", "水彩", "素描"];
const plainGroupText = (value) => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
const genericGroupTitle = (title) => /^(?:|無題|不詳|題名不詳|作品名不詳|名称不詳|資料|図|素描|写生|画稿|習作|草稿|下絵|模本|写生帳|写生帖|冊子|画帖|その他)(?:[ 0-9]+)?$/.test(title);
const groupTitleKey = (s) => plainGroupText(s).replace(/\s/g, "");
const usefulGroupRemark = (s) => /^[^。\n]{3,34}(?:絵手本|絵画資料|粉本|模本|画稿|旧蔵資料|乾板)(?:\([^)]{1,15}\))?$/.test(s)
  || /^[^。\n]{2,18}(?:旧蔵仏画粉本|卒業作品|卒業制作)$/.test(s);

// A few broad or historically named subdivisions benefit from checked editorial wording.
const groupReviewedLabels = {
  "13001": ["土佐派絵画資料：花鳥・人物・物語の下絵と模本、書跡など", ["四季花鳥図下絵","柿本人麿像模本","列女傳","口宣案"]],
  "13002": ["田村宗立旧蔵仏画粉本：曼荼羅、仏・菩薩・明王・高僧の図像など", ["曼荼羅","菩薩","不動明王","弘法大師"]],
  "13002001": ["両界・理趣経の曼荼羅：尊位・種字・三昧耶形など", ["両界","理趣経","尊位","三昧耶形"]],
  "13002002": ["請雨・金光明最勝王経・六字経・星の曼荼羅など", ["請雨","金光明最勝王経","六字経","星曼荼羅"]],
  "13002003": ["阿字観本尊・光明真言字輪・宝珠の曼荼羅など", ["阿字観本尊","光明真言字輪","宝珠曼荼羅"]],
  "13002004": ["観音・不動明王・毘沙門天・焔摩天の曼荼羅など", ["観音","不動安鎮","毘沙門天","焔摩天"]],
  "13002005": ["釈迦の図像：十六善神・涅槃・三尊など", ["釈迦十六善神","釈迦涅槃","釈迦三尊"]],
  "13762": ["画学校の絵手本：草花と果実（椿・菊・葡萄など）", ["椿","菊","葡萄"]],
  "13762000": ["望月玉泉の草花の墨画：椿・蕨・桔梗など", ["椿図","蕨図","桔梗図"]],
  "13762001": ["望月玉泉の草花・果実の着彩：藤袴・李・鷺草と蜻蛉など", ["藤袴図","李図","鷺草に蜻蛉図"]]
};

function collectionGroupSummary(id, level, records) {
  const reviewed = groupReviewedLabels[id];
  if (reviewed && reviewed[1].every(term => records.some(w => plainGroupText(w.title).includes(term)))) return reviewed[0];
  const isRoot = (w) => w.id === id.padEnd(12, "0");
  const root = records.find(isRoot);
  const members = records.filter(w => !isRoot(w));
  const children = members.length ? members : records;
  const titleCounts = new Map(), remarkCounts = new Map(), artists = new Map(), tags = new Map(), forms = new Map();
  const increment = (map,value) => {if (value) map.set(value,(map.get(value)||0)+1);};
  for (const work of children) {
    const title = plainGroupText(work.title);
    if (!genericGroupTitle(title)) {
      const k = groupTitleKey(title);
      if (!titleCounts.has(k)) titleCounts.set(k,{title,count:0});
      titleCounts.get(k).count++;
    }
    const remark = plainGroupText(work.remark).replace(/^\((.*)\)$/,"$1");
    if (usefulGroupRemark(remark)) increment(remarkCounts,remark);
    const artist = plainGroupText(work.artist);
    if (!/(?:不詳|不明|未詳|無款|ほか|他$|[･・])/u.test(artist) && artist.length <= 20) increment(artists,artist);
    for (const tag of new Set(work.catalog_tags || [])) increment(tags,plainGroupText(tag));
    const form = plainGroupText(work.form).split("(")[0];
    if (form && form !== "-") increment(forms,form);
  }
  const threshold = Math.max(2, Math.ceil(children.length * .52));
  const rank = (m) => [...m.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0],"ja"));
  const originals = [...titleCounts.values()].sort((a,b)=>b.count-a.count).map(x=>x.title);
  const rankTags = (allow) => allow.map(t=>[t,tags.get(t)||0]).filter(x=>x[1] >= threshold)
    .sort((a,b)=>b[1]-a[1] || allow.indexOf(a[0])-allow.indexOf(b[0])).map(x=>x[0]);
  const mainTitle = plainGroupText(root?.title);
  const officialHeading = !genericGroupTitle(mainTitle)
    && (level === "parent" || /資料|絵手本|粉本|手本|図譜|帖|一式|記録/.test(mainTitle)) ? mainTitle : "";
  const collectionRemark = rank(remarkCounts).find(([,n])=>n>=threshold)?.[0] || "";
  const subject = rankTags(groupSubjectTags)[0] || "";
  const technique = rankTags(groupTechniqueTags).find(t=>t!==subject) || "";
  const commonArtist = rank(artists).find(([,n])=>n>=threshold)?.[0] || "";
  const form = rank(forms).find(([,n])=>n>=threshold)?.[0] || "";
  // If frequent titles share a real, repeated motif prefix, keep a complete source title
  // as the example, rather than cutting Japanese words based on common characters.
  const without = (headline) => originals.filter(t=>groupTitleKey(t)!==groupTitleKey(headline));
  function sample(headline, count) {
    const picked = [];
    for (const value of without(headline)) {
      if (value.length > 43) continue;
      if (picked.some(title=>groupTitleKey(title).includes(groupTitleKey(value)) || groupTitleKey(value).includes(groupTitleKey(title)))) continue;
      picked.push(value);
      if (picked.length>=count) break;
    }
    return picked;
  }
  if (level === "parent") {
    const main = officialHeading || collectionRemark || (originals.length===1 ? originals[0] : "");
    if (main) {
      const examples = sample(main,2);
      const subjectOrTechnique = [subject,technique].filter(t=>t && !main.includes(t) && !examples.some(e=>e.includes(t)));
      const detail = examples.length ? examples.join("・") + (without(main).length > examples.length ? "など" : "") : subjectOrTechnique.join("・");
      return [main,detail].filter(Boolean).join("：");
    }
  }
  if (children.length === 1 && !genericGroupTitle(plainGroupText(children[0].title))) {
    return plainGroupText(children[0].title);
  }
  const sampleTitles = sample(officialHeading,2);
  if (sampleTitles.length) {
    const label = sampleTitles.join("・") + (without(officialHeading).length > sampleTitles.length ? "など" : "");
    if (officialHeading) return officialHeading + "：" + label;
    const qualifiers = [commonArtist,subject].filter(x=>x && !label.includes(x));
    return [qualifiers.join("・"),label].filter(Boolean).join("：");
  }
  const description = [commonArtist, subject, technique, form].filter((x,i,a)=>x && !a.slice(0,i).some(y=>y.includes(x) || x.includes(y)));
  const fallback = [officialHeading,description.filter(x=>!officialHeading.includes(x)).join("・")].filter(Boolean).join("：");
  return fallback || collectionRemark || (mainTitle ? mainTitle+"（詳細は個別目録）" : "内容は個別目録を参照");
}

function galleryCollectionGroupLabel(id,level) {
  if (level !== "parent" && level !== "branch") return "";
  const works = state.route === "quarantine" ? state.quarantine : state.works;
  if (!works) return "";
  if (!groupLabelCache.has(works)) {
    const labels = new Map();
    const records = new Map();
    for (const w of works) {
      if (!accessionParts(w.id)) continue;
      for (const l of ["parent","branch"]) {
        const key = w.id.slice(0,accessionLengths[l]);
        if (!records.has(key)) records.set(key,[]);
        records.get(key).push(w);
      }
    }
    for (const [key, entries] of records) {
      const l = key.length === accessionLengths.parent ? "parent" : "branch";
      // A one-record branch can sit inside a genuine parent folder, and still needs a heading.
      if (entries.length > 1 || (l === "branch" && records.get(key.slice(0,accessionLengths.parent))?.length > 1)) {
        labels.set(key,collectionGroupSummary(key,l,entries));
      }
    }
    groupLabelCache.set(works,labels);
  }
  return groupLabelCache.get(works).get(id) || "";
}

function galleryGroupMarkup(group, cards = "") {
  const {id, level, count} = group;
  const title = level === "parent" ? `親番 ${id}` : level === "branch"
    ? `枝番 ${id.slice(accessionLengths.parent)}` : `細分類 ${id.slice(accessionLengths.branch)}`;
  const context = level !== "parent" ? id : count === 1 ? `枝番 ${accessionParts(group.items[0].id).branch}` : "";
  const provisional = galleryCollectionGroupLabel(id,level);
  const collapsible = level !== "detail";
  const tag = collapsible ? "details" : "section";
  const heading = collapsible ? "summary" : "header";
  const key = `${state.route}:${level}:${id}`;
  const opened = galleryFolderOverrides.get(key) ?? galleryFolderStartsOpen(level);
  const attrs = collapsible ? ` data-gallery-group-key="${key}" data-gallery-group-mode="${galleryDisplay.folderMode}"${opened ? " open" : ""}`
    : ` aria-labelledby="galleryGroup-${id}"`;
  const label = collapsible ? `<span class="gallery-group-title">${title}</span>`
    : `<h3 class="gallery-group-title" id="galleryGroup-${id}" tabindex="-1">${title}</h3>`;
  return `<${tag} class="gallery-group${count === 1 ? " is-single" : ""}" data-gallery-group="${id}" data-level="${level}"${attrs}>
    <${heading} class="gallery-group-heading">
      ${label}
      ${provisional ? `<span class="gallery-group-provisional gallery-group-title"><small class="gallery-group-context">仮題：</small>${escape(provisional)}</span>` : ""}
      ${context ? `<small class="gallery-group-context">${context}</small>` : ""}
      <small class="gallery-group-count">${number.format(count)}件</small>
      ${collapsible ? galleryFolderPreview(group) : ""}
    </${heading}>
    <div class="gallery-group-items">${cards}</div>
  </${tag}>`;
}

function galleryCardMarkup(entry, index, level) {
  if (!entry.items) return card(entry, index, level === "parent" || level === "branch");
  const cards = entry.items.map((item) => galleryCardMarkup(item, pageSize, entry.level)).join("");
  return galleryGroupMarkup(entry, cards);
}

function renderGalleryCards(grid, entries, appendFrom) {
  const markup = entries.slice(appendFrom).map((entry, index) => galleryCardMarkup(entry, appendFrom + index)).join("");
  if (appendFrom) grid.insertAdjacentHTML("beforeend", markup);
  else grid.innerHTML = markup;
  syncGalleryFolderPreviews(grid);
}

function renderGalleryDimensions(grid, entries, key = `gallery:${state.route}`) {
  const sections = [];
  let singles;
  for (const entry of entries) {
    if (entry.items && entry.count > 1) {
      sections.push(entry);
      singles = null;
    } else {
      if (!singles) {
        singles = [];
        sections.push(singles);
      }
      singles.push(entry.items?.[0] ?? entry);
    }
  }
  grid.innerHTML = sections.map((section) => Array.isArray(section) ? "<div></div>" : galleryGroupMarkup(section)).join("");
  sections.forEach((section, index) => {
    const host = grid.children[index];
    if (Array.isArray(section)) {
      const boardKey = sections.length === 1 ? key : `${key}:works:${section[0].id}`;
      renderDimensionBoard(host, section, boardKey);
    } else {
      renderGalleryDimensions(host.querySelector(".gallery-group-items"), section.items, `${key}:group:${section.id}`);
    }
  });
  syncGalleryFolderPreviews(grid);
}
