"use strict";

const galleryFields = {
  groups: {label: "分類", size: 12, color: "#344c3f", content: (work) => tagsOf(work)},
  date: {label: "制作年", size: 12, content: (work) => escape(dateOf(work))},
  title: {label: "作品名", size: 17, color: "#242c25", content: (work, preview) => preview ? escape(titleOf(work)) : detailButton(work)},
  artist: {label: "作者", size: 14, content: (work) => escape(artistOf(work))},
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
const galleryGroupPageSize = 8;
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
  return {
    placement: ["overlay", "separate"].includes(saved?.placement) ? saved.placement : (defaults?.placement ?? "separate"),
    groupAccessions: boolean(saved?.groupAccessions, defaults?.groupAccessions ?? true),
    accessionGrouping: ["base", "full"].includes(saved?.accessionGrouping) ? saved.accessionGrouping : (defaults?.accessionGrouping ?? "base"),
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
  const overlay = settings.placement === "overlay" && hasImage(work);
  const info = galleryInfo(work, overlay, dimension, settings, true);
  const picture = `<div class="card-picture">${imageMarkup(work, true, showMargins)}</div>`;
  preview.innerHTML = `<article class="card">
    ${galleryMedia(picture, info, overlay, work, showMargins)}
    ${!overlay && info ? `<div class="card-body">${info}</div>` : ""}
  </article>`;
}

function bindGalleryDisplaySettings() {
  const dialog = $("#gallerySettingsDialog");
  const form = $("#galleryDisplayForm");
  const publish = $("#galleryPublishSettings");
  const publishStatus = $("#galleryPublishStatus");
  const publishText = $("#galleryPublishText");
  const reset = $("#resetGallerySettings");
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
