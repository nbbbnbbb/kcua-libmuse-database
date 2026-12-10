const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = fs.readFileSync(path.join(__dirname, "../web/wall-elevation-export.js"), "utf8");
const {wallElevationPageSize, wallElevationFit, wallElevationPDF} =
  vm.runInNewContext(code + "\n({wallElevationPageSize, wallElevationFit, wallElevationPDF})", {
    Blob, Intl, TextEncoder, Uint8Array,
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
