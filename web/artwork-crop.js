"use strict";

// The artwork preview and enlarged viewer use the same pixel bounds.
const ArtworkCrop = (() => {
  const cache = new Map();

  function recorded(work, width = work?.pixels?.[0], height = work?.pixels?.[1]) {
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        work?.pixels?.[0] !== width || work.pixels[1] !== height ||
        work.image_bounds?.length !== 4) return null;
    const [left, top, right, bottom] = work.image_bounds;
    return [left, top, right, bottom].every(Number.isInteger) &&
      left >= 0 && top >= 0 && right <= width && bottom <= height &&
      right - left >= 4 && bottom - top >= 4 ? work.image_bounds : null;
  }

  function extent(counts, span) {
    const threshold = Math.max(2, Math.ceil(span * .012));
    const limit = Math.floor(counts.length * .48);
    function padding(reverse) {
      const count = (index) => counts[reverse ? counts.length - index - 1 : index];
      for (let edge = 0; edge < limit; edge++) {
        if (count(edge) >= threshold && count(edge + 1) >= threshold) return edge >= 3 ? edge : 0;
      }
      return 0;
    }
    const start = padding(false), end = counts.length - padding(true);
    return end - start >= Math.max(6, counts.length * .08) ? [start, end] : [0, counts.length];
  }

  function scan(data, width, height) {
    const columns = new Uint32Array(width), rows = new Uint32Array(height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const darkest = Math.min(data[i], data[i + 1], data[i + 2]);
        // Evaluate partly transparent pixels as if the image were on white paper.
        if ((255 - darkest) * data[i + 3] <= 12 * 255) continue;
        columns[x]++;
        rows[y]++;
      }
    }
    const [left, right] = extent(columns, height);
    const [top, bottom] = extent(rows, width);
    return [left, top, right, bottom];
  }

  function bounds(work, image) {
    const width = image.naturalWidth, height = image.naturalHeight;
    const full = [0, 0, width, height];
    const base = recorded(work, width, height) || full;
    if (!width || !height || /\.(gif|webp)(?:$|[&#?])/i.test(image.src)) return base;
    const key = `${image.currentSrc || image.src}:${width}:${height}`;
    if (!cache.has(key)) {
      try {
        const scale = Math.min(1, 600 / Math.max(width, height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d", {willReadFrequently: true});
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const sample = context.getImageData(0, 0, canvas.width, canvas.height);
        const [left, top, right, bottom] = scan(sample.data, sample.width, sample.height);
        cache.set(key, [Math.round(left * width / sample.width), Math.round(top * height / sample.height),
          Math.round(right * width / sample.width), Math.round(bottom * height / sample.height)]);
      } catch {
        if (!image.crossOrigin) cache.set(key, full);
      }
    }
    const detected = cache.get(key);
    if (!detected) return base;
    const combined = [Math.max(base[0], detected[0]), Math.max(base[1], detected[1]),
      Math.min(base[2], detected[2]), Math.min(base[3], detected[3])];
    return combined[2] - combined[0] >= 4 && combined[3] - combined[1] >= 4 ? combined : base;
  }

  function properties(width, height, [left, top, right, bottom]) {
    const croppedWidth = right - left, croppedHeight = bottom - top;
    return {
      "--crop-ratio": croppedWidth / croppedHeight,
      "--image-width": `${100 * width / croppedWidth}%`,
      "--image-height": `${100 * height / croppedHeight}%`,
      "--image-left": `${-100 * left / croppedWidth}%`,
      "--image-top": `${-100 * top / croppedHeight}%`,
    };
  }

  function updateFrame(image, work) {
    const frame = image.closest(".artwork-window");
    if (!frame || !image.naturalWidth || !image.naturalHeight) return;
    const width = image.naturalWidth, height = image.naturalHeight;
    const crop = bounds(work, image);
    for (const [name, value] of Object.entries(properties(width, height, crop))) frame.style.setProperty(name, value);
    frame.dataset.cropped = String(crop[0] > 0 || crop[1] > 0 || crop[2] < width || crop[3] < height);
  }

  function retryWithoutCors(image) {
    if (image.crossOrigin !== "anonymous") return false;
    image.removeAttribute("crossorigin");
    return true;
  }

  return {recorded, scan, bounds, properties, updateFrame, retryWithoutCors};
})();
