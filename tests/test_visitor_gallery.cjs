const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const web = (name) => readFileSync(path.join(__dirname, "..", "web", name), "utf8");

test("visitor gallery fills a 4K row with portrait works and keeps a short last row at the target height", () => {
  const source = web("visit-shared.js");
  const layout = source.slice(source.indexOf("function galleryRows("), source.indexOf("async function loadVisitChecklist("));
  const width = 3760;
  const works = Array.from({length: 30}, (_, id) => ({id, ratio: 0.65}));
  const settings = {gap: 5, density: 100};
  const rows = vm.runInNewContext(layout + "\ngalleryRows(works, width, settings);",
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

test("visitor material and tag filters combine and restrict the first phase to exhibited studies", () => {
  const prepare = (kind, tag, phaseOne, image = true) => ({
    kinds: [kind], tags: new Map(tag.map(value => [value, value])), phaseOne: phaseOne ? [{}] : undefined,
    image, search: "雪舟 動物",
  });
  const works = [
    prepare("模本", ["動物", "水墨"], true), prepare("絵手本", ["動物"], false),
    prepare("卒業制作", ["動物", "水墨"], true), prepare("日本・東洋画", [], true, false),
  ];
  const filter = vm.runInNewContext(web("visit-filters.js") + "\nfilterVisitWorks",
    {canon: value => value.normalize("NFKC").trim().toLowerCase()});
  const settings = {query: "雪舟", kind: "第1期の絵手本・模本", images: true, tags: ["動物", "水墨"]};
  assert.deepEqual([...filter(works, settings)], [works[0]]);
  assert.deepEqual([...filter(works, {...settings, kind: "絵手本・模本", tags: ["動物"]})], works.slice(0, 2));
  assert.deepEqual([...filter(works, {...settings, kind: "その他", images: false, tags: []})], [works[3]]);
});
