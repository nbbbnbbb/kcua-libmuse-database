"use strict";

// Export from the saved geometry in millimetres, independently of viewport/zoom.
const wallElevationFont = '"Yu Gothic UI", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif';
const wallElevationNumber = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 1});
const wallElevationDefaults = Object.freeze({
  dimensions: true, images: true, outlineOnly: false, customOutline: false, outlineColor: "#333333",
  numbering: false, numberScope: "wall", includeList: false, commonScale: true,
});
let wallElevationSettings = wallElevationDefaults;

function wallElevationNormalizeSettings(saved) {
  const settings = {...wallElevationDefaults};
  for (const [key, value] of Object.entries(wallElevationDefaults)) {
    if (typeof value === "boolean" && typeof saved?.[key] === "boolean") settings[key] = saved[key];
  }
  if (saved?.numberScope === "all") settings.numberScope = "all";
  if (typeof saved?.outlineColor === "string" && /^#[0-9a-f]{6}$/i.test(saved.outlineColor)) {
    settings.outlineColor = saved.outlineColor;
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
  const updateControls = () => {
    field("images").disabled = field("outlineOnly").checked;
    field("outlineColor").disabled = !field("customOutline").checked;
    field("numberScope").disabled = !field("numbering").checked;
  };
  const populate = settings => {
    for (const [name, value] of Object.entries(settings)) {
      if (typeof value === "boolean") field(name).checked = value;
      else field(name).value = value;
    }
    updateControls();
  };
  $("#exhibitionElevationSettingsOpen").addEventListener("click", () => {
    populate(wallElevationSettings);
    dialog.showModal();
  });
  $("#exhibitionElevationReset").addEventListener("click", () => populate(wallElevationDefaults));
  form.addEventListener("change", updateControls);
  form.addEventListener("submit", event => {
    if (event.submitter?.value !== "save") return;
    const values = Object.entries(wallElevationDefaults).map(([name, value]) =>
      [name, typeof value === "boolean" ? field(name).checked : field(name).value]);
    wallElevationSettings = wallElevationNormalizeSettings(Object.fromEntries(values));
    try {
      localStorage.setItem(key, JSON.stringify(wallElevationSettings));
    } catch {
      toast("書き出し設定はこのタブを開いている間だけ有効です。");
    }
  });
}

function wallElevationPlacements(walls, settings) {
  const names = walls.map(wall => wall.name);
  let serial = 0;
  return walls.map((wall, wallIndex) => {
    const name = names.indexOf(wall.name) === names.lastIndexOf(wall.name) ? wall.name :
      `${wall.name}（${wallIndex + 1}面目）`;
    const placements = [...wall.items].sort((a, b) => a.x - b.x || a.y - b.y).map((item, index) => ({
      item,
      placementNumber: settings.numbering ? (settings.numberScope === "all" ? ++serial : index + 1) : undefined,
    }));
    return {wall, name, placements};
  });
}

function wallElevationListRows(elevations, works) {
  return elevations.flatMap(({name, placements}) => placements.map(({item, placementNumber}) => ({
    ...(works.get(item.work) || {id: item.work, title: "目録で資料が見つかりません"}),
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

function wallElevationMeasure(ctx, wall, fit, width, height) {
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
  ctx.strokeStyle = "#1f566e";
  ctx.fillStyle = "#1f566e";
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
  ctx.font = `600 24px ${wallElevationFont}`;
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
    ctx.strokeStyle = "#508097";
    ctx.lineWidth = 1.4;
    wallElevationLine(ctx,{x,y},{x:Math.min(box.x+box.w,Math.max(box.x,x)),y:Math.min(box.y+box.h,Math.max(box.y,y))});
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = "#17455c";
    ctx.fillText(label, box.x+w/2, box.y+h/2);
  }
  return labels;
}

function wallElevationWork(ctx, fit, item, image, settings, showImages) {
  const {scale} = fit;
  const mount = item.mount ?? {side: 0, top: 0, bottom: 0};
  const size = wallMountedSize(item);
  const x = fit.x + item.x * scale, y = fit.y + item.y * scale;
  const w = item.w * scale, h = item.h * scale;
  const artX = x + mount.side * scale, artY = y + mount.top * scale;
  if (!settings.outlineOnly) {
    ctx.fillStyle = mount.color || "#ebe9df";
    ctx.fillRect(x, y, size.w * scale, size.h * scale);
    ctx.fillStyle = "#efede6";
    ctx.fillRect(artX, artY, w, h);
  }
  if (image) {
    const factor = Math.min(w / image.width, h / image.height);
    const iw = image.width * factor, ih = image.height * factor;
    ctx.drawImage(image, artX + (w - iw) / 2, artY + (h - ih) / 2, iw, ih);
  } else if (showImages && w >= 54 && h >= 23) {
    ctx.fillStyle = "#544b3c";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 19px ${wallElevationFont}`;
    ctx.fillText("画像なし", artX+w/2, artY+h/2, w-6);
  }
  ctx.strokeStyle = settings.customOutline ? settings.outlineColor : "#75716a";
  ctx.lineWidth = settings.outlineOnly || settings.customOutline ? 2 : 0.9;
  ctx.strokeRect(x, y, size.w * scale, size.h * scale);
}

function wallElevationDrawNumbers(ctx, fit, placements, width, height, labels) {
  const badges = [];
  const h = 32;
  ctx.font = `700 23px ${wallElevationFont}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const {item, placementNumber} of placements) {
    const label = String(placementNumber);
    const w = Math.max(31, Math.ceil(ctx.measureText(label).width) + 15);
    const size = wallMountedSize(item);
    const top = fit.y + item.y * fit.scale;
    const left = fit.x + item.x * fit.scale;
    const bottom = top + size.h * fit.scale;
    const right = left + size.w * fit.scale;
    const center = (left + right) / 2;
    const preferred = [
      {x: center - w / 2, y: top - h - 7},
      {x: center - w / 2, y: bottom + 7},
      {x: right + 7, y: top},
      {x: left - w - 7, y: top},
    ];
    const minY = 170, maxY = height - 90 - h;
    const minX = 34, maxX = width - 34 - w;
    const constrain = ({x,y}) => ({
      x: Math.max(minX, Math.min(maxX, x)), y: Math.max(minY, Math.min(maxY, y)), w, h,
    });
    let box = preferred.map(constrain).find(candidate => wallElevationBoxIsClear(candidate, labels));
    if (!box) {
      // Find nearby space for crowded arrangements, including coincident placements.
      let closest = Infinity;
      for (let y = minY; y <= maxY; y += h + 6) {
        for (let x = minX; x <= maxX; x += w + 6) {
          const distance = (x + w / 2 - center) ** 2 + (y + h / 2 - top) ** 2;
          const candidate = {x,y,w,h};
          if (distance < closest && wallElevationBoxIsClear(candidate, labels)) {
            box = candidate;
            closest = distance;
          }
        }
      }
    }
    box ??= constrain(preferred[0]);
    labels.push(box);
    const x = box.x + w / 2, y = box.y + h / 2;
    const anchor = {x: Math.min(right, Math.max(left, x)), y: Math.min(bottom, Math.max(top, y))};
    badges.push({box, label, anchor, x, y});
  }
  ctx.strokeStyle = "#493c32";
  ctx.lineWidth = 1.5;
  for (const {anchor,x,y} of badges) wallElevationLine(ctx, anchor, {x,y});
  for (const {box,label,x,y} of badges) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = "#30271f";
    ctx.fillText(label, x, y);
  }
}

async function wallElevationPage(planName, elevation, works, index, count, commonScale, settings) {
  const {wall, name, placements} = elevation;
  const canvas = document.createElement("canvas");
  const [width, height] = wallElevationPageSize(wall);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", {alpha: false});
  if (!ctx) throw Error("壁面図を描画できませんでした。");
  const fit = wallElevationFit(wall, width, height, commonScale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0,0,width,height);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `500 23px ${wallElevationFont}`;
  ctx.fillStyle = "#426158";
  ctx.fillText(planName, 64, 51, width - 128);
  ctx.font = `700 43px ${wallElevationFont}`;
  ctx.fillStyle = "#1e362c";
  ctx.fillText(name, 64, 100, width - 128);
  ctx.font = `500 23px ${wallElevationFont}`;
  ctx.fillText(`壁面図  /  幅 ${wallElevationNumber.format(wall.width)} × 高さ ${wallElevationNumber.format(wall.height)} mm  /  ${wall.items.length}点`, 65, 143, width - 130);
  ctx.fillStyle = "#faf9f4";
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
          wallElevationWork(ctx, fit, item, images[i], settings, showImages);
        });
      } finally {
        images.forEach(image => image?.close());
      }
    }
    const labels = settings.dimensions ? wallElevationMeasure(ctx, wall, fit, width, height) : [];
    if (settings.numbering) wallElevationDrawNumbers(ctx, fit, placements, width, height, labels);
    ctx.font = `500 19px ${wallElevationFont}`;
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
  const ids = new Set(showImages || settings.includeList ?
    elevations.flatMap(({placements}) => placements.map(({item}) => item.work)) : []);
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
      wallPages.push(await wallElevationPage(planName, elevation, works, index, elevations.length, commonScale, settings));
    }
    const rows = settings.includeList ? wallElevationListRows(elevations, works) : [];
    const list = rows.length ? await renderSavedListPages(`${name} 作品リスト`, rows, report, showImages) : null;
    const zip = format === "jpg" && (wallPages.length > 1 || Boolean(list));
    let blob;
    if (format === "pdf") {
      const listPages = list?.pages.map(jpeg => ({jpeg, width: listExportWidth, height: listExportHeight})) || [];
      blob = wallElevationPDF([...wallPages, ...listPages]);
    } else if (zip) {
      report("JPEGをZIPにまとめています。");
      const files = listPageFiles(wallPages.map(page => page.jpeg), list ? "壁面図" : "page");
      if (list) files.push(...listPageFiles(list.pages, "作品リスト"));
      blob = await zipListFiles(files);
    } else {
      blob = wallPages[0].jpeg;
    }
    const extension = zip ? "zip" : format;
    const filename = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu,"_").slice(0,110) +
      (list ? " 壁面図・作品リスト" : " 壁面図");
    downloadCatalogFile(blob,`${filename}.${extension}`);
    const unavailable = wallPages.reduce((sum,page) => sum + page.unavailable,0);
    const message = `${list ? "壁面図と作品リスト" : "壁面図"}を${zip ? "JPEG入りのZIP" : format === "pdf" ? "PDF" : "JPEG"}で書き出しました。` +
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
