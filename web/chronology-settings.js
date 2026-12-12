"use strict";

const chronologyTracks = {
  university: "大学・資料館",
  kyotoArt: "京都画壇",
  nihonga: "日本画（全国）",
  art: "美術・博覧会",
  society: "京都・社会",
};
const chronologyImportance = {1: "詳細", 2: "関連", 3: "主要"};
const chronologyThresholds = {1: "すべて", 2: "主要・関連", 3: "主要のみ"};
const defaultChronologySettings = Object.freeze({
  enabled: true,
  categories: Object.freeze(Object.keys(chronologyTracks)),
  minimumImportance: 1,
  previewCount: 3,
});

function normalizeChronologySettings(value) {
  if (!value || typeof value.enabled !== "boolean" ||
      !Array.isArray(value.categories) || value.categories.length > defaultChronologySettings.categories.length ||
      !value.categories.every((category) => defaultChronologySettings.categories.includes(category)) ||
      ![1, 2, 3].includes(value.minimumImportance) || ![1, 2, 3, 4].includes(value.previewCount)) return null;
  return {
    enabled: value.enabled,
    categories: defaultChronologySettings.categories.filter((category) => value.categories.includes(category)),
    minimumImportance: value.minimumImportance,
    previewCount: value.previewCount,
  };
}

function visibleChronologyTracks(settings) {
  return settings.enabled ? settings.categories : [];
}

function showChronologyEvent(event, settings) {
  return settings.enabled && settings.categories.includes(event.track) && event.importance >= settings.minimumImportance;
}

function chronologyPreview(events, count, selected) {
  const featured = new Set([...events].sort((a, b) =>
    Number(b.id === selected) - Number(a.id === selected) || b.importance - a.importance).slice(0, count));
  return [events.filter((event) => featured.has(event)), events.filter((event) => !featured.has(event))];
}

function chronologyFields({categories = defaultChronologySettings.categories, minimum = 1, full = true} = {}) {
  return `${full ? '<label class="chronology-toggle"><input type="checkbox" name="eventEnabled" checked>出来事を表示する</label>' : ""}
    <div class="chronology-selects">
      <label>重要度<select name="eventMinimum">${Object.entries(chronologyThresholds)
        .filter(([level]) => Number(level) >= minimum).map(([level, label]) => `<option value="${level}">${label}</option>`).join("")}</select></label>
      ${full ? `<label>はじめに表示する件数<select name="eventPreviewCount">${[1, 2, 3, 4]
        .map((count) => `<option value="${count}">${count}件</option>`).join("")}</select></label>` : ""}
    </div>
    <fieldset class="chronology-categories"><legend>カテゴリ</legend>
      ${categories.map((key) => `<label class="chronology-toggle"><input type="checkbox" name="eventCategory" value="${key}" checked>${chronologyTracks[key]}</label>`).join("")}
    </fieldset>`;
}

function readChronologyFields(container) {
  return normalizeChronologySettings({
    enabled: container.querySelector('[name="eventEnabled"]').checked,
    categories: [...container.querySelectorAll('[name="eventCategory"]:checked')].map((input) => input.value),
    minimumImportance: Number(container.querySelector('[name="eventMinimum"]').value),
    previewCount: Number(container.querySelector('[name="eventPreviewCount"]').value),
  });
}

function fillChronologyFields(container, settings) {
  container.querySelector('[name="eventEnabled"]').checked = settings.enabled;
  for (const input of container.querySelectorAll('[name="eventCategory"]')) {
    input.checked = settings.categories.includes(input.value);
  }
  container.querySelector('[name="eventMinimum"]').value = settings.minimumImportance;
  container.querySelector('[name="eventPreviewCount"]').value = settings.previewCount;
}
