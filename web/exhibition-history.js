"use strict";
let historyData;
let historyByWork;
let historyRequest;
let historyLimit = 12;
let historyOptionsReady = false;

function loadExhibitionHistory() {
  if (!historyRequest) historyRequest = Promise.all([
    fetchJSON("./exhibition-history.json"),
    fetchJSON("./exhibition-2026-keichouen-phase-1.json"),
  ]).then(([data, checklist]) => {
    const works = Array.from(new Map(checklist.works.map((work) => [work.id, work])).values());
    const event = {
      date: checklist.date, fy: 2026, title: checklist.title + " " + checklist.phase,
      dates: checklist.date.replaceAll("-", "/") + " ～ " + checklist.end.replaceAll("-", "/"),
      visitPage: "./visit-exhibition.html", works,
    };
    data.exhibitions = [event, ...data.exhibitions].sort((a, b) => b.date.localeCompare(a.date));
    const index = new Map();
    const today = new Intl.DateTimeFormat("sv-SE", {year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Tokyo"}).format(new Date());
    for (const event of data.exhibitions) for (const work of event.works) {
      if (event.date > today) continue; // announced, not yet an exhibition history
      if (!work.id) continue;
      if (!index.has(work.id)) index.set(work.id, new Set());
      index.get(work.id).add(event);
    }
    historyByWork = index;
    historyData = data;
    return data;
  }).catch((error) => {
    historyRequest = null;
    throw error;
  });
  return historyRequest;
}

function historyNode(tag, value, cls) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (cls) node.className = cls;
  return node;
}

function historySource(event, label) {
  const a = historyNode("a", label);
  a.href = event.visitPage || "https://libmuse.kcua.ac.jp" + (event.checklist || event.path);
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function updateWorkExhibitionHistory(id, field) {
  const workId = String(id);
  loadExhibitionHistory().then(() => {
    if (!field.isConnected) return;
    const events = historyByWork.get(workId);
    if (!events?.size) {
      field.textContent = "収録済みの出品表には一致する記録がありません。";
      return;
    }
    const ul = historyNode("ul");
    for (const event of events) {
      const li = historyNode("li");
      li.append(historySource(event, event.fy + "年度　" + event.title));
      ul.append(li);
    }
    field.replaceChildren(ul);
  }).catch(() => {
    if (field.isConnected) field.textContent = "出品履歴を読み込めませんでした。";
  });
}

function displayHistoryRows() {
  if (!historyData) return;
  const year = $("#historyYear").value;
  const q = normalized($("#historySearch").value);
  const events = historyData.exhibitions.filter((event) =>
    (!year || String(event.fy) === year) &&
    (!q || normalized([event.title, event.fy, ...event.works.map((w) => [w.title,w.artist,w.id,w.wall].join(" "))].join(" ")).includes(q))
  );
  $("#historyResult").textContent = events.length ? events.length + "件の展示記録" : "該当する展覧会はありません。";
  const list = $("#historyRows");
  list.replaceChildren();
  for (const event of events.slice(0,historyLimit)) {
    const row = historyNode("article", "", "history-row");
    const info = historyNode("header");
    const y = historyNode("span", event.fy + "年度", "history-year");
    const title = historyNode("h3", event.title);
    const date = historyNode("p", event.dates, "hint");
    const source = event.visitPage ? "第1期の出品一覧 ↗" : event.partial ? "資料館の主な展示作品 ↗" : "資料館の出品表 ↗";
    info.append(y, title, date, historySource(event, source));
    const rail = historyNode("ul", "", "history-rail");
    rail.tabIndex = 0;
    rail.setAttribute("aria-label", event.title + "の出品作品");
    for (const entry of event.works) {
      const catalogWork = entry.id && visibleWork(entry.id);
      const li = historyNode("li");
      const card = historyNode(catalogWork ? "button" : "div", "", "history-card");
      if (catalogWork) {
        card.type = "button";
        card.dataset.detail = catalogWork.id;
        card.setAttribute("aria-label", entry.title + "の資料詳細");
      }
      const art = historyNode("span", "", "history-art");
      if (catalogWork?.image) {
        const im = document.createElement("img");
        im.src = catalogWork.image;
        im.alt = "";
        im.loading = "lazy";
        im.decoding = "async";
        im.addEventListener("error", () => art.replaceChildren(historyNode("span","画像を表示できません")), {once:true});
        art.append(im);
      } else {
        art.append(historyNode("span", catalogWork ? "画像なし" : "目録と未照合"));
      }
      card.append(art, historyNode("strong", entry.title), historyNode("span", [entry.artist,entry.year,entry.wall].filter(Boolean).join("　"),"history-meta"));
      li.append(card);
      rail.append(li);
    }
    row.append(info,rail);
    list.append(row);
  }
  $("#historyMore").hidden = events.length <= historyLimit;
}

function renderExhibitionHistory() {
  if (!historyData) $("#historyResult").textContent = "出品履歴を読み込み中…";
  loadExhibitionHistory().then((data) => {
    if (!historyOptionsReady) {
      historyOptionsReady = true;
      for (const year of [...new Set(data.exhibitions.map((x) => x.fy))]) {
        const option = historyNode("option", year + "年度");
        option.value = year;
        $("#historyYear").append(option);
      }
    }
    $("#historyCoverage").textContent = data.exhibitions.length + "件の展示記録を収録。公開出品表と主な展示作品を掲載しています。画像は既存の目録から表示します。";
    displayHistoryRows();
    if (data.exhibitions.some(e => e.works.some(w => w.quarantine))) Promise.resolve(loadQuarantine()).then(() => {
      if (state.route === "history") displayHistoryRows();
    });
  }).catch(() => {
    $("#historyResult").textContent = "出品履歴を読み込めませんでした。もう一度タブを開いてください。";
  });
}

function bindExhibitionHistory() {
  $("#historyYear").addEventListener("change", () => {historyLimit = 12; displayHistoryRows();});
  $("#historySearch").addEventListener("input", () => {historyLimit = 12; displayHistoryRows();});
  $("#historyMore").addEventListener("click", () => {historyLimit += 12; displayHistoryRows();});
}

function galleryNeedsExhibitionHistory() {
  return $("#exhibitedOnly").checked || $("#sort").value.startsWith("exhibit-");
}

function ensureGalleryHistoryFilter() {
  const status = $("#exhibitedStatus");
  $("#galleryGrid").replaceChildren();
  status.textContent = "出品履歴を読み込み中…";
  loadExhibitionHistory().then(() => {
    if (galleryRoutes.includes(state.route) && galleryNeedsExhibitionHistory()) renderGallery();
  }).catch(() => {
    if (galleryRoutes.includes(state.route) && galleryNeedsExhibitionHistory()) {
      status.textContent = "出品履歴を読み込めません。条件を選び直すと再試行できます。";
    }
  });
}
