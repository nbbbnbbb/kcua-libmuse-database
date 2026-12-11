"use strict";

// Export from the saved geometry in millimetres, independently of viewport/zoom.
const wallElevationMinchoFont = '"Yu Mincho", YuMincho, "Hiragino Mincho ProN", "Hiragino Mincho Pro", "Noto Serif CJK JP", "Noto Serif JP", "MS PMincho", "MS Mincho", serif';
const wallElevationNumber = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 1});
const wallElevationNumberPositions = {
  "top-left": [0, 0], "top-center": [.5, 0], "top-right": [1, 0],
  "middle-left": [0, .5], "middle-center": [.5, .5], "middle-right": [1, .5],
  "bottom-left": [0, 1], "bottom-center": [.5, 1], "bottom-right": [1, 1],
};
const wallElevationDefaults = Object.freeze({
  dimensions: true, images: true, outlineOnly: false, wallColor: "#faf9f4",
  customFill: false, fillColor: "#efede6", customOutline: false, outlineColor: "#333333",
  numbering: false, numberScope: "wall", numberPosition: "middle-center", numberOffsetX: 0, numberOffsetY: 0,
  includeList: false, commonScale: true, pdfFont: "gothic", pdfListFields: listExportDefaultFields,
});
let wallElevationSettings = wallElevationDefaults;

function wallElevationNormalizeSettings(saved) {
  const settings = {...wallElevationDefaults};
  for (const [key, value] of Object.entries(wallElevationDefaults)) {
    if (typeof value === "boolean" && typeof saved?.[key] === "boolean") settings[key] = saved[key];
  }
  if (saved?.numberScope === "all") settings.numberScope = "all";
  if (saved?.pdfFont === "mincho") settings.pdfFont = "mincho";
  if (Array.isArray(saved?.pdfListFields)) {
    settings.pdfListFields = [...listExportDefaultFields, ...Object.keys(listExportAdditionalFields)]
      .filter(name => saved.pdfListFields.includes(name));
  }
  if (typeof saved?.numberPosition === "string" && Object.hasOwn(wallElevationNumberPositions, saved.numberPosition)) {
    settings.numberPosition = saved.numberPosition;
  }
  for (const key of ["wallColor", "fillColor", "outlineColor"]) {
    if (typeof saved?.[key] === "string" && /^#[0-9a-f]{6}$/i.test(saved[key])) settings[key] = saved[key];
  }
  for (const [key, limit] of [["numberOffsetX", 30000], ["numberOffsetY", 15000]]) {
    if (Number.isInteger(saved?.[key]) && Math.abs(saved[key]) <= limit) settings[key] = saved[key];
  }
  return settings;
}

function bindWallElevationSettings() {
  const key = `${reviewKey}:wall-elevation-settings-v1`;
  try {
    wallElevationSettings = wallElevationNormalizeSettings(JSON.parse(localStorage.getItem(key)));
  } catch {
    // Export settings can still be used when browser storage is unavailable.
  }
  const dialog = $("#exhibitionElevationSettings");
  const form = dialog.querySelector("form");
  const field = name => form.elements.namedItem(name);
  const pdfFields = [...form.querySelectorAll('[name="pdfListFields"]')];
  const titleOption = pdfFields.find(input => input.value === "title");
  const updateControls = () => {
    const outlineOnly = field("outlineOnly").checked;
    field("images").disabled = outlineOnly;
    field("customFill").disabled = outlineOnly;
    field("fillColor").disabled = outlineOnly || !field("customFill").checked;
    field("outlineColor").disabled = !field("customOutline").checked;
    for (const name of ["numberScope", "numberPosition", "numberOffsetX", "numberOffsetY"]) {
      field(name).disabled = !field("numbering").checked;
    }
    for (const input of pdfFields) {
      if (input.value === "image") input.disabled = outlineOnly || !field("images").checked;
      if (input.value === "placementNumber") input.disabled = !field("numbering").checked;
    }
    titleOption.setCustomValidity("");
  };
  const populate = settings => {
    for (const [name, value] of Object.entries(settings)) {
      if (name === "pdfListFields") {
        pdfFields.forEach(input => input.checked = value.includes(input.value));
      } else if (typeof value === "boolean") field(name).checked = value;
      else field(name).value = value;
    }
    updateControls();
  };
  $("#exhibitionElevationSettingsOpen").addEventListener("click", () => {
    populate(wallElevationSettings);
    dialog.showModal();
  });
  $("#exhibitionElevationSettingsClose").addEventListener("click", () => dialog.close());
  $("#exhibitionElevationReset").addEventListener("click", () => populate(wallElevationDefaults));
  form.addEventListener("change", updateControls);
  form.addEventListener("submit", event => {
    if (event.submitter?.value !== "save") return;
    if (field("includeList").checked && !pdfFields.some(input => input.checked && !input.disabled)) {
      event.preventDefault();
      titleOption.setCustomValidity("PDFの作品リストに載せる項目を1つ以上選んでください。");
      titleOption.reportValidity();
      return;
    }
    const values = Object.keys(wallElevationDefaults).map(name => {
      if (name === "pdfListFields") return [name, pdfFields.filter(input => input.checked).map(input => input.value)];
      const input = field(name);
      if (input.type === "checkbox") return [name, input.checked];
      if (input.type === "number") return [name, input.valueAsNumber];
      return [name, input.value];
    });
    wallElevationSettings = wallElevationNormalizeSettings(Object.fromEntries(values));
    try {
      localStorage.setItem(key, JSON.stringify(wallElevationSettings));
    } catch {
      toast("書き出し設定はこのタブを開いている間だけ有効です。");
    }
  });
}

function wallElevationRowOrder(items, heightOf) {
  const rows = [];
  let row;
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const top = item.y, height = heightOf(item), bottom = top + height;
    const overlap = row ? Math.min(row.bottom, bottom) - top : 0;
    if (!row || overlap < Math.min(row.bottom - row.top, height) / 2) {
      row = {top, bottom, items: [item]};
      rows.push(row);
    } else {
      // Keep the shared vertical band so a tall rectangle cannot chain two rows together.
      row.top = top;
      row.bottom = Math.min(row.bottom, bottom);
      row.items.push(item);
    }
  }
  return rows.flatMap(({items}) => items.sort((a, b) => a.x - b.x || a.y - b.y));
}

