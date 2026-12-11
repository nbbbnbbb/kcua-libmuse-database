"use strict";

const listExportWidth = 1240;
const listExportHeight = 1754;
const listExportMargin = 70;
const listExportFont = '"Yu Gothic UI", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif';
const listExportText = new TextEncoder();
const listExportDefaultFields = Object.freeze(["image", "placementNumber", "title", "id", "wallName", "artist", "date", "size"]);
const listExportAdditionalFields = {
  collection: ["コレクション", work => work.scopes?.map(scope => scopes[scope]?.[1]).filter(Boolean).join("、")],
  attribute: ["資料の属性", work => work.attribute],
  form: ["形態・員数", work => work.form],
  technique: ["技法", work => work.technique],
  material: ["材質", work => work.material],
  tags: ["目録タグ", work => work.catalog_tags?.join("、")],
  remark: ["備考", work => work.remark],
};

function downloadCatalogFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function catalogCSV(lines) {
  const quote = (value) => {
    const text = String(value ?? "");
    const prefix = /^\s*[=+@-]|^[\t\r\n]/u.test(text) ? "'" : "";
    return `"${prefix}${text.replaceAll('"', '""')}"`;
  };
  return new Blob(["\ufeff", lines.map((line) => line.map(quote).join(",")).join("\r\n")],
    {type: "text/csv;charset=utf-8"});
}

function savedListCSV(name, works) {
  const hasWalls = works.some((work) => work.wallName !== undefined);
  const numbered = works.some((work) => work.placementNumber !== undefined);
  const columns = ["リスト名", ...(hasWalls ? ["壁面"] : []), ...(numbered ? ["配置番号"] : []), "資料番号", "作品名", "作者", "制作年", "法量", "コレクション",
    "資料の属性", "形態・員数", "技法", "材質", "備考", "目録タグ", "掲載ページ", "画像の出典"];
  return catalogCSV([columns, ...works.map((work) => [
    name, ...(hasWalls ? [work.wallName] : []), ...(numbered ? [work.placementNumber] : []),
    work.id, titleOf(work), work.artist, work.date_label, work.size_label,
    work.scopes?.map((scope) => scopes[scope][1]).join("、"),
    work.attribute, work.form, work.technique, work.material, work.remark,
    work.catalog_tags?.join("、"), work.source_url, savedListImageCredit(work),
  ])]);
}

function savedListImageCredit(work) {
  return work.image ? work.image_credit || "京都市立芸術大学芸術資料館" : "";
}

function wrapListText(context, text, width) {
  const lines = [];
  let line = "";
  for (const char of text.replace(/\s+/gu, " ").trim()) {
    if (line && context.measureText(line + char).width > width) {
      lines.push(line.trimEnd());
      line = "";
    }
    if (line || char !== " ") line += char;
  }
  if (line) lines.push(line);
  return lines;
}

function listExportLayout(context, name, works, {font = listExportFont, showImages = true, fields = listExportDefaultFields} = {}) {
  const margin = listExportMargin;
  const visible = new Set(fields);
  showImages = showImages && visible.has("image");
  const extraFields = Object.entries(listExportAdditionalFields).filter(([field]) => visible.has(field));
  context.font = `700 46px ${font}`;
  const heading = wrapListText(context, name, listExportWidth - 2 * margin);
  const start = margin + heading.length * 58 + 64;
  const textLeft = margin + (showImages ? 270 : 0);
  const textWidth = listExportWidth - margin - textLeft;
  const bottom = listExportHeight - 100;
  const rowSpace = bottom - start - 40;
  const pages = [];
  let rows = [], top = start;
  for (const work of works) {
    context.font = `700 29px ${font}`;
    const name = visible.has("title") ? titleOf(work) : "";
    const placement = visible.has("placementNumber") && work.placementNumber !== undefined ? `No. ${work.placementNumber}` : "";
    const title = wrapListText(context, [placement, name].filter(Boolean).join("　"), textWidth);
    context.font = `23px ${font}`;
    const attribution = work.scopes ? [
      visible.has("artist") ? artistOf(work) : "", visible.has("date") ? dateOf(work) : "",
    ].filter(Boolean).join("  ·  ") : "";
    const details = [
      visible.has("id") ? `資料番号 ${work.id}` : "",
      visible.has("wallName") && work.wallName ? `壁面 ${work.wallName}` : "",
      attribution,
      visible.has("size") && display(work.size_label, "") ? `法量 ${work.size_label}` : "",
      ...extraFields.map(([, [label, valueOf]]) => {
        const value = display(valueOf(work), "");
        return value ? `${label} ${value}` : "";
      }),
      showImages && savedListImageCredit(work) ? `画像 ${savedListImageCredit(work)}` : "",
    ].flatMap((text) => wrapListText(context, text, textWidth));
    if (!title.length && !details.length && !showImages) details.push("選択した項目の記載なし");
    let titleIndex = 0, detailIndex = 0, showImage = showImages;
    do {
      // A long catalog entry can continue on subsequent pages without repeating its image.
      const rowTitle = title.slice(titleIndex, titleIndex + Math.floor(rowSpace / 38));
      const rowDetails = details.slice(detailIndex, detailIndex + Math.floor((rowSpace - rowTitle.length * 38) / 33));
      const height = Math.max(showImage ? 178 : 0, 40 + rowTitle.length * 38 + rowDetails.length * 33);
      if (rows.length && top + height > bottom) {
        pages.push(rows);
        rows = [];
        top = start;
      }
      rows.push({work, top, height, title: rowTitle, details: rowDetails, showImage});
      top += height;
      titleIndex += rowTitle.length;
      detailIndex += rowDetails.length;
      showImage = false;
    } while (titleIndex < title.length || detailIndex < details.length);
  }
  if (rows.length) pages.push(rows);
  return {heading, pages, start, font, showImages, textLeft};
}

