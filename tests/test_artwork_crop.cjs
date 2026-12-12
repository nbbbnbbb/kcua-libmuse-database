const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const web = (name) => readFileSync(path.join(__dirname, "..", "web", name), "utf8");
const cropSource = web("artwork-crop.js");

function picture(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  }
  return {data, width, height};
}

function testCrop(getImageData) {
  const document = {createElement: () => ({getContext: () => ({drawImage() {}, getImageData})})};
  return vm.runInNewContext(cropSource + "\nArtworkCrop;", {document});
}

test("asymmetric near-white and transparent scan borders are removed with isolated dust ignored", () => {
  const crop = testCrop();
  const image = picture(100, 80, (x, y) => {
    if (x === 3 && y === 7) return [40, 40, 40, 255];
    if (x >= 18 && x < 93 && y >= 5 && y < 68) return [215, 182, 117, 255];
    return (y >= 68 ? [0, 0, 0, 0] : [248, 249, 248, 255]);
  });
  assert.deepEqual(Array.from(crop.scan(image.data, image.width, image.height)), [18, 5, 93, 68]);
});

test("full-frame artwork and a blank near-white image retain their entire bounds", () => {
  const crop = testCrop();
  for (const color of [[242, 237, 220, 255], [250, 250, 250, 255]]) {
    const image = picture(80, 100, () => color);
    assert.deepEqual(Array.from(crop.scan(image.data, image.width, image.height)), [0, 0, 80, 100]);
  }
});

test("pixel inspection refines catalog padding and falls back when the image cannot be inspected", () => {
  const sample = picture(100, 100, (x) => x >= 25 && x < 73 ? [190, 40, 40, 255] : [255, 255, 255, 255]);
  const image = {naturalWidth: 100, naturalHeight: 100, src: "/sample.jpg", crossOrigin: ""};
  const work = {pixels: [100, 100], image_bounds: [22, 0, 76, 100]};
  assert.deepEqual(Array.from(testCrop(() => sample).bounds(work, image)), [25, 0, 73, 100]);
  const blocked = testCrop(() => { throw new Error("canvas blocked"); });
  assert.deepEqual(Array.from(blocked.bounds(work, image)), work.image_bounds);
  assert.deepEqual(Array.from(blocked.bounds({...work, pixels: [90, 90]}, image)), [0, 0, 100, 100]);
  const resized = testCrop(() => sample).properties(100, 100, [25, 0, 75, 100]);
  assert.equal(resized["--crop-ratio"], .5);
  assert.equal(resized["--image-width"], "200%");
  assert.equal(resized["--image-left"], "-50%");
});

test("the visitor timeline, visitor gallery and standard catalog load the common clipping stylesheet and script", () => {
  for (const filename of ["visit-timeline.html", "visit.html", "index.html"]) {
    const html = web(filename);
    assert.match(html, /href="\.\/artwork-crop\.css(?:\?[^"]*)?"/);
    assert.match(html, /src="\.\/artwork-crop\.js(?:\?[^"]*)?" defer/);
    assert.ok(html.indexOf("artwork-crop.js") < html.indexOf(filename === "index.html" ? "./app.js" : "./visit-shared.js"));
  }
  assert.match(web("artwork-crop.css"), /\.artwork-crop\s*\{[^}]*overflow:\s*hidden/);
});

test("standard image markup crops previews by default and retains the explicit original-image option", () => {
  const file = web("app.js");
  const markup = file.slice(file.indexOf("const cropBounds"), file.indexOf("function imageStatus("));
  const render = vm.runInNewContext(cropSource + "\n" + markup + "\nimageMarkup;", {escape: String});
  const work = {id: "123", image: "/sample.jpg"};
  assert.match(render(work), /class="artwork-window"[^>]*><span class="artwork-crop"><img crossorigin="anonymous"/);
  assert.match(render(work, true, true), /<img [^>]+loading="eager"/);
  assert.doesNotMatch(render(work, true, true), /artwork-crop/);
  const folder = render(work, false, false, true);
  assert.match(folder, /data-folder-src="\/sample\.jpg"/);
  assert.doesNotMatch(folder, /\ssrc=/);
  assert.match(web("gallery-display.js"), /gallery-folder-image">\$\{imageMarkup\(/);
  assert.match(web("exhibition-history.js"), /art\.innerHTML = imageMarkup\(catalogWork\)/);
});

test("visitor thumbnails and enlarged details use clipping with or without catalog bounds", () => {
  function createElement(tag) {
    return {
      tag,
      children: [],
      dataset: {},
      attributes: {},
      events: {},
      classList: {add() {}, toggle() {}},
      style: {setProperty() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      showModal() { this.open = true; },
      close() { this.open = false; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, handler) { this.events[name] = handler; },
    };
  }
  const detailBody = createElement("div");
  const dialog = createElement("dialog");
  const document = {createElement, querySelector: (selector) => selector === "#detail-body" ? detailBody : dialog};
  const visitor = (supports) => vm.runInNewContext(cropSource + "\n" + web("visit-shared.js") + "\n({tile, details});",
    {document, CSS: {supports: () => supports}, location: {origin: "https://example.org"}});
  const {tile, details} = visitor(true);
  const work = {id: "123", image: "/sample.jpg", kinds: []};
  const media = tile(work).children[0];
  assert.equal(media.children[0].className, "artwork-window");
  assert.equal(media.children[0].children[0].children[0].crossOrigin, "anonymous");
  details(work);
  const enlarged = detailBody.children[1];
  assert.equal(enlarged.children[0].className, "artwork-window");
  assert.equal(enlarged.tag, "button");
  assert.equal(enlarged.attributes["aria-label"], "画像を閉じる");
  assert.equal(dialog.open, true);
  enlarged.events.click();
  assert.equal(dialog.open, false);
  assert.equal(tile(work, {trim: false}).children[0].children[0].tag, "img");

  const legacy = visitor(false);
  assert.equal(legacy.tile(work).children[0].children[0].tag, "img");
  legacy.details(work);
  assert.equal(detailBody.children[1].children[0].tag, "img");
});