function wallElevationPlacements(walls, settings) {
  const orderedWalls = settings.numbering ? wallElevationRowOrder(walls, wall => wall.height) : walls;
  const names = orderedWalls.map(wall => wall.name);
  let serial = 0;
  return orderedWalls.map((wall, wallIndex) => {
    const name = names.indexOf(wall.name) === names.lastIndexOf(wall.name) ? wall.name :
      `${wall.name}（${wallIndex + 1}面目）`;
    const items = settings.numbering ? wallElevationRowOrder(wall.items, item => wallMountedSize(item).h) :
      [...wall.items].sort((a, b) => a.x - b.x || a.y - b.y);
    const placements = items.map((item, index) => ({
      item,
      placementNumber: settings.numbering ? (settings.numberScope === "all" ? ++serial : index + 1) : undefined,
    }));
    return {wall, name, placements};
  });
}

function wallManualWork(item) {
  const {title, artist = "", reference = ""} = item.manual;
  return {title, artist, id:reference, size_label:wallFormatSize(item), remark:"展示案に登録した目録外資料"};
}

function wallElevationWorkIds(elevations) {
  return new Set(elevations.flatMap(({placements}) => placements.flatMap(({item}) => item.work ? [item.work] : [])));
}

function wallElevationListRows(elevations, works) {
  return elevations.flatMap(({name, placements}) => placements.map(({item, placementNumber}) => ({
    ...(item.manual ? wallManualWork(item) : works.get(item.work) || {id: item.work, title: "目録で資料が見つかりません"}),
    wallName: name, placementNumber,
  })));
}

