const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = fs.readFileSync(path.join(__dirname, "../web/wall-elevation-export.js"), "utf8");
const listCode = fs.readFileSync(path.join(__dirname, "../web/list-export.js"), "utf8");
const {wallElevationPageSize, wallElevationFit, wallElevationPDF, wallElevationNormalizeSettings,
  wallElevationPlacements, wallElevationListRows, savedListCSV, listPageFiles, zipListFiles} =
  vm.runInNewContext(code + "\n" + listCode + `\n({wallElevationPageSize, wallElevationFit, wallElevationPDF,
    wallElevationNormalizeSettings, wallElevationPlacements, wallElevationListRows,
    savedListCSV, listPageFiles, zipListFiles})`, {
    Blob, Intl, TextEncoder, Uint8Array, titleOf: work => work.title,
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
    dimensions: true, images: true, outlineOnly: false, customOutline: false, outlineColor: "#333333",
    numbering: false, numberScope: "wall", includeList: false, commonScale: true,
  });
  assert.deepEqual({...wallElevationNormalizeSettings({images: false, numberScope: "all", outlineColor: "red", dimensions: "false"})},
    {...defaults, images: false, numberScope: "all"});
});

test("placement numbers match list rows for repeat works and selected walls", async () => {
  const a = {id: "a", work: "1000", x: 20, y: 0};
  const b = {id: "b", work: "1000", x: 0, y: 5};
  const c = {id: "c", work: "2000", x: 0, y: 0};
  const walls = [{name: "北壁", items: [a,b,c]}, {name: "北壁", items: [{...b, id: "d"}]}];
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
