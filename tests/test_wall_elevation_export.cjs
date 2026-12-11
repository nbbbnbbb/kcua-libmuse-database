const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = fs.readFileSync(path.join(__dirname, "../web/wall-elevation-export.js"), "utf8");
const listCode = fs.readFileSync(path.join(__dirname, "../web/list-export.js"), "utf8");
const exhibitionCode = fs.readFileSync(path.join(__dirname, "../web/exhibition.js"), "utf8");
const {wallElevationPageSize, wallElevationFit, wallElevationPDF, wallElevationNormalizeSettings,
  wallElevationPlacements, wallElevationListRows, wallElevationNumberBox, wallInitializePositions,
  savedListCSV, listExportLayout, listPageFiles, zipListFiles} =
  vm.runInNewContext([listCode, exhibitionCode, code].join("\n") + `\n({wallElevationPageSize, wallElevationFit, wallElevationPDF,
    wallElevationNormalizeSettings, wallElevationPlacements, wallElevationListRows, wallElevationNumberBox,
    wallInitializePositions, savedListCSV, listExportLayout, listPageFiles, zipListFiles})`, {
    Blob, Intl, TextEncoder, Uint8Array, titleOf: work => work.title, artistOf: work => work.artist,
    dateOf: work => work.date_label, display: (value, fallback) => value || fallback,
  });

test("all wall pages can use one px/mm scale without cropping", () => {
  const walls = [{width: 4800, height: 2800}, {width: 1300, height: 2500}];
  const dimensions = walls.map(wallElevationPageSize);
  const common = Math.min(...walls.map((wall, i) => wallElevationFit(wall, ...dimensions[i]).scale));
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    const [pageWidth, pageHeight] = dimensions[i];
    const fit = wallElevationFit(wall, pageWidth, pageHeight, common);
    assert.equal(fit.scale, common);
    assert.equal(fit.w / wall.width, fit.h / wall.height);
    assert.ok(fit.x > 0 && fit.x + fit.w < pageWidth);
    assert.ok(fit.y > 0 && fit.y + fit.h < pageHeight);
  }
  assert.ok(wallElevationFit(walls[1], ...dimensions[1]).scale > common);
});

test("wall elevation PDF registers each portrait or landscape image as its own A4 page", async () => {
  const jpegMarker = new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], {type: "image/jpeg"});
  const pdf = wallElevationPDF([
    {jpeg: jpegMarker, width: 2036, height: 1440},
    {jpeg: jpegMarker, width: 1440, height: 2036},
  ]);
  const contents = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
  assert.equal(pdf.type, "application/pdf");
  assert.match(contents, /\/Count 2 \/Kids \[3 0 R 6 0 R\]/);
  assert.match(contents, /\/MediaBox \[0 0 841\.89 595\.28\]/);
  assert.match(contents, /\/MediaBox \[0 0 595\.28 841\.89\]/);
  const xref = Number(/startxref\n(\d+)/.exec(contents)[1]);
  assert.match(contents.slice(xref), /^xref\n0 9\n/);
  const offsets = contents.slice(xref).split("\n").slice(3, 11).map(line => Number(line.split(" ")[0]));
  for (const [i, offset] of offsets.entries()) assert.ok(contents.slice(offset).startsWith(`${i + 1} 0 obj`));
});

test("settings have safe defaults and retain valid saved options", () => {
  const defaults = wallElevationNormalizeSettings(null);
  assert.deepEqual({...defaults}, {
    dimensions: true, images: true, outlineOnly: false, wallColor: "#faf9f4",
    customFill: false, fillColor: "#efede6", customOutline: false, outlineColor: "#333333",
    numbering: false, numberScope: "wall", numberPosition: "middle-center", numberOffsetX: 0, numberOffsetY: 0,
    includeList: false, commonScale: true, pdfFont: "gothic",
    pdfListFields: defaults.pdfListFields,
  });
  assert.deepEqual(Array.from(defaults.pdfListFields), ["image", "placementNumber", "title", "id", "wallName", "artist", "date", "size"]);
  const saved = {images: false, numberScope: "all", customOutline: true, outlineColor: "#ff0000"};
  assert.deepEqual({...wallElevationNormalizeSettings(saved)}, {...defaults, ...saved});
  assert.deepEqual({...wallElevationNormalizeSettings({wallColor: "red", fillColor: "#abcdef",
    numberPosition: "constructor", numberOffsetX: 30001, numberOffsetY: -23})},
    {...defaults, fillColor: "#abcdef", numberOffsetY: -23});
});