async function wallElevationImage(work, width, height) {
  if (!work?.image) return null;
  try {
    const url = new URL(work.image, location.href);
    const source = url.hostname === "libmuse.kcua.ac.jp" && work.imageDownload ? work.imageDownload : url;
    const response = await fetch(source, {signal: AbortSignal.timeout(8000)});
    if (!response.ok) return null;
    const blob = await response.blob();
    const crop = cropBounds(work);
    const [x, y, right, bottom] = crop || [0, 0, ...(work.pixels || [])];
    if (!right || !bottom) return await createImageBitmap(blob);
    const w = right - x, h = bottom - y;
    const ratio = Math.min(width / w, height / h, 1);
    return await createImageBitmap(blob, x, y, w, h, {
      resizeWidth: Math.max(1, Math.round(w * ratio)),
      resizeHeight: Math.max(1, Math.round(h * ratio)),
      resizeQuality: "high",
    });
  } catch {
    return null;
  }
}

function wallElevationPageSize(wall) {
  return wall.width < wall.height * .82 ? [1440, 2036] : [2036, 1440];
}

function wallElevationFit(wall, width, height, commonScale = Infinity) {
  const scale = Math.min((width - 260) / wall.width, (height - 360) / wall.height, commonScale);
  const w = wall.width * scale, h = wall.height * scale;
  return {scale, w, h, x: (width - w) / 2, y: 185 + (height - 360 - h) / 2};
}

function wallElevationLine(ctx, a, b) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function wallElevationBoxIsClear(box, labels) {
  return labels.every(other => box.x + box.w + 4 < other.x || other.x + other.w + 4 < box.x ||
    box.y + box.h + 4 < other.y || other.y + other.h + 4 < box.y);
}

function wallElevationMeasure(ctx, wall, fit, width, height, wallColor, font) {
  const marks = [];
  const labels = [];
  const toPx = p => ({x: fit.x + p.x * fit.scale, y: fit.y + p.y * fit.scale});
  for (const dimension of wall.measurements || []) {
    const a = toPx(wallMeasureResolved(wall, dimension.a));
    const b = toPx(wallMeasureResolved(wall, dimension.b));
    const p = {...a}, q = {...b};
    const axis = dimension.kind === "x" ? "y" : dimension.kind === "y" ? "x" : "";
    if (axis) p[axis] = q[axis] = (a[axis] + b[axis]) / 2;
    marks.push({a,b,p,q, label: wallMeasurementLabel(wall, dimension)});
  }
  const rgb = [1, 3, 5].map(index => parseInt(wallColor.slice(index, index + 2), 16));
  const darkWall = wallElevationLuminance(...rgb) < .22;
  ctx.strokeStyle = darkWall ? "#a8dbed" : "#1f566e";
  ctx.fillStyle = ctx.strokeStyle;
  for (const {a,b,p,q} of marks) {
    ctx.lineWidth = 2.5;
    wallElevationLine(ctx, a, p);
    wallElevationLine(ctx, b, q);
    wallElevationLine(ctx, p, q);
    for (const end of [a,b]) {
      ctx.beginPath();
      ctx.arc(end.x,end.y,3.5,0,2*Math.PI);
      ctx.fill();
    }
  }
  ctx.font = `600 24px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const {p,q,label} of marks) {
    const x = (p.x + q.x) / 2, y = (p.y + q.y) / 2;
    const w = ctx.measureText(label).width + 18, h = 34;
    const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y);
    const offsets = dx >= dy ? [[0,-28],[0,28],[-w/2-9,-28],[w/2+9,-28]] :
      [[w/2+12,0],[-w/2-12,0],[w/2+12,-36],[-w/2-12,36]];
    for (let lane=2; lane<=6; lane++) offsets.push([0,-28*lane],[0,28*lane]);
    const boxes = offsets.map(([ox,oy]) => ({
      x: Math.max(34, Math.min(width - 34 - w, x + ox - w / 2)),
      y: Math.max(155, Math.min(height - 100 - h, y + oy - h / 2)), w,h,
    }));
    const box = boxes.find(box => wallElevationBoxIsClear(box, labels)) ?? boxes[0];
    labels.push(box);
    ctx.strokeStyle = darkWall ? "#a8dbed" : "#508097";
    ctx.lineWidth = 1.4;
    wallElevationLine(ctx,{x,y},{x:Math.min(box.x+box.w,Math.max(box.x,x)),y:Math.min(box.y+box.h,Math.max(box.y,y))});
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = "#508097";
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = "#17455c";
    ctx.fillText(label, box.x+w/2, box.y+h/2);
  }
}

function wallElevationWorkRect(fit, item) {
  const {w, h} = wallMountedSize(item);
  const {scale} = fit;
  return {x: fit.x + item.x * scale, y: fit.y + item.y * scale, w: w * scale, h: h * scale};
}

function wallElevationWork(ctx, fit, item, image, settings, showImages, font) {
  const {scale} = fit;
  const mount = item.mount ?? {side: 0, top: 0, bottom: 0};
  const rect = wallElevationWorkRect(fit, item);
  const w = item.w * scale, h = item.h * scale;
  const artX = rect.x + mount.side * scale, artY = rect.y + mount.top * scale;
  if (!settings.outlineOnly) {
    ctx.fillStyle = settings.customFill ? settings.fillColor : mount.color || "#ebe9df";
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    if (!settings.customFill) {
      ctx.fillStyle = "#efede6";
      ctx.fillRect(artX, artY, w, h);
    }
  }
  if (image) {
    const factor = Math.min(w / image.width, h / image.height);
    const iw = image.width * factor, ih = image.height * factor;
    ctx.drawImage(image, artX + (w - iw) / 2, artY + (h - ih) / 2, iw, ih);
  } else if (showImages && !settings.numbering && w >= 54 && h >= 23) {
    ctx.fillStyle = "#544b3c";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 19px ${font}`;
    ctx.fillText("画像なし", artX+w/2, artY+h/2, w-6);
  }
  ctx.strokeStyle = settings.customOutline ? settings.outlineColor : "#75716a";
  ctx.lineWidth = settings.outlineOnly || settings.customOutline ? 2 : 0.9;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
}