async function listExportImage(work) {
  if (!work.image) return null;
  const url = new URL(work.image, location.href);
  // Older public catalog revisions may reference the museum's image directly.
  const source = url.hostname === "libmuse.kcua.ac.jp" && work.imageDownload ? work.imageDownload : url;
  try {
    const response = await fetch(source, {signal: AbortSignal.timeout(15_000)});
    if (!response.ok) return null;
    const blob = await response.blob();
    const bounds = cropBounds(work);
    const [left, top, right, bottom] = bounds || [0, 0, ...(work.pixels || [])];
    if (!right || !bottom) return await createImageBitmap(blob);
    const width = right - left, height = bottom - top;
    const scale = Math.min(234 / width, 142 / height, 1);
    return await createImageBitmap(blob, left, top, width, height, {
      resizeWidth: Math.max(1, Math.round(width * scale)),
      resizeHeight: Math.max(1, Math.round(height * scale)), resizeQuality: "high",
    });
  } catch {
    return null;
  }
}

function drawListExportPage(context, layout, page, total, images) {
  const left = listExportMargin, right = listExportWidth - left;
  const {heading, pages, start, font, textLeft} = layout;
  const rule = (y) => {
    context.fillStyle = "#ccd5cc";
    context.fillRect(left, y, right - left, 1);
  };
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, listExportWidth, listExportHeight);
  context.textBaseline = "top";
  context.fillStyle = "#243c32";
  context.font = `700 46px ${font}`;
  heading.forEach((line, index) => context.fillText(line, left, left + index * 58));
  context.font = `24px ${font}`;
  context.fillText(`${number.format(total)}件`, left, start - 42);
  rule(start);

  pages[page].forEach(({work, top, height, title, details, showImage}, index) => {
    const pictureTop = top + 18;
    const image = images[index];
    if (showImage) {
      context.fillStyle = "#f2f4ef";
      context.fillRect(left, pictureTop, 234, 142);
      if (image) {
        const scale = Math.min(234 / image.width, 142 / image.height);
        const width = image.width * scale, height = image.height * scale;
        context.drawImage(image, left + (234 - width) / 2, pictureTop + (142 - height) / 2, width, height);
      } else {
        context.fillStyle = "#566259";
        context.font = `20px ${font}`;
        const label = work.image ? "画像を取得できません" : "画像なし";
        context.fillText(label, left + (234 - context.measureText(label).width) / 2, pictureTop + 61);
      }
    }
    context.fillStyle = "#242c25";
    context.font = `700 29px ${font}`;
    title.forEach((line, row) => context.fillText(line, textLeft, pictureTop + row * 38));
    context.fillStyle = "#48564e";
    context.font = `23px ${font}`;
    details.forEach((line, row) => context.fillText(line, textLeft, pictureTop + title.length * 38 + row * 33));
    rule(top + height);
  });
  rule(listExportHeight - 92);
  context.fillStyle = "#566259";
  context.font = `22px ${font}`;
  context.fillText("京都市立芸術大学芸術資料館　資料データベース", left, listExportHeight - 72);
  const pageNumber = `${page + 1} / ${pages.length}`;
  context.fillText(pageNumber, right - context.measureText(pageNumber).width, listExportHeight - 72);
}

function listPageJPEG(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("画像を書き出せませんでした。"));
  }, "image/jpeg", .9));
}