test("PDF font and selected artwork fields are restored independently of other settings", () => {
  const options = wallElevationNormalizeSettings({pdfFont: "mincho", pdfListFields: ["remark", "title", "title", "invalid"]});
  assert.equal(options.pdfFont, "mincho");
  assert.deepEqual(Array.from(options.pdfListFields), ["title", "remark"]);
  const defaults = wallElevationNormalizeSettings({pdfFont: "unknown", pdfListFields: "title"});
  assert.equal(defaults.pdfFont, "gothic");
  assert.ok(defaults.pdfListFields.includes("image"));
});

test("only selected appendix details render, with long remarks continuing across pages", () => {
  const context = {measureText: text => ({width: text.length * 25})};
  const work = {id: "2000", title: "掛幅", artist: "作者名", date_label: "1900年", wallName: "北壁",
    placementNumber: 3, scopes: [], image: "/work.jpg", technique: "着色", remark: "備考の続き".repeat(440)};
  const layout = listExportLayout(context, "作品リスト", [work], {font: "Mincho", fields: ["placementNumber", "date", "technique", "remark"]});
  assert.equal(layout.font, "Mincho");
  assert.equal(layout.showImages, false);
  assert.ok(layout.pages.length > 1);
  const rows = layout.pages.flat();
  assert.deepEqual(Array.from(rows[0].title), ["No. 3"]);
  assert.ok(rows.every(row => row.top + row.height <= 1654 && !row.showImage));
  const details = rows.flatMap(row => row.details).join("");
  assert.match(details, /^1900年技法 着色備考 /);
  assert.ok(details.endsWith(work.remark));
  assert.doesNotMatch(details, /掛幅|作者名|北壁|資料番号|画像 /);
  const noImage = listExportLayout(context, "作品リスト", [work], {showImages: false, fields: ["image", "title"]});
  assert.equal(noImage.showImages, false);
  assert.deepEqual(Array.from(noImage.pages[0][0].title), ["掛幅"]);
});

test("number positions and wall-scale offsets stay inside even very small artwork rectangles", () => {
  const rect = {x: 100, y: 120, w: 90, h: 70};
  const box = (position, x, y, scale = .5) => ({...wallElevationNumberBox(rect, 25, 20, scale, {
    numberPosition: position, numberOffsetX: x, numberOffsetY: y,
  })});
  assert.deepEqual(box("middle-center", 0, 0), {x:132.5, y:145, w:25, h:20, fontScale:1});
  assert.deepEqual(box("top-left", 20, 40), {x:115, y:145, w:25, h:20, fontScale:1});
  assert.deepEqual(box("top-right", 30000, -15000), {x:160, y:125, w:25, h:20, fontScale:1});
  assert.deepEqual(box("bottom-left", -30000, 15000), {x:105, y:165, w:25, h:20, fontScale:1});
  const tiny = wallElevationNumberBox({...rect, w: .08, h: .14}, 48, 20, .08, {
    numberPosition: "bottom-right", numberOffsetX: 30000, numberOffsetY: 15000,
  });
  assert.ok(tiny.fontScale > 0 && tiny.fontScale < .01);
  assert.ok(tiny.x > rect.x && tiny.x + tiny.w < rect.x + .08);
  assert.ok(tiny.y > rect.y && tiny.y + tiny.h < rect.y + .14);
});

