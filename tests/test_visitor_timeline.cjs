const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("visitor timeline lays out every occupied period in chronological order and lists broad dates once", () => {
  const source = readFileSync(path.join(__dirname, "..", "web", "visit-timeline.js"), "utf8");
  const definitions = source.slice(0, source.indexOf('$("#previous").addEventListener'));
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