// Each A4 page uses the same JPEG generated for the JPG export.
function savedListPDF(pages) {
  const width = 595.28, height = 841.89;
  const parts = [listExportText.encode("%PDF-1.4\n%"), new Uint8Array([226, 227, 207, 211, 10])];
  const offsets = [0];
  let length = parts[0].length + parts[1].length;
  const write = (part) => {
    const data = typeof part === "string" ? listExportText.encode(part) : part;
    parts.push(data);
    length += data instanceof Blob ? data.size : data.byteLength;
  };
  const object = (...body) => {
    const id = offsets.length;
    offsets.push(length);
    write(`${id} 0 obj\n`);
    for (const part of body) write(part);
    write("\nendobj\n");
  };
  const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Artwork Do\nQ\n`;
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${3 + 3 * index} 0 R`).join(" ")}] >>`);
  for (const page of pages) {
    const id = offsets.length;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}]
      /Resources << /XObject << /Artwork ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${listExportWidth} /Height ${listExportHeight}
      /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.size} >>\nstream\n`,
    page, "\nendstream");
    object(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }
  const xref = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  write(offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join(""));
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, {type: "application/pdf"});
}

function listPageFiles(pages, prefix = "page") {
  return pages.map((blob, index) => ({
    name: `${prefix}-${String(index + 1).padStart(String(pages.length).length, "0")}.jpg`, blob,
  }));
}

async function zipListFiles(entries) {
  const crcTable = Uint32Array.from({length: 256}, (_, value) => {
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });
  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  const date = new Date();
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  for (const {name: filename, blob} of entries) {
    const name = listExportText.encode(filename);
    let crc = 0xffffffff;
    for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
    // The local and central records share the fields from version needed through extra length.
    const fields = new DataView(new ArrayBuffer(26));
    fields.setUint16(0, 20, true);
    fields.setUint16(2, 0x0800, true); // UTF-8 filenames.
    fields.setUint16(6, dosTime, true);
    fields.setUint16(8, dosDate, true);
    fields.setUint32(10, crc ^ 0xffffffff, true);
    fields.setUint32(14, blob.size, true);
    fields.setUint32(18, blob.size, true);
    fields.setUint16(22, name.length, true);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    new Uint8Array(header.buffer, 4).set(new Uint8Array(fields.buffer));
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer, 6).set(new Uint8Array(fields.buffer));
    entry.setUint32(42, offset, true);
    files.push(header.buffer, name, blob);
    directory.push(entry.buffer, name);
    offset += header.byteLength + name.length + blob.size;
    directorySize += entry.byteLength + name.length;
  }
  if (offset + directorySize >= 0xffffffff || entries.length >= 0xffff) {
    throw new Error("ZIPのファイルサイズが大きすぎます。");
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end.buffer], {type: "application/zip"});
}

async function renderSavedListPages(name, works, progress, options) {
  const canvas = document.createElement("canvas");
  canvas.width = listExportWidth;
  canvas.height = listExportHeight;
  const context = canvas.getContext("2d", {alpha: false});
  if (!context) throw new Error("書き出し用の画像を作成できませんでした。");
  const layout = listExportLayout(context, name, works, options);
  const pages = [];
  let unavailable = 0;
  try {
    for (const [index, rows] of layout.pages.entries()) {
      progress(`作品リストを作成中（${index + 1} / ${layout.pages.length}）`);
      const images = layout.showImages ? await Promise.all(rows.map(({work, showImage}) =>
        showImage ? listExportImage(work) : null)) : [];
      unavailable += rows.filter(({work, showImage}, i) => showImage && work.image && !images[i]).length;
      try {
        drawListExportPage(context, layout, index, works.length, images);
        pages.push(await listPageJPEG(canvas));
      } finally {
        images.forEach((image) => image?.close());
      }
    }
  } finally {
    canvas.width = 1;
  }
  return {pages, unavailable};
}

async function exportSavedList(format, name, works, progress) {
  const filename = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_").replace(/^[. ]+|[. ]+$/gu, "") || "リスト";
  if (format === "csv") {
    downloadCatalogFile(savedListCSV(name, works), `${filename}.csv`);
    return "CSVを書き出しました。";
  }
  const {pages, unavailable} = await renderSavedListPages(name, works, progress);
  const pdf = format === "pdf";
  const archive = !pdf && pages.length > 1;
  if (archive) progress("JPGをZIPにまとめています。");
  const blob = pdf ? savedListPDF(pages) : archive ? await zipListFiles(listPageFiles(pages)) : pages[0];
  const extension = pdf ? ".pdf" : archive ? "-JPG.zip" : ".jpg";
  downloadCatalogFile(blob, filename + extension);
  const message = pdf ? "PDFを書き出しました。" : archive ? "JPGをZIPで書き出しました。" : "JPGを書き出しました。";
  return unavailable ? `${message} 画像を取得できなかった資料が${number.format(unavailable)}件あります。` : message;
}
