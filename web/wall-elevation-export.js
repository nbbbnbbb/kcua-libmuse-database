"use strict";

// Export from the saved geometry in millimetres, independently of viewport/zoom.
let wallElevationBusy = false;
const wallElevationFont = '"Yu Gothic UI", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif';
const wallElevationNumber = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 1});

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
    const box = boxes.find(b => labels.every(c => b.x+b.w+4 < c.x || c.x+c.w+4 < b.x ||
      b.y+b.h+4 < c.y || c.y+c.h+4 < b.y)) ?? boxes[0];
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
}

function wallElevationWork(ctx, fit, item, image) {
  const {scale} = fit;
  const mount = item.mount ?? {side: 0, top: 0, bottom: 0};
  const size = wallMountedSize(item);
  const x = fit.x + item.x * scale, y = fit.y + item.y * scale;
  const w = item.w * scale, h = item.h * scale;
  const artX = x + mount.side * scale, artY = y + mount.top * scale;
  ctx.fillStyle = mount.color || "#ebe9df";
  ctx.fillRect(x, y, size.w * scale, size.h * scale);
  ctx.fillStyle = "#efede6";
  ctx.fillRect(artX, artY, w, h);
  if (image) {
    const factor = Math.min(w / image.width, h / image.height);
    const iw = image.width * factor, ih = image.height * factor;
    ctx.drawImage(image, artX + (w - iw) / 2, artY + (h - ih) / 2, iw, ih);
  } else if (w >= 54 && h >= 23) {
    ctx.fillStyle = "#544b3c";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 19px ${wallElevationFont}`;
    ctx.fillText("画像なし", artX+w/2, artY+h/2, w-6);
  }
  ctx.strokeStyle = "#75716a";
  ctx.lineWidth = 0.9;
  ctx.strokeRect(x, y, size.w * scale, size.h * scale);
}

async function wallElevationPage(planName, wall, works, index, count, commonScale) {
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
  ctx.fillText(wall.name, 64, 100, width - 128);
  ctx.font = `500 23px ${wallElevationFont}`;
  ctx.fillText(`壁面図  /  幅 ${wallElevationNumber.format(wall.width)} × 高さ ${wallElevationNumber.format(wall.height)} mm  /  ${wall.items.length}点`, 65, 143, width - 130);
  ctx.fillStyle = "#faf9f4";
  ctx.fillRect(fit.x,fit.y,fit.w,fit.h);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#4f5f55";
  ctx.strokeRect(fit.x,fit.y,fit.w,fit.h);
  let unavailable = 0;
  for (let start=0; start<wall.items.length; start+=6) {
    const group = wall.items.slice(start,start+6);
    const images = await Promise.all(group.map(item => wallElevationImage(works.get(item.work),
      Math.max(1, item.w * fit.scale), Math.max(1, item.h * fit.scale))));
    try {
      group.forEach((item,i) => {
        if (!images[i]) unavailable++;
        wallElevationWork(ctx,fit,item,images[i]);
      });
    } finally {
      images.forEach(image => image?.close());
    }
  }
  wallElevationMeasure(ctx,wall,fit,width,height);
  ctx.font = `500 19px ${wallElevationFont}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#426158";
  const pageCredits = [...new Set(wall.items.map(item => {
    const work = works.get(item.work);
    return work && savedListImageCredit(work);
  }).filter(Boolean))].join("、");
  const credit = pageCredits ? `  /  画像：${pageCredits}` : "";
  const scaleNote = count > 1 ? "全壁面は同じ縮尺。" : "図は用紙に合わせて縮小。";
  ctx.fillText(`${scaleNote}施工には記載の寸法値を使用。${credit}`, 64, height-55, width-200);
  ctx.textAlign = "right";
  ctx.fillText(`${index + 1} / ${count}`,width-64,height-55);
  try {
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
  if (wallElevationBusy || !["pdf","jpg"].includes(format)) return;
  const plan = wallPlanner.plan;
  if (!plan?.walls.length) return;
  const walls = structuredClone(scope === "all" ? plan.walls :
    [wallFind(wallPlanner.selectedWall) || plan.walls[0]]);
  const planName = plan.name.trim() || "無題の展示案";
  const buttons = all("[data-exhibition-elevation]");
  const status = $("#exhibitionExportStatus");
  const report = message => {
    status.hidden = false;
    status.textContent = message;
  };
  const ids = new Set(walls.flatMap(wall => wall.items.map(item => item.work)));
  wallElevationBusy = true;
  buttons.forEach(button => button.disabled = true);
  report("壁面図を書き出しています。");
  try {
    if ([...ids].some(id => !wallWork(id))) await loadQuarantine();
    if (document.fonts?.ready) await document.fonts.ready;
    const works = new Map([...ids].map(id => [id, wallWork(id)]));
    const pages = [];
    const commonScale = Math.min(...walls.map(wall => wallElevationFit(wall, ...wallElevationPageSize(wall)).scale));
    for (const [index, wall] of walls.entries()) {
      report(`壁面図を作成中（${index + 1} / ${walls.length}）`);
      pages.push(await wallElevationPage(planName,wall,works,index,walls.length,commonScale));
    }
    const zip = format === "jpg" && pages.length > 1;
    const blob = format === "pdf" ? wallElevationPDF(pages) :
      zip ? await zipListPages(pages.map(page => page.jpeg)) : pages[0].jpeg;
    const extension = zip ? "zip" : format;
    const filename = `${planName} — ${scope === "all" ? "全壁面" : walls[0].name} 壁面図`
      .replace(/[<>:"/\\|?*\u0000-\u001f]/gu,"_").slice(0,125);
    downloadCatalogFile(blob,`${filename}.${extension}`);
    const unavailable = pages.reduce((sum,page) => sum + page.unavailable,0);
    const message = `壁面図を${zip ? "JPEG入りのZIP" : format === "pdf" ? "PDF" : "JPEG"}で書き出しました。` +
      (unavailable ? ` 画像のない配置・取得できなかった配置 ${unavailable}件は枠で表示しました。` : "");
    report(message);
    toast(message);
  } catch (error) {
    const message = error.message || "壁面図を書き出せませんでした。";
    report(message);
    toast(message);
  } finally {
    wallElevationBusy = false;
    buttons.forEach(button => button.disabled = false);
  }
}