function wallElevationNumberBox(rect, inkWidth, inkHeight, fitScale, settings) {
  const [alignX, alignY] = wallElevationNumberPositions[settings.numberPosition];
  const padding = Math.min(5, rect.w / 8, rect.h / 8);
  const innerWidth = rect.w - 2 * padding, innerHeight = rect.h - 2 * padding;
  const fontScale = Math.min(1, innerWidth / inkWidth, innerHeight / inkHeight);
  const w = inkWidth * fontScale, h = inkHeight * fontScale;
  const inside = (extent, align, offset) => Math.max(0, Math.min(extent, extent * align + offset * fitScale));
  return {
    x: rect.x + padding + inside(innerWidth - w, alignX, settings.numberOffsetX),
    y: rect.y + padding + inside(innerHeight - h, alignY, settings.numberOffsetY),
    w, h, fontScale,
  };
}

function wallElevationLuminance(r, g, b) {
  const linear = channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
}

function wallElevationNumberColor(ctx, box) {
  const x = Math.floor(box.x), y = Math.floor(box.y);
  const pixels = ctx.getImageData(x, y, Math.ceil(box.x + box.w) - x, Math.ceil(box.y + box.h) - y).data;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    sum += wallElevationLuminance(pixels[i], pixels[i + 1], pixels[i + 2]);
  }
  return sum / (pixels.length / 4) < .18 ? "#ffffff" : "#000000";
}

