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
const collapsedGalleryGroups = new Set();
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
  form.elements.showActions.value = String(settings.showActions);
  form.elements.groupAccessions.checked = settings.groupAccessions;
  form.elements.accessionGrouping.value = settings.accessionGrouping;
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

function rememberGalleryGroupToggles(grid) {
  for (const group of grid.querySelectorAll("details[data-gallery-group-key]")) {
    const key = group.dataset.galleryGroupKey;
    if (group.open) collapsedGalleryGroups.delete(key);
    else collapsedGalleryGroups.add(key);
  }
}

function galleryGroupMarkup(group, cards = "") {
  const {id, level, count} = group;
  const title = level === "parent" ? `親番 ${id}` : level === "branch"
    ? `枝番 ${id.slice(accessionLengths.parent)}` : `細分類 ${id.slice(accessionLengths.branch)}`;
  const context = level !== "parent" ? id : count === 1 ? `枝番 ${accessionParts(group.items[0].id).branch}` : "";
  const collapsible = level !== "detail";
  const tag = collapsible ? "details" : "section";
  const heading = collapsible ? "summary" : "header";
  const key = `${state.route}:${level}:${id}`;
  const attrs = collapsible ? ` data-gallery-group-key="${key}"${collapsedGalleryGroups.has(key) ? "" : " open"}`
    : ` aria-labelledby="galleryGroup-${id}"`;
  const label = collapsible ? `<span class="gallery-group-title">${title}</span>`
    : `<h3 class="gallery-group-title" id="galleryGroup-${id}" tabindex="-1">${title}</h3>`;
  return `<${tag} class="gallery-group${count === 1 ? " is-single" : ""}" data-gallery-group="${id}" data-level="${level}"${attrs}>
    <${heading} class="gallery-group-heading">
      ${label}
      ${context ? `<small class="gallery-group-context">${context}</small>` : ""}
      <small class="gallery-group-count">${number.format(count)}件</small>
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
}
