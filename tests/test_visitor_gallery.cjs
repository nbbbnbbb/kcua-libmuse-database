const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("visitor gallery fills a 4K row with portrait works and keeps a short last row at the target height", () => {
  const source = readFileSync(path.join(__dirname, "..", "web", "visit.js"), "utf8");
  const layout = source.slice(source.indexOf("function galleryRows("), source.indexOf("function motionState("));
  const width = 3760;
  const works = Array.from({length: 30}, (_, id) => ({id, ratio: 0.65}));
  const settings = {gap: 5, density: 100};
  const rows = vm.runInNewContext(layout + "\ngalleryRows(works, width);",
    {works, width, settings, artworkRatio: (work) => work.ratio});

  assert.equal(rows.length, 2);
  const [first, last] = rows;
  assert.ok(first.row.length > 9);
  const usedWidth = first.row.reduce((sum, work) => sum + work.ratio * first.height, 0)
    + settings.gap * (first.row.length - 1);
  assert.ok(Math.abs(usedWidth - width) < 0.01);
  assert.equal(last.height, 242);
  assert.deepEqual([...first.row, ...last.row], works);
});