function wallElevationDrawNumbers(ctx, fit, placements, settings, font) {
  ctx.font = `700 28px ${font}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  for (const {item, placementNumber} of placements) {
    const label = String(placementNumber);
    const rect = wallElevationWorkRect(fit, item);
    const ink = ctx.measureText(label);
    const box = wallElevationNumberBox(rect,
      Math.max(1, ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight),
      Math.max(1, ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent), fit.scale, settings);
    const color = wallElevationNumberColor(ctx, box);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.translate(box.x, box.y);
    ctx.scale(box.fontScale, box.fontScale);
    ctx.fillStyle = color;
    ctx.fillText(label, ink.actualBoundingBoxLeft, ink.actualBoundingBoxAscent);
    ctx.restore();
  }
}

async function wallElevationPage(planName, elevation, works, index, count, commonScale, settings, font) {
  const {wall, name, placements} = elevation;
  const canvas = document.createElement("canvas");
  const [width, height] = wallElevationPageSize(wall);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", {alpha: false, willReadFrequently: settings.numbering});
  if (!ctx) throw Error("壁面図を描画できませんでした。");
  const fit = wallElevationFit(wall, width, height, commonScale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0,0,width,height);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `500 23px ${font}`;
  ctx.fillStyle = "#426158";
  ctx.fillText(planName, 64, 51, width - 128);
  ctx.font = `700 43px ${font}`;
  ctx.fillStyle = "#1e362c";
  ctx.fillText(name, 64, 100, width - 128);
  ctx.font = `500 23px ${font}`;
  ctx.fillText(`壁面図  /  幅 ${wallElevationNumber.format(wall.width)} × 高さ ${wallElevationNumber.format(wall.height)} mm  /  ${wall.items.length}点`, 65, 143, width - 130);
  ctx.fillStyle = settings.wallColor;
  ctx.fillRect(fit.x,fit.y,fit.w,fit.h);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#4f5f55";
  ctx.strokeRect(fit.x,fit.y,fit.w,fit.h);
  const showImages = settings.images && !settings.outlineOnly;
  const pageCredits = new Set();
  let unavailable = 0;
  try {
    for (let start=0; start<wall.items.length; start+=6) {
      const group = wall.items.slice(start,start+6);
      const images = showImages ? await Promise.all(group.map(item => wallElevationImage(works.get(item.work),
        Math.max(1, item.w * fit.scale), Math.max(1, item.h * fit.scale)))) : [];
      try {
        group.forEach((item,i) => {
          if (images[i]) pageCredits.add(savedListImageCredit(works.get(item.work)));
          else if (showImages) unavailable++;
          wallElevationWork(ctx, fit, item, images[i], settings, showImages, font);
        });
      } finally {
        images.forEach(image => image?.close());
      }
    }
    if (settings.dimensions) wallElevationMeasure(ctx, wall, fit, width, height, settings.wallColor, font);
    if (settings.numbering) wallElevationDrawNumbers(ctx, fit, placements, settings, font);
    ctx.font = `500 19px ${font}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#426158";
    const credit = pageCredits.size ? `  /  画像：${[...pageCredits].join("、")}` : "";
    const scaleNote = count === 1 ? "壁面図は用紙に合わせて表示。" :
      settings.commonScale ? "全壁面は同じ縮尺。" : "壁面ごとに縮尺が異なる場合があります。";
    const dimensionNote = settings.dimensions ? "施工には記載の寸法値を使用。" : "寸法線は非表示。";
    ctx.fillText(`${scaleNote}${dimensionNote}${credit}`, 64, height-55, width-200);
    ctx.textAlign = "right";
    ctx.fillText(`${index + 1} / ${count}`,width-64,height-55);
    return {jpeg: await listPageJPEG(canvas), width, height, unavailable};
  } finally {
    canvas.width = 1;
  }
}

function wallElevationPDF(pages) {
  const encode = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let bytes = 0;
  const write = value => {
    const data = typeof value === "string" ? encode.encode(value) : value;
    bytes += data instanceof Blob ? data.size : data.byteLength;
    chunks.push(data);
  };
  const object = (...parts) => {
    const n = offsets.length;
    offsets.push(bytes);
    write(`${n} 0 obj\n`);
    parts.forEach(write);
    write("\nendobj\n");
  };
  write("%PDF-1.4\n");
  write(new Uint8Array([37,226,227,207,211,10]));
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + 3*i} 0 R`).join(" ")}] >>`);
  for (const {jpeg,width,height} of pages) {
    const [pw,ph] = width < height ? [595.28,841.89] : [841.89,595.28];
    const n = offsets.length, stream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Wall Do\nQ\n`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Wall ${n+1} 0 R >> >> /Contents ${n+2} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`,jpeg,"\nendstream");
    object(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  const xref = bytes;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) write(`${String(offset).padStart(10,"0")} 00000 n \n`);
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, {type:"application/pdf"});
}