test("placement numbers match list rows for repeat works and selected walls", async () => {
  const a = {id: "a", work: "1000", x: 20, y: 0, w: 100, h: 100};
  const b = {id: "b", work: "1000", x: 0, y: 5, w: 100, h: 100};
  const c = {id: "c", work: "2000", x: 0, y: 0, w: 100, h: 100};
  const walls = [{name: "北壁", width: 120, height: 110, items: [a,b,c]},
    {name: "北壁", width: 120, height: 110, items: [{...b, id: "d"}]}];
  wallInitializePositions({walls}); // Coordinate-free saved plans are initialized by the editor.
  const grouped = wallElevationPlacements(walls, {numbering: true, numberScope: "wall"});
  assert.deepEqual(Array.from(grouped[0].placements, row => row.item.id), ["c", "b", "a"]);
  assert.deepEqual(Array.from(grouped[0].placements, row => row.placementNumber), [1, 2, 3]);
  assert.equal(grouped[1].placements[0].placementNumber, 1);
  assert.notEqual(grouped[0].name, grouped[1].name);
  assert.equal(walls[0].items[0], a);

  const numbered = wallElevationPlacements(walls, {numbering: true, numberScope: "all"});
  const works = new Map([["1000", {id: "1000", title: "掛幅"}]]);
  assert.deepEqual(Array.from(wallElevationListRows(numbered, works), row => row.placementNumber), [1,2,3,4]);
  const selected = wallElevationListRows([numbered[1]], works);
  const csv = await savedListCSV("展示案", selected).text();
  assert.match(csv, /"壁面","配置番号","資料番号"/);
  assert.match(csv, /"北壁（2面目）","4","1000","掛幅"/);
  const unnumbered = wallElevationListRows(wallElevationPlacements(walls, {numbering: false}), works);
  assert.doesNotMatch(await savedListCSV("展示案", unnumbered).text(), /配置番号/);
});

test("numbering follows wall and artwork rows from the top left, including staggered and mounted rectangles", async () => {
  const item = (work, x, y, h, mount) => ({work, x, y, w: 100, h, mount});
  const topLeft = {name: "上段左", x: 100, y: 80, height: 3000, items: [
    item("104", 800, 700, 75, {top: 20, bottom: 20, side: 0}),
    item("103", 90, 760, 80), item("102", 700, 100, 400), item("101", 100, 160, 800),
  ]};
  const topRight = {name: "上段右", x: 4300, y: 10, height: 1350, items: []};
  const bottomLeft = {name: "下段左", x: 0, y: 2000, height: 1400, items: [item("105", 30, 25, 100)]};
  const bottomRight = {name: "下段右", x: 4400, y: 1930, height: 1200, items: [item("106", 10, 40, 100)]};
  const walls = [bottomRight, topRight, bottomLeft, topLeft];
  const numbered = wallElevationPlacements(walls, {numbering: true, numberScope: "all"});
  assert.deepEqual(Array.from(numbered, ({wall}) => wall.name), ["上段左", "上段右", "下段左", "下段右"]);
  const rows = wallElevationListRows(numbered, new Map());
  assert.deepEqual(Array.from(rows, ({id}) => id), ["101", "102", "103", "104", "105", "106"]);
  assert.deepEqual(Array.from(rows, ({placementNumber}) => placementNumber), [1,2,3,4,5,6]);
  const selected = wallElevationListRows(numbered.filter(({wall}) => wall === bottomLeft), new Map());
  assert.match(await savedListCSV("展示案", selected).text(), /"下段左","5","105"/);

  const perWall = wallElevationListRows(wallElevationPlacements(walls, {numbering: true, numberScope: "wall"}), new Map());
  assert.deepEqual(Array.from(perWall, ({placementNumber}) => placementNumber), [1,2,3,4,1,1]);
  assert.equal(walls[0], bottomRight);
  assert.equal(topLeft.items[0].work, "104");
  assert.equal(wallElevationPlacements(walls, {numbering: false})[0].wall, bottomRight);
});

test("combined JPEG archive carries UTF-8 wall and artwork-list page names", async () => {
  const image = new Blob(["jpeg"]);
  const zip = await zipListFiles([...listPageFiles([image], "壁面図"), ...listPageFiles([image], "作品リスト")]);
  const bytes = Buffer.from(await zip.arrayBuffer());
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt16LE(end + 10), 2);
  let entry = bytes.readUInt32LE(end + 16);
  for (const name of ["壁面図-1.jpg", "作品リスト-1.jpg"]) {
    assert.equal(bytes.readUInt32LE(entry), 0x02014b50);
    assert.equal(bytes.readUInt16LE(entry + 8), 0x0800);
    const length = bytes.readUInt16LE(entry + 28);
    assert.equal(bytes.toString("utf8", entry + 46, entry + 46 + length), name);
    const local = bytes.readUInt32LE(entry + 42);
    assert.equal(bytes.readUInt16LE(local + 6), 0x0800);
    assert.equal(bytes.toString("ascii", local + 30 + length, local + 30 + length + image.size), "jpeg");
    entry += 46 + length;
  }
});
