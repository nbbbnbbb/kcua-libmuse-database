const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const web = (name) => readFileSync(path.join(__dirname, "..", "web", name), "utf8");
const eventSettings = web("chronology-settings.js");
const events = web("chronology.js");

const source = web("visit-timeline.js");
const definitions = source.slice(0, source.indexOf("const filters = wireVisitFilters"));

test("visitor timeline lays out every occupied period in chronological order and lists broad dates once", () => {
  const result = vm.runInNewContext(eventSettings + definitions + `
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
  works[12].phaseOne = works[18].phaseOne = [{}];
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
    scrollBy({left}) { this.scrollLeft += left; this.events.scroll(); },
  };
  const button = () => ({setAttribute() {}, addEventListener(type, callback) { this[type] = callback; }});
  const carousel = {append(...children) { this.children = children; }};
  const result = vm.runInNewContext(eventSettings + definitions + `
    view.work = works[8];
    makeGallery(works, "1910年の作品");
  `, {
    works,
    document: {querySelectorAll: () => []},
    chronologyEvents: [],
    el: (tag, text, className) => className === "timeline-carousel" ? carousel :
      className === "timeline-gallery" ? gallery : button(),
    matchMedia: () => ({matches: true}),
    nf: new Intl.NumberFormat("ja-JP"),
    tile: (work, options) => ({
      work, options, classList: {add: (name) => { if (name === "highlighted") gallery.highlighted = work; }},
    }),
  });
  assert.equal(result, carousel);
  const [previous, rail, next] = carousel.children;
  assert.equal(rail, gallery);
  assert.equal(gallery.highlighted, works[8]);
  assert.equal(gallery.children[0].work, works[8]);
  assert.equal(gallery.childElementCount, 5);
  const priorityIds = [8, 12, 18];
  assert.deepEqual(gallery.children.slice(0, 3).map(({work}) => work.id), priorityIds);
  gallery.events.scroll();
  assert.equal(gallery.childElementCount, 5);
  next.click();
  assert.equal(gallery.scrollLeft, gallery.clientWidth);
  assert.equal(gallery.childElementCount, 21);
  previous.click();
  assert.equal(gallery.scrollLeft, 0);
  assert.equal(previous.disabled, true);
  gallery.events.focusin({target: gallery.lastElementChild});
  assert.deepEqual(gallery.children.map(({work}) => work.id),
    [...priorityIds, ...works.map(({id}) => id).filter(id => !priorityIds.includes(id))]);
  assert.ok(gallery.children.every(({options}) => options.showDate && options.trim !== false));
});

test("visitor timeline reveals imageless works and compacts periods without any works", () => {
  const works = [
    {id: "photo", image: "photo.jpg", firstYear: 1910, lastYear: 1910},
    {id: "exact", firstYear: 1911, lastYear: 1911},
    {id: "range", firstYear: 1912, lastYear: 1930},
    {id: "exhibited-range", image: "exhibit.jpg", firstYear: 1913, lastYear: 1930, phaseOne: [{}]},
    {id: "imageless-period", firstYear: 1915, lastYear: 1915},
    {id: "photo-only-period", image: "other.jpg", firstYear: 1920, lastYear: 1920},
    {id: "undated", firstYear: null, lastYear: null},
  ];
  const {rendered, allWorks, linked} = vm.runInNewContext(eventSettings + events + definitions + `
    bounds = {min: 1910, max: 1930};
    const event = chronologyEvents.find(event => event.id === 58);
    const periods = groupTimeline(works, [event], 1930);
    const rendered = periods.map(period => renderSection(period, true).section);
    const allWorks = renderSection(periods[0], false).section;
    view.work = works[2];
    const linked = renderSection(periods[0], true).section;
    view.work = undefined;
    ({rendered, allWorks, linked});
  `, {
    works, nf: new Intl.NumberFormat("ja-JP"),
    el: (tag, textContent, className) => ({
      tag, textContent, className, children: [], attributes: {}, events: {},
      get childElementCount() { return this.children.length; },
      append(...children) { this.children.push(...children); },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, handler) { this.events[name] = handler; },
    }),
    tile: work => ({work, classList: {add(name) { this.highlight = name; }}}),
  });
  const gallery = section => section.children[1].children[0];
  const disclosure = section => gallery(section).children.find(node => node.className === "timeline-imageless");
  const cards = node => node.work ? [node] : node.children.flatMap(cards);
  const ids = node => cards(node).map(({work}) => work.id);
  const [mixed, imageless, photographed, eventOnly, empty, undated] = rendered;
  for (const section of [eventOnly, empty]) {
    assert.equal(section.className, "timeline-period is-empty");
    assert.equal(section.children[0].children.at(-1).className, "period-empty");
  }
  assert.equal(eventOnly.children[1].className, "period-history");
  assert.equal(empty.children.length, 1);
  assert.equal(imageless.className, "timeline-period");
  const [toggle, panel] = disclosure(mixed).children;
  assert.deepEqual(ids(mixed), ["exhibited-range", "photo"]);
  assert.equal(panel.hidden, true);
  assert.equal(toggle.attributes["aria-controls"], panel.id);
  assert.match(toggle.textContent, /（2点）$/);
  assert.equal(disclosure(photographed), undefined);

  toggle.events.click();
  assert.equal(panel.hidden, false);
  assert.equal(toggle.attributes["aria-expanded"], "true");
  assert.deepEqual(ids(mixed), ["exhibited-range", "photo", "exact", "range"]);
  assert.equal(disclosure(imageless).children[1].hidden, true);
  assert.equal(disclosure(undated).children[1].hidden, true);
  toggle.events.click();
  assert.equal(panel.hidden, true);
  assert.equal(toggle.attributes["aria-expanded"], "false");
  toggle.events.click();
  assert.deepEqual(ids(panel), ["exact", "range"]);

  for (const [section, id] of [[imageless, "imageless-period"], [undated, "undated"]]) {
    const [button, contents] = disclosure(section).children;
    button.events.click();
    assert.equal(contents.hidden, false);
    assert.deepEqual(ids(contents), [id]);
  }
  assert.equal(disclosure(allWorks), undefined);
  assert.deepEqual(ids(allWorks), ["exhibited-range", "photo", "exact", "range"]);
  assert.equal(cards(linked).find(({work}) => work.id === "range").classList.highlight, "highlighted");
  assert.equal(gallery(linked).children.find(node => node.tag === "details").open, true);
});

test("chronology keeps old event links and assigns every event a valid category, importance and source", () => {
  const verify = vm.runInNewContext(eventSettings + events + `
    JSON.stringify({
      count: chronologyEvents.length,
      unique: new Set(chronologyEvents.map((event) => event.id)).size,
      linked: chronologyEvents.find((event) => event.id === 18).title,
      valid: chronologyEvents.every((event, index) =>
        (!index || chronologyEvents[index - 1].year <= event.year) &&
        Object.hasOwn(chronologyTracks, event.track) && Object.hasOwn(chronologyImportance, event.importance) &&
        chronologySources[event.source]?.[1].startsWith("https://")),
    });
  `);
  const {count, unique, linked, valid} = JSON.parse(verify);
  assert.ok(count >= 90);
  assert.equal(unique, count);
  assert.equal(linked, "国画創作協会が結成");
  assert.equal(valid, true);
});

test("chronology settings filter events and prioritize major or linked events in the preview", () => {
  const result = vm.runInNewContext(eventSettings + `
    const settings = normalizeChronologySettings({
      enabled: true, categories: ["kyotoArt"], minimumImportance: 2, previewCount: 1,
    });
    const entries = [
      {id: 1, importance: 2, track: "kyotoArt"},
      {id: 2, importance: 1, track: "kyotoArt"},
      {id: 3, importance: 3, track: "kyotoArt"},
      {id: 4, importance: 3, track: "nihonga"},
    ];
    const visible = entries.filter((event) => showChronologyEvent(event, settings));
    const ids = (groups) => groups.map((group) => group.map((event) => event.id));
    JSON.stringify({
      preview: ids(chronologyPreview(visible, settings.previewCount)),
      linked: ids(chronologyPreview(visible, settings.previewCount, 1)),
      hidden: visibleChronologyTracks({...settings, enabled: false}),
      invalid: normalizeChronologySettings({...settings, previewCount: 99}),
    });
  `);
  assert.deepEqual(JSON.parse(result), {preview: [[3], [1]], linked: [[1], [3]], hidden: [], invalid: null});
});

test("visitor settings support legacy saved records and agree with the API validator", () => {
  const server = readFileSync(path.join(__dirname, "..", "server", "api", "visit-settings.js"), "utf8");
  // The pure validation functions below need no database packages or credentials.
  const definitions = server.slice(server.indexOf("const timelineEventCategories"), server.indexOf("export function visitSettingsAPI"))
    .replace("export function", "function");
  const normalizeServer = vm.runInNewContext(definitions + "\nnormalizeVisitSettings");
  const normalizeBrowser = vm.runInNewContext(eventSettings + web("visit-config.js") + "\nnormalizeVisitSettings");
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const bundled = JSON.parse(web("visit-config.json")).settings;
  const {timelineEvents, timelineStep, headerTextScale, timelineTitleScale, timelineInfoScale, timelineYearScale,
    timelineExhibitBorderColor, timelineExhibitBorderWidth, ...legacy} = bundled;
  assert.deepEqual(plain(normalizeServer(legacy)), legacy);
  assert.deepEqual(plain(normalizeBrowser(legacy)), bundled);
  for (const settings of [bundled, {
    ...bundled, timelineStep: 10,
    headerTextScale: 75, timelineTitleScale: 150, timelineInfoScale: 113, timelineYearScale: 97,
    timelineEvents: {...timelineEvents, enabled: false, categories: ["art", "kyotoArt"], previewCount: 1},
  }, {
    ...bundled, timelineEvents: {...timelineEvents, categories: [], minimumImportance: 3, previewCount: 4},
  }]) {
    assert.deepEqual(plain(normalizeServer(settings)), plain(normalizeBrowser(settings)));
  }
  for (const invalid of [null, {...timelineEvents, categories: ["unknown"]}, {...timelineEvents, minimumImportance: "3"}]) {
    assert.equal(normalizeBrowser({...bundled, timelineEvents: invalid}), null);
    assert.equal(normalizeServer({...bundled, timelineEvents: invalid}), null);
  }
  for (const invalid of [2, "5", null]) {
    assert.equal(normalizeBrowser({...bundled, timelineStep: invalid}), null);
    assert.equal(normalizeServer({...bundled, timelineStep: invalid}), null);
  }
  const typographyFields = ["headerTextScale", "timelineTitleScale", "timelineInfoScale", "timelineYearScale"];
  for (const field of typographyFields) {
    for (const invalid of [74, 151, 100.5, "115", null]) {
      assert.equal(normalizeBrowser({...bundled, [field]: invalid}), null);
      assert.equal(normalizeServer({...bundled, [field]: invalid}), null);
    }
  }
  for (const normalize of [normalizeBrowser, normalizeServer]) {
    const custom = normalize({...bundled, timelineExhibitBorderColor: "#12ABef", timelineExhibitBorderWidth: 10});
    assert.equal(custom.timelineExhibitBorderColor, "#12abef");
    assert.equal(custom.timelineExhibitBorderWidth, 10);
    assert.equal(normalize({...bundled, timelineExhibitBorderWidth: 1}).timelineExhibitBorderWidth, 1);
    for (const invalid of ["gold", "#abc", "#123456; color: red", null]) {
      assert.equal(normalize({...bundled, timelineExhibitBorderColor: invalid}), null);
    }
    for (const invalid of [0, 11, 1.5, "2", null]) {
      assert.equal(normalize({...bundled, timelineExhibitBorderWidth: invalid}), null);
    }
  }
});
