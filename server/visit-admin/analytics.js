"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const form = $("filters");
  const fields = form.elements;
  const pageNames = {timeline: "年表で見る", gallery: "絵を見る", exhibition: "第1期の出品作品"};
  const actions = {view: "画面閲覧", work: "資料を開く", close: "資料を閉じる", nav: "画面切替",
    kind: "資料種別の切替", tag: "タグで絞り込み", search: "検索の実行", images: "画像あり条件",
    reset: "絞り込みを解除", year: "年表の年代移動", history: "年表の出来事", control: "表示・その他の操作",
    scroll: "スクロール", tap: "位置のみのクリック・タップ", detect: "ブラウザーの自動検出"};
  const controls = {finder: "検索欄", tags: "タグ一覧", more: "さらに見る", motion: "ギャラリーの流れ", fullscreen: "全画面の切替",
    retry: "読み込み直す", "carousel-prev": "作品列を左へ", "carousel-next": "作品列を右へ", imageless: "画像のない資料",
    range: "制作年代に幅のある作品", "history-more": "ほかの出来事", museum: "資料館サイトを開く",
    "exhibit-info": "展覧会の公式案内を開く", "history-source": "出来事の出典を開く"};
  const weekdays = ["月", "火", "水", "木", "金", "土", "日"];
  const count = value => new Intl.NumberFormat("ja-JP").format(value ?? 0);
  const timeFormat = new Intl.DateTimeFormat("ja-JP", {timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"});
  const formatTime = value => timeFormat.format(new Date(value));
  const day = 86400000;
  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const fromToday = days => new Date(Date.parse(`${today()}T00:00:00Z`) - days * day).toISOString().slice(0, 10);
  const advanced = new URLSearchParams();
  let cursors = [null], currentRequest, nextCursor, result = null;
  let sessionPage = 1, selectedSession, sessionRequest, sessionCursors = [null], sessionNext;
  const sessionPageSize = 12;
  const browserLabel = device => `ブラウザー ${device.slice(0, 8).toUpperCase()}`;
  const networkLabel = network => `接続元 ${network.slice(0, 8).toUpperCase()}`;
  const deviceLabel = item => item.station ? `端末${item.station}` : item.device ? browserLabel(item.device) : "端末不明";

  function el(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function button(label, onClick, className) {
    const node = el("button", label, className);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function dateRange(days) {
    for (const input of [fields.start, fields.end]) {
      input.min = fromToday(90);
      input.max = today();
    }
    fields.start.value = fromToday(days - 1);
    fields.end.value = today();
  }

  function setFilter(key, value) {
    if (value) advanced.set(key, value);
    else advanced.delete(key);
    refresh();
  }

  function showActiveFilters() {
    const host = $("active-filters");
    const values = [];
    if (advanced.has("device")) values.push(["device", browserLabel(advanced.get("device"))]);
    if (advanced.has("network")) values.push(["network", networkLabel(advanced.get("network"))]);
    if (advanced.has("slot")) {
      const [weekday, hour] = advanced.get("slot").split(":").map(Number);
      values.push(["slot", `${weekdays[weekday - 1]}曜日 ${hour}時台`]);
    }
    if (advanced.has("position")) {
      const [x, y] = advanced.get("position").split(":").map(Number);
      values.push(["position", `画面位置 ${x + 1}列・${y + 1}行`]);
    }
    host.replaceChildren(...values.map(([key, label]) => {
      const chip = button(`${label} ×`, () => setFilter(key, null));
      chip.setAttribute("aria-label", `${label}の絞り込みを解除`);
      return chip;
    }));
    host.hidden = values.length === 0;
  }

  function status(message, error = false) {
    $("report-status").textContent = message;
    $("report-status").toggleAttribute("data-error", error);
  }

  async function read(params, signal) {
    const response = await fetch(`/visit-admin?${params}`, {credentials: "same-origin", signal});
    if (response.status === 401) {
      location.assign("/visit-admin?view=analytics");
      throw Error("再ログインしてください。");
    }
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "アクセスログを取得できませんでした。");
    return data;
  }

  async function load(cursor) {
    currentRequest?.abort();
    const controller = new AbortController();
    currentRequest = controller;
    status("読み込んでいます…");
    $("report-results").setAttribute("aria-busy", "true");
    $("prev").disabled = $("next").disabled = $("session-prev").disabled = $("session-next").disabled = true;
    const params = new URLSearchParams(new FormData(form));
    for (const [key, value] of advanced) params.set(key, value);
    params.set("view", "report");
    params.set("screen", $("map-page").value);
    params.set("layout", $("map-layout").value);
    params.set("layer", $("map-layer").value);
    params.set("sessionPage", sessionPage);
    if (cursor) params.set("cursor", cursor);
    try {
      const data = await read(params, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      if (controller.signal.aborted) return;
      result = data;
      nextCursor = data.next;
      render(data);
      $("report-results").hidden = false;
      status(data.totals.events ? `${count(data.totals.events)}件のログが条件に一致` : "この条件の記録はありません。日付や端末の条件を確認してください。");
    } catch (error) {
      if (controller.signal.aborted) return;
      status(error.name === "TimeoutError" ? "読み込みに時間がかかっています。表示を更新してください。" : error.message, true);
      $("report-results").hidden = true;
    } finally {
      if (currentRequest === controller) $("report-results").removeAttribute("aria-busy");
    }
  }

  function refresh() {
    if (!form.reportValidity()) return;
    if (fields.page.value) $("map-page").value = fields.page.value;
    $("map-page").disabled = Boolean(fields.page.value);
    showActiveFilters();
    cursors = [null];
    sessionPage = 1;
    load(null);
  }

  function heatClass(value, max) {
    return `level${value ? Math.max(1, Math.ceil(4 * Math.sqrt(value / max))) : 0}`;
  }

  function heatCell(value, max, label, selected, action) {
    const style = heatClass(value, max);
    if (!value) {
      const blank = el("span", undefined, style);
      blank.title = label;
      return blank;
    }
    const cell = button(undefined, action, style);
    cell.title = label;
    cell.setAttribute("aria-label", label);
    cell.setAttribute("aria-pressed", String(selected));
    return cell;
  }

  function renderHours(rows) {
    const values = new Map(rows.map(({weekday, hour, count: n}) => [`${weekday}:${hour}`, n]));
    const max = Math.max(0, ...values.values());
    $("hour-max").textContent = max ? `最多 ${count(max)}件` : "記録なし";
    const table = el("table", undefined, "hour-map");
    const header = table.createTHead().insertRow();
    header.append(el("th"));
    for (let hour = 0; hour < 24; hour++) {
      const cell = el("th", hour);
      cell.scope = "col";
      header.append(cell);
    }
    const body = table.createTBody();
    weekdays.forEach((day, index) => {
      const row = body.insertRow();
      const heading = el("th", day);
      heading.scope = "row";
      row.append(heading);
      for (let hour = 0; hour < 24; hour++) {
        const key = `${index + 1}:${hour}`;
        const value = values.get(key) ?? 0;
        const selected = key === advanced.get("slot");
        row.insertCell().append(heatCell(value, max, `${day}曜日 ${hour}時台・${count(value)}件`, selected,
          () => setFilter("slot", selected ? null : key)));
      }
    });
    $("hour-map").replaceChildren(table);
  }

  function renderGrid(rows) {
    const values = new Map(rows.map(({x, y, count: n}) => [`${x}:${y}`, n]));
    const max = Math.max(0, ...values.values());
    const cells = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 12; x++) {
        const key = `${x}:${y}`;
        const value = values.get(key) ?? 0;
        const selected = key === advanced.get("position");
        cells.push(heatCell(value, max, `左から${x + 1}列、上から${y + 1}行・${count(value)}件`, selected,
          () => setFilter("position", selected ? null : key)));
      }
    }
    $("screen-frame").classList.toggle("portrait", $("map-layout").value === "portrait");
    $("screen-map").replaceChildren(...cells);
    const total = [...values.values()].reduce((sum, value) => sum + value, 0);
    $("screen-status").textContent = total ? `${count(total)}件 · 最多 ${count(max)}件。マスを選んで操作ログを絞り込めます。` :
      "この画面・向き・表示状態の記録はありません。";
  }

  function filterDevice(item, toggle = false) {
    const selected = item.station ? fields.station.value === String(item.station) : advanced.get("device") === item.device;
    fields.station.value = item.station && !(toggle && selected) ? String(item.station) : "";
    setFilter("device", toggle && selected ? null : item.device);
  }

  function renderDevices(devices, total) {
    const cards = devices.map(item => {
      const current = item.station ? fields.station.value === String(item.station) : advanced.get("device") === item.device;
      const card = button(undefined, () => filterDevice(item, true), "device");
      card.setAttribute("aria-pressed", String(current));
      card.append(el("strong", deviceLabel(item)), el("span", `${count(item.sessions)}セッション · ${count(item.operations)}件の閲覧・操作`),
        el("span", `期間内の最初 ${formatTime(item.first)}`), el("span", `最終記録 ${formatTime(item.latest)}`));
      return card;
    });
    $("devices").replaceChildren(...(cards.length ? cards : [el("p", "条件に合う端末の記録はありません。", "empty")]));
    $("devices-limit").hidden = total <= devices.length;
  }

  function renderNetworks(networks) {
    const choices = networks.map(item => {
      const active = advanced.get("network") === item.network;
      const choice = button(`${networkLabel(item.network)} · ${count(item.devices)}台`, () => setFilter("network", active ? null : item.network));
      choice.setAttribute("aria-pressed", String(active));
      choice.title = `最終記録 ${formatTime(item.latest)}`;
      return choice;
    });
    $("networks").replaceChildren(...(choices.length ? choices : [el("p", "条件に合う接続元の記録はありません。", "empty")]));
  }

  function renderBars(id, rows, name, sublabel, action, empty) {
    const max = rows[0]?.count ?? 0;
    const items = rows.map(row => {
      const item = el("li");
      const bar = button(undefined, () => { action(row); }, "bar");
      const title = el("span", name(row));
      if (sublabel) title.append(el("small", sublabel(row)));
      const meter = el("meter");
      meter.max = max;
      meter.value = row.count;
      meter.setAttribute("aria-hidden", "true");
      bar.append(title, el("b", count(row.count)), meter);
      item.append(bar);
      return item;
    });
    $(id).replaceChildren(...(items.length ? items : [el("li", empty, "empty")]));
  }

  function year(value) {
    return value === "undated" ? "制作年不詳" : value ? `${value}年` : "";
  }

  function description(kind, detail) {
    const {value, selected, period, title, seconds, area, direction, distance, visible} = detail;
    const state = selected === undefined ? "" : selected ? "を表示" : "を閉じる";
    const inPeriod = period ? `（${year(period)}）` : "";
    switch (kind) {
      case "work": return `${title}${inPeriod}`;
      case "close": return visible ? `資料詳細の表示 約${count(seconds)}秒` : `開いてから閉じるまで約${count(seconds)}秒`;
      case "nav": return `${pageNames[value]}へ`;
      case "kind": return value;
      case "tag": return `${value}を${selected ? "選択" : "解除"}`;
      case "images": return selected ? "画像のある作品のみ" : "画像の有無を問わず表示";
      case "year": return year(value);
      case "history": return `${title}${state}${inPeriod}`;
      case "control": return (value === "motion" ? `ギャラリーの流れを${selected ? "再生" : "停止"}` : `${controls[value] ?? value}${state}`) + inPeriod;
      case "scroll": {
        const labels = {up: "上", down: "下", left: "左", right: "右"};
        const areas = {screen: "画面", strip: "年表の横列", detail: "資料詳細"};
        return `${areas[area]}を${labels[direction]}へ約${count(distance)}px${inPeriod}`;
      }
      default: return "";
    }
  }

  function renderLogRows(host, events, interactive) {
    const rows = events.map(item => {
      const row = el("tr");
      const time = el("time", formatTime(item.at));
      time.dateTime = item.at;
      row.insertCell().append(time);
      const sourceDevice = row.insertCell();
      sourceDevice.append(interactive ? button(deviceLabel(item), () => filterDevice(item, true)) : el("span", deviceLabel(item)));
      if (item.network) sourceDevice.append(el("small", networkLabel(item.network)));
      row.insertCell().textContent = pageNames[item.page];
      row.insertCell().textContent = actions[item.kind];
      const detail = row.insertCell();
      const text = description(item.kind, item.details);
      const parts = [];
      if (item.details.work) parts.push(`資料番号 ${item.details.work}`);
      if (item.cell) {
        const source = {mouse: "クリック", pen: "ペン", touch: "タップ", pointer: "ポインター"}[item.cell.input];
        parts.push(`${source} · ${item.cell.layout === "portrait" ? "縦" : "横"}向き・${item.cell.layer === "detail" ? "資料詳細" : "通常"} ${item.cell.x + 1}列 ${item.cell.y + 1}行`);
      }
      detail.textContent = text || (parts.length ? "" : "—");
      if (parts.length) detail.append(el("small", parts.join(" ／ ")));
      if (interactive) row.insertCell().append(button("利用の流れ", () => openSession(item.session)));
      return row;
    });
    if (!rows.length) {
      const row = el("tr");
      const cell = row.insertCell();
      cell.colSpan = interactive ? 6 : 5;
      cell.textContent = "表示するログがありません。";
      rows.push(row);
    }
    $(host).replaceChildren(...rows);
  }

  function pageLabel(offset, length, total) {
    return length ? `${count(offset + 1)}〜${count(offset + length)}件 ／ 全${count(total)}件` : "0件";
  }

  function renderLog(events, total) {
    renderLogRows("events", events, true);
    $("page-label").textContent = pageLabel((cursors.length - 1) * 100, events.length, total);
    $("prev").disabled = cursors.length === 1;
    $("next").disabled = !nextCursor;
  }

  function duration(ms) {
    if (ms === null || ms === undefined) return "—";
    if (ms > 0 && ms < 1000) return "1秒未満";
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    if (minutes >= 60) return `${count(Math.floor(minutes / 60))}時間${minutes % 60}分`;
    if (minutes) return `${count(minutes)}分${seconds % 60}秒`;
    return `${count(seconds)}秒`;
  }

  function timeParts(item) {
    return [["資料詳細", "detail", item.detail_ms], ["年表", "timeline", item.timeline_ms],
      ["その他", "other", item.gallery_ms + item.exhibition_ms]];
  }

  function timeBar(item, scale) {
    const parts = timeParts(item);
    const bar = el("span", undefined, item.total_ms === null ? "time-bar time-bar-empty" : "time-bar");
    bar.setAttribute("aria-hidden", "true");
    for (const [label, type, ms] of parts) {
      if (!ms) continue;
      const segment = el("span", undefined, `time-${type}`);
      segment.style.flexBasis = `${100 * ms / scale}%`;
      segment.title = `${label} ${duration(ms)}`;
      bar.append(segment);
    }
    return bar;
  }

  function renderSessions(sessions, totals) {
    const scale = Math.max(1, ...sessions.map(item => item.total_ms ?? 0));
    const rows = sessions.map(item => {
      const row = button(undefined, () => openSession(item.session), "session-item");
      const time = el("span");
      time.append(el("strong", formatTime(item.started)), el("small", deviceLabel(item)));
      const breakdown = el("span", undefined, "session-breakdown");
      breakdown.append(timeBar(item, scale));
      const notes = el("span", undefined, "session-times");
      if (item.total_ms === null) {
        notes.textContent = item.legacy_ms === null ? "時間の計測記録なし" : `旧ログの資料開閉間隔 ${duration(item.legacy_ms)}`;
      } else {
        for (const [label, type, ms] of timeParts(item)) {
          const text = el("span");
          text.append(el("i", undefined, `time-dot time-${type}`), `${label} ${duration(ms)}`);
          notes.append(text);
        }
      }
      breakdown.append(notes);
      const total = el("span");
      total.append(el("strong", duration(item.total_ms), "time-total"),
        el("small", `資料 ${count(item.distinct_works)}件 · ${count(item.opened)}回`));
      row.append(time, breakdown, total);
      return row;
    });
    $("session-list").replaceChildren(...(rows.length ? rows : [el("p", "条件に合うセッションはありません。", "empty")]));
    const offset = (sessionPage - 1) * sessionPageSize;
    $("session-page").textContent = pageLabel(offset, rows.length, totals.count);
    $("session-prev").disabled = sessionPage === 1;
    $("session-next").disabled = offset + rows.length >= totals.count || !rows.length;
  }

  function renderSessionDetail(data) {
    const item = data.sessions[0];
    if (!item) {
      $("session-status").textContent = "このセッションの滞在・閲覧記録はありません。";
      return;
    }
    $("session-meta").textContent = `${formatTime(item.started)} 〜 ${formatTime(item.latest)} · ${deviceLabel(item)}`;
    const measured = item.total_ms !== null;
    $("session-status").textContent = measured ? `資料 ${count(item.distinct_works)}件を計${count(item.opened)}回表示` :
      "滞在時間の計測開始前のセッションです。記録がある資料は、開いてから閉じるまでの時間を表示しています。";
    $("dialog-bar").replaceChildren(...(measured ? [timeBar(item, Math.max(item.total_ms, 1))] : []));
    const values = [["滞在時間", item.total_ms], ["資料詳細", measured ? item.detail_ms : item.legacy_ms],
      ["年表", measured ? item.timeline_ms : null], ["絵を見る", measured ? item.gallery_ms : null], ["第1期の出品作品", measured ? item.exhibition_ms : null]];
    $("dialog-times").replaceChildren(...values.map(([label, ms]) => {
      const metric = el("div");
      metric.append(el("dt", label), el("dd", duration(ms)));
      return metric;
    }));
    $("session-breakdown").hidden = false;
    const materials = data.sessionWorks.map(work => {
      const row = el("tr");
      const title = row.insertCell();
      title.append(el("span", work.title || "名称の記録なし"), el("small", `資料番号 ${work.work}`));
      row.insertCell().textContent = `${count(work.opened)}回`;
      row.insertCell().textContent = duration(measured ? work.total_ms : work.legacy_ms);
      return row;
    });
    if (!materials.length) {
      const row = el("tr"), cell = row.insertCell();
      cell.colSpan = 3;
      cell.textContent = "このセッションで開いた資料はありません。";
      materials.push(row);
    }
    $("material-rows").replaceChildren(...materials);
    $("session-materials").hidden = false;
    renderLogRows("session-events", data.events, false);
    $("session-log").hidden = false;
    $("session-event-page").textContent = pageLabel((sessionCursors.length - 1) * 100, data.events.length, data.totals.events);
    $("session-event-prev").disabled = sessionCursors.length === 1;
    $("session-event-next").disabled = !sessionNext;
  }

  async function loadSession(cursor) {
    sessionRequest?.abort();
    const controller = new AbortController();
    sessionRequest = controller;
    $("session-event-prev").disabled = $("session-event-next").disabled = true;
    $("session-status").textContent = "読み込んでいます…";
    const params = new URLSearchParams({view: "report", session: selectedSession, full: "1"});
    if (cursor) params.set("cursor", cursor);
    try {
      const data = await read(params, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      if (controller.signal.aborted) return;
      sessionNext = data.next;
      renderSessionDetail(data);
    } catch (error) {
      if (!controller.signal.aborted) $("session-status").textContent = error.message;
    }
  }

  function openSession(id) {
    selectedSession = id;
    sessionCursors = [null];
    $("session-meta").textContent = "";
    for (const name of ["session-breakdown", "session-materials", "session-log"]) $(name).hidden = true;
    $("session-log").open = false;
    $("session-dialog").showModal();
    loadSession(null);
  }

  function render(data) {
    const totals = data.sessionTotals;
    $("stat-sessions").textContent = count(totals.count);
    $("stat-works").textContent = count(totals.opened);
    $("stat-average").textContent = duration(totals.average_ms);
    $("stat-measured").textContent = `${count(totals.measured)}セッションを計測`;
    $("stat-detail").textContent = duration(totals.detail_ms);
    $("stat-timeline").textContent = duration(totals.timeline_ms);
    $("device-count").textContent = `${count(data.totals.devices)}台の記録。カードを選ぶと、その端末に絞れます。`;
    renderSessions(data.sessions, totals);
    renderDevices(data.devices, data.totals.devices);
    renderNetworks(data.networks);
    renderHours(data.hours);
    renderGrid(data.grid);
    renderBars("works", data.works, row => row.title, row => row.work, row => {
      fields.work.value = row.work;
      fields.kind.value = "";
      refresh();
    }, "この条件で開かれた資料はありません。");
    renderBars("actions", data.actions, row => actions[row.kind], null, row => {
      fields.kind.value = fields.kind.value === row.kind ? "" : row.kind;
      refresh();
    }, "この条件の操作はありません。");
    renderLog(data.events, data.totals.events);
  }

  let setupLoaded = false;
  async function copyURL(url, label, cell) {
    try {
      await navigator.clipboard.writeText(url);
      $("setup-status").textContent = `${label}をコピーしました。`;
    } catch {
      let input = cell.querySelector("input");
      if (!input) {
        input = el("input");
        input.readOnly = true;
        input.setAttribute("aria-label", label);
        input.value = url;
        cell.append(input);
      }
      input.focus();
      input.select();
      $("setup-status").textContent = "選択中のリンクをコピーしてください。";
    }
  }

  $("setup").addEventListener("toggle", async () => {
    if (!$("setup").open || setupLoaded) return;
    setupLoaded = true;
    $("setup-status").textContent = "登録リンクを読み込んでいます…";
    try {
      const data = await read("view=stations", AbortSignal.timeout(12000));
      const rows = [...data.stations.map(station => [`端末${station.id}`, station.url]), ["記録停止", data.removeURL]];
      $("station-links").replaceChildren(...rows.map(([label, url]) => {
        const cell = el("div", undefined, "station-link");
        const title = `${label}のリンク`;
        const copy = button("リンクをコピー", () => copyURL(url, title, cell));
        copy.setAttribute("aria-label", `${title}をコピー`);
        cell.append(el("strong", label), copy);
        return cell;
      }));
      $("setup-status").textContent = "";
    } catch {
      setupLoaded = false;
      $("setup-status").textContent = "リンクを読み込めませんでした。閉じてから開き直してください。";
    }
  });

  $("setup-link").addEventListener("click", () => { $("setup").open = true; });
  if (location.hash === "#setup") $("setup").open = true;
  for (const [kind, label] of Object.entries(actions)) fields.kind.add(new Option(label, kind));
  for (const control of document.querySelectorAll("[data-days]")) control.addEventListener("click", () => {
    dateRange(Number(control.dataset.days));
    advanced.delete("slot");
    refresh();
  });
  form.addEventListener("submit", event => { event.preventDefault(); refresh(); });
  for (const control of [fields.station, fields.page, fields.kind]) control.addEventListener("change", () => {
    if (control === fields.page) advanced.delete("position");
    if (control === fields.station) {
      advanced.delete("device");
    }
    refresh();
  });
  for (const id of ["map-page", "map-layout", "map-layer"]) $(id).addEventListener("change", () => setFilter("position", null));
  $("prev").addEventListener("click", () => { if (result && cursors.length > 1) { cursors.pop(); load(cursors.at(-1)); } });
  $("next").addEventListener("click", () => { if (nextCursor) { cursors.push(nextCursor); load(nextCursor); } });
  $("session-prev").addEventListener("click", () => { sessionPage--; load(cursors.at(-1)); });
  $("session-next").addEventListener("click", () => { sessionPage++; load(cursors.at(-1)); });
  $("session-dialog").addEventListener("close", () => sessionRequest?.abort());
  $("session-event-prev").addEventListener("click", () => { sessionCursors.pop(); loadSession(sessionCursors.at(-1)); });
  $("session-event-next").addEventListener("click", () => { sessionCursors.push(sessionNext); loadSession(sessionNext); });
  dateRange(7);
  refresh();
})();
