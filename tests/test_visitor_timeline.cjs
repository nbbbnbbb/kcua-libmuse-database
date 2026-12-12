const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "..", "web", "visit-timeline.js"), "utf8");
const definitions = source.slice(0, source.indexOf('$("#previous").addEventListener'));

test("visitor timeline lays out every occupied period in chronological order and lists broad dates once", () => {
  const result = vm.runInNewContext(definitions + `
    bounds = {min: 1201, max: 2024};
    const entries = groupTimeline([
      {id: "late", firstYear: 1912, lastYear: 1912},
      {id: "wide", firstYear: 1201, lastYear: 1300},
      {id: "missing", firstYear: null, lastYear: null},
      {id: "early", firstYear: 1907, lastYear: 1907},
    ], [{year: 1654}], 1701);
    JSON.stringify(entries.map(({from, exact, ranges, events}) => [
      from, exact.map((work) => work.id), ranges.map((work) => work.id), events.map((event) => event.year),
    ]));
  `, {document: {querySelectorAll: () => []}, chronologyEvents: []});
  assert.deepEqual(JSON.parse(result), [
    [1201, [], ["wide"], []],
    [1650, [], [], [1654]],
    [1700, [], [], []],
    [1905, ["early"], [], []],
    [1910, ["late"], [], []],
    [null, ["missing"], [], []],
  ]);
});

test("visitor timeline appends shared artwork tiles in order as the row is scrolled or reached by keyboard", () => {
  const works = Array.from({length: 26}, (_, id) => ({id}));
  const gallery = {
    children: [],
    events: {},
    scrollLeft: 0,
    clientWidth: 100,
    get childElementCount() { return this.children.length; },
    get lastElementChild() { return this.children.at(-1); },
    get scrollWidth() { return this.children.length * 40; },
    setAttribute() {},
    append(card) { this.children.push(card); },
    addEventListener(type, callback) { this.events[type] = callback; },
  };
  const result = vm.runInNewContext(definitions + `
    view.work = works[8];
    makeGallery(works, "1910年の作品");
  `, {
    works,
    document: {querySelectorAll: () => []},
    chronologyEvents: [],
    el: () => gallery,
    nf: new Intl.NumberFormat("ja-JP"),
    tile: (work, options) => ({
      work, options, classList: {add: (name) => { if (name === "highlighted") gallery.highlighted = work; }},
    }),
  });
  assert.equal(result, gallery);
  assert.equal(gallery.highlighted, works[8]);
  assert.equal(gallery.children[0].work, works[8]);
  assert.equal(gallery.childElementCount, 5);
  gallery.events.scroll();
  assert.equal(gallery.childElementCount, 5);
  gallery.scrollLeft = 60;
  gallery.events.scroll();
  assert.equal(gallery.childElementCount, 21);
  gallery.events.focusin({target: gallery.lastElementChild});
  assert.deepEqual(gallery.children.map(({work}) => work.id), [8, ...works.map(({id}) => id).filter((id) => id !== 8)]);
  assert.ok(gallery.children.every(({options}) => options.showDate && options.trim !== false));
});