async function exportExhibitionElevation(format, scope) {
  if (wallPlanner.exporting || !["pdf","jpg"].includes(format)) return;
  const plan = wallPlanner.plan;
  if (!plan?.walls.length) return;
  const settings = wallElevationSettings;
  const selected = wallFind(wallPlanner.selectedWall) || plan.walls[0];
  const elevations = wallElevationPlacements(structuredClone(plan.walls), settings)
    .filter(({wall}) => scope === "all" || wall.id === selected.id);
  const planName = plan.name.trim() || "無題の展示案";
  const name = `${planName} — ${scope === "all" ? "全壁面" : elevations[0].name}`;
  const status = $("#exhibitionExportStatus");
  const activeButton = document.activeElement?.closest("[data-exhibition-elevation]");
  const report = message => {
    status.hidden = false;
    status.textContent = message;
  };
  const showImages = settings.images && !settings.outlineOnly;
  const font = format === "pdf" && settings.pdfFont === "mincho" ? wallElevationMinchoFont : listExportFont;
  const ids = wallElevationWorkIds(showImages || settings.includeList ? elevations : []);
  wallPlanner.exporting = true;
  wallRenderArtworkExportControls();
  report("壁面図を書き出しています。");
  try {
    if ([...ids].some(id => !wallWork(id))) await loadQuarantine();
    if (document.fonts?.ready) await document.fonts.ready;
    const works = new Map([...ids].map(id => [id, wallWork(id)]));
    const wallPages = [];
    const commonScale = settings.commonScale ? Math.min(...elevations.map(({wall}) =>
      wallElevationFit(wall, ...wallElevationPageSize(wall)).scale)) : Infinity;
    for (const [index, elevation] of elevations.entries()) {
      report(`壁面図を作成中（${index + 1} / ${elevations.length}）`);
      wallPages.push(await wallElevationPage(planName, elevation, works, index, elevations.length, commonScale, settings, font));
    }
    const rows = settings.includeList ? wallElevationListRows(elevations, works) : [];
    const fields = format === "pdf" ? settings.pdfListFields : listExportDefaultFields;
    const list = rows.length ? await renderSavedListPages(`${name} 作品リスト`, rows, report, {showImages, font, fields}) : null;
    const baseFilename = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_").slice(0, 110);
    const filename = baseFilename + (list ? " 壁面図・作品リスト" : " 壁面図");
    let files;
    if (format === "pdf") {
      const listPages = list?.pages.map(jpeg => ({jpeg, width: listExportWidth, height: listExportHeight})) || [];
      files = [{name: `${filename}.pdf`, blob: wallElevationPDF([...wallPages, ...listPages])}];
    } else {
      files = listPageFiles(wallPages.map(page => page.jpeg), list ? "壁面図" : "page");
      if (list) files.push(...listPageFiles(list.pages, "作品リスト"));
    }
    if (list) files.push({name: `${baseFilename} 作品リスト.csv`, blob: savedListCSV(name, rows)});
    const zip = files.length > 1;
    if (zip) report("ファイルをZIPにまとめています。");
    downloadCatalogFile(zip ? await zipListFiles(files) : files[0].blob, `${filename}.${zip ? "zip" : format}`);
    const unavailable = wallPages.reduce((sum,page) => sum + page.unavailable,0);
    const style = format === "pdf" ? "PDF" : "JPEG";
    const message = (list ? `壁面図と作品リストをZIPで書き出しました（${style}・CSV）。` :
      `壁面図を${zip ? "JPEG入りのZIP" : style}で書き出しました。`) +
      (settings.includeList && !list ? " 対象の壁面に作品がないため、作品リストはありません。" : "") +
      (unavailable ? ` 画像のない配置・取得できなかった配置 ${unavailable}件は枠で表示しました。` : "") +
      (list?.unavailable ? ` 作品リストでは画像を取得できなかった配置が${list.unavailable}件あります。` : "");
    report(message);
    toast(message);
  } catch (error) {
    const message = error.message || "壁面図を書き出せませんでした。";
    report(message);
    toast(message);
  } finally {
    wallPlanner.exporting = false;
    wallRenderArtworkExportControls();
    if (state.route === "exhibition" && document.activeElement === document.body) activeButton?.focus({preventScroll: true});
  }
}
