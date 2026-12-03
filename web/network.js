"use strict";

const networkModes = {
  recorded: ["記録した関係", "#285849", 2.6],
  artist: ["同じ作者", "#496e90", 2.1],
  topic: ["題名に共通する画題語", "#a75c42", 1.7],
  scope: ["同じコレクション", "#806744", 1.2],
  year: ["制作年が近い", "#6a6492", 1.2],
  technique: ["同じ技法", "#64816c", 1.5],
  tag: ["同じ検討タグ", "#895476", 1.7],
};
const recordedLineColors = ["#285849", "#2e6574", "#9b503b", "#6d537f", "#79682b", "#56624f"];
const editorPortColors = {
  recorded: "#82c8ae", artist: "#83b9ee", topic: "#f1a28b", scope: "#dfbd81",
  year: "#b8acee", technique: "#87c4b7", tag: "#d7a3cb",
};
const networkFields = {
  artist: ["作者", (work) => artistOf(work)],
  date: ["制作年", (work) => dateOf(work)],
  size: ["法量", (work) => work.height && work.width ? `${work.height} × ${work.width} cm` : "不明"],
  technique: ["技法", (work) => display(work.technique)],
  material: ["材質", (work) => display(work.material)],
  scope: ["コレクション", (work) => work.scopes.filter((id) => id !== "east").map((id) => scopes[id][1]).join("、") || "記載なし"],
  form: ["形態", (work) => display(work.form)],
  id: ["資料番号", (work) => work.id],
  remark: ["備考", (work) => display(work.remark)],
  tag: ["検討タグ", (work) => noteOf(work.id).tags.join("、") || "未登録"],
};
const topicWords = ["山水", "花鳥", "人物", "観音", "羅漢", "釈迦", "如来", "菩薩", "曼荼羅",
  "源氏", "洛中洛外", "絵巻", "屏風", "松", "竹", "梅", "牡丹", "椿", "菊", "桜", "鶏", "鶴", "馬", "鹿", "虎"];
const defaultGraph = {
  modes: ["recorded", "artist"], fields: ["artist", "date", "size"],
  image: "uniform", layout: "radial", depth: 1, years: 10, certainty: "",
  kind: "", limit: 10, links: 20, optionsOpen: false, neighborEdges: false,
  display: "node", lineSettingsOpen: false, lines: {},
};
const graph = {...defaultGraph};
const graphCapacity = 80;
const graphExpansionSize = 6;
let graphExpansions = [];
let editorExpansions = [];
const editorAdded = new Set();
const editorPositions = new Map();
let graphExpansionModes;
let indexCache;
let networkView;
let graphResults;

function restoreNetwork() {
  try {
    const saved = JSON.parse(localStorage.getItem("kcua-network") || "{}");
    for (const key of ["modes", "fields"]) {
      const fields = key === "modes" ? networkModes : networkFields;
      if (Array.isArray(saved[key])) graph[key] = saved[key].filter((value) => Object.hasOwn(fields, value));
    }
    for (const key of ["image", "layout", "depth", "years", "certainty", "kind", "optionsOpen", "neighborEdges"]) {
      if (key in saved) graph[key] = saved[key];
    }
    if (["node", "card"].includes(saved.display)) graph.display = saved.display;
    graph.lineSettingsOpen = saved.lineSettingsOpen === true;
    for (const [key] of networkLineTypes()) {
      const style = saved.lines?.[key];
      if (!style) continue;
      const color = /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : undefined;
      const width = Number.isFinite(style.width) && style.width >= .5 && style.width <= 8 ? style.width : undefined;
      graph.lines[key] = {color, width};
    }
    if (state.byId.has(saved.focus)) state.focus = saved.focus;
  } catch {
    // The network also works when browser storage is unavailable.
  }
}

function networkLineTypes() {
  return [
    ...Object.entries(networkModes).filter(([key]) => key !== "recorded"),
    ...relationKinds.map((kind, index) => [`recorded:${kind}`, [kind, recordedLineColors[index], 2.6]]),
  ];
}

function networkLineKey(link) {
  return link.mode === "recorded" ? `recorded:${link.label}` : link.mode;
}

function networkLineStyle(key, fallback) {
  const custom = graph.lines[key];
  let color = fallback[1];
  if (graph.display === "node") color = editorPortColors[key] || lightenNetworkColor(color);
  const width = graph.display === "node" ? Math.max(1.7, fallback[2]) : fallback[2];
  return {color: custom?.color ?? color, width: custom?.width ?? width};
}

function lightenNetworkColor(hex) {
  const channels = hex.slice(1).match(/../g).map((value) => Math.round(parseInt(value, 16) * .58 + 255 * .42));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function saveNetwork() {
  try { localStorage.setItem("kcua-network", JSON.stringify({...graph, focus: state.focus})); }
  catch { /* Browser storage is optional. */ }
}

function usableValue(value) {
  const key = normalized(value).trim();
  return !key || /(?:作者不|伝承|不詳|不明|未詳|[?�])/.test(key) || /^[-ー―()]+$/.test(key) ? "" : key;
}

function exactYear(work) {
  return work.first_year === work.last_year ? work.first_year : null;
}

function networkValues(work) {
  const title = normalized(titleOf(work));
  return {
    artist: [usableValue(work.artist)].filter(Boolean),
    technique: [usableValue(work.technique)].filter(Boolean),
    scope: work.scopes.filter((id) => id !== "east" && id !== "copy"),
    topic: topicWords.filter((word) => title.includes(normalized(word))),
    year: exactYear(work) === null ? [] : [exactYear(work)],
  };
}

function insertIndex(index, key, id) {
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(id);
}

function networkIndex() {
  if (indexCache) return indexCache;
  const keys = ["artist", "technique", "scope", "topic", "year"];
  const indexes = Object.fromEntries(keys.map((key) => [key, new Map()]));
  const values = new Map();
  for (const work of state.works) {
    const item = networkValues(work);
    values.set(work.id, item);
    for (const key of keys) for (const value of item[key]) insertIndex(indexes[key], value, work.id);
  }
  indexCache = {indexes, values};
  return indexCache;
}

function matchingRelations() {
  return state.relations.filter((item) =>
    state.byId.has(item.origin) && state.byId.has(item.target) &&
    (!graph.kind || graph.kind === item.kind) &&
    (!graph.certainty || graph.certainty === item.status));
}

function networkModel(focus) {
  const {indexes, values} = networkIndex();
  const editor = graph.display === "node";
  const expansions = editor ? editorExpansions : graphExpansions;
  const enabled = new Set(graph.modes);
  const needed = new Set([...enabled, ...expansions.flatMap(({modes}) => modes)]);
  const manual = new Map();
  const tags = new Map();
  for (const item of needed.has("recorded") ? matchingRelations() : []) {
    insertIndex(manual, item.origin, item);
    insertIndex(manual, item.target, item);
  }
  if (needed.has("tag")) {
    for (const [id, note] of Object.entries(state.notes)) {
      for (const tag of note.tags) if (state.byId.has(id)) insertIndex(tags, normalized(tag), id);
    }
  }

  function neighbors(id, only = null, modes = enabled) {
    const found = new Map();
    const work = state.byId.get(id);
    const perWork = values.get(id);
    function add(peer, kind, label, detail, status = "目録・タグから抽出") {
      if (peer === id || (only && !only.has(peer))) return;
      if (!found.has(peer)) found.set(peer, []);
      const matches = found.get(peer);
      if (!matches.some((item) => item.mode === kind && item.detail === detail && item.status === status && item.label === label)) {
        matches.push({mode: kind, label, detail, status});
      }
    }
    for (const item of modes.has("recorded") ? manual.get(id) || [] : []) {
      add(item.origin === id ? item.target : item.origin, "recorded", item.kind, item.evidence, item.status);
    }
    for (const mode of ["artist", "technique", "scope", "topic"]) {
      if (!modes.has(mode)) continue;
      for (const value of perWork[mode]) {
        const detail = mode === "scope" ? scopes[value][1] : mode === "topic" ? value : work[mode];
        for (const peer of indexes[mode].get(value) || []) add(peer, mode, networkModes[mode][0], detail);
      }
    }
    if (modes.has("year") && perWork.year.length) {
      const year = perWork.year[0];
      for (let match = year - graph.years; match <= year + graph.years; match++) {
        for (const peer of indexes.year.get(match) || []) add(peer, "year", networkModes.year[0], `${Math.abs(year - match)}年差`);
      }
    }
    if (modes.has("tag")) {
      for (const tag of noteOf(id).tags) {
        for (const peer of tags.get(normalized(tag)) || []) add(peer, "tag", networkModes.tag[0], tag);
      }
    }
    return found;
  }

  function rank(first, ...peers) {
    const center = state.byId.get(first);
    const gap = (work) => center.first_year === null || work.first_year === null
      ? Infinity : Math.abs(work.first_year - center.first_year);
    return peers.sort(([a, aLinks], [b, bLinks]) => {
      const workA = state.byId.get(a), workB = state.byId.get(b);
      const priority = (links) => links.some((link) => link.mode === "recorded") ? 1 : 0;
      return priority(bLinks) - priority(aLinks) || bLinks.length - aLinks.length ||
        Number(Boolean(workB.image)) - Number(Boolean(workA.image)) || gap(workA) - gap(workB) ||
        a.localeCompare(b);
    });
  }

  const direct = rank(focus, ...neighbors(focus));
  const nodes = [{id: focus, depth: 0, via: ""}];
  const firstLimit = graph.depth === 2 ? Math.ceil((graph.limit - 1) * .65) : graph.limit - 1;
  if (editor) {
    for (const id of editorAdded) if (id !== focus) nodes.push({id, depth: 1, via: ""});
  } else {
    for (const [id, links] of direct.slice(0, firstLimit)) nodes.push({id, depth: 1, via: links[0].mode, parent: focus});
  }
  const included = new Set(nodes.map((node) => node.id));
  if (!editor && graph.depth === 2 && nodes.length > 1) {
    const parents = nodes.slice(1).map((node) => ({id: node.id,
      links: rank(node.id, ...neighbors(node.id)).filter(([id]) => !included.has(id))}));
    let offset = 0;
    while (included.size < graph.limit && parents.some((parent) => parent.links.length > offset)) {
      for (const parent of parents) {
        const match = parent.links[offset];
        if (!match || included.has(match[0])) continue;
        const [id, links] = match;
        nodes.push({id, depth: 2, via: links[0].mode, parent: parent.id});
        included.add(id);
        if (included.size === graph.limit) break;
      }
      offset++;
    }
    for (const [id, links] of direct.slice(firstLimit)) {
      if (included.size === graph.limit) break;
      if (included.has(id)) continue;
      nodes.push({id, depth: 1, via: links[0].mode, parent: focus});
      included.add(id);
    }
  }
  const baseCount = nodes.length;
  const requested = [];
  const shownByPort = new Map();
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  for (const {id, modes} of expansions) {
    const parent = nodesById.get(id);
    if (!parent) continue;
    const matches = rank(id, ...neighbors(id, null, new Set(modes)));
    const port = `${id}:${modes[0]}`;
    if (editor && !shownByPort.has(port)) shownByPort.set(port, new Set());
    const shown = shownByPort.get(port);
    if (editor) matches.sort(([a], [b]) => Number(included.has(a)) - Number(included.has(b)));
    let added = 0;
    let connected = 0;
    for (const [peer, links] of matches) {
      if (editor && (shown.has(peer) || connected >= 4)) continue;
      if (!included.has(peer)) {
        if (added >= graphExpansionSize || nodes.length >= graphCapacity) continue;
        const node = {id: peer, depth: parent.depth + 1, via: links[0].mode, parent: id};
        nodes.push(node);
        nodesById.set(peer, node);
        included.add(peer);
        added++;
      }
      requested.push({start: id, end: peer, links});
      if (editor) {
        shown.add(peer);
        connected++;
      }
    }
  }
  const edges = new Map();
  function connect(start, end, links) {
    const key = start < end ? `${start}:${end}` : `${end}:${start}`;
    if (!edges.has(key)) edges.set(key, {start, end, links: []});
    const entry = edges.get(key);
    for (const link of links) {
      if (!entry.links.some((current) => current.mode === link.mode && current.label === link.label &&
        current.detail === link.detail && current.status === link.status)) entry.links.push(editor ? {...link, from: start} : link);
    }
  }
  if (editor) {
    for (const {start, end, links} of requested) connect(start, end, links);
    for (const {origin, target, kind, status, evidence} of state.relations) {
      if (included.has(origin) && included.has(target)) {
        connect(origin, target, [{mode: "recorded", label: kind, detail: evidence, status}]);
      }
    }
  } else {
    const through = new Set();
    const parents = new Map(nodes.map((node) => [node.id, node.parent]));
    for (const node of nodes) {
      through.add(node.id);
      for (const [end, links] of neighbors(node.id, included)) {
        const path = node.id === focus || end === focus || node.parent === end || parents.get(end) === node.id;
        if (!through.has(end) && (path || graph.neighborEdges)) connect(node.id, end, links);
      }
    }
    for (const {start, end, links} of requested) connect(start, end, links);
  }
  return {nodes, edges: [...edges.values()], direct, baseCount, shownByPort};
}

function networkToolbar(focused) {
  const check = (key, label, group, choices) => `<label class="checkbox"><input type="checkbox" name="${group}" value="${key}" ${choices.includes(key) ? "checked" : ""}>${label}</label>`;
  return `<div class="network-tools">
    <form id="graphSearch" class="network-search">
      <label class="form-stack">中心にする資料<input id="graphQuery" name="work" list="graphSuggestions" autocomplete="off" value="${escape(workLabel(focused))}" required placeholder="作品名・作者・資料番号"></label>
      <datalist id="graphSuggestions"></datalist>
      <div class="network-search-actions">
        <button class="primary" type="submit">中心に表示</button>
        <button type="submit" value="add" data-editor-only>キャンバスに追加</button>
      </div>
    </form>
    <div class="network-options">
      <label class="form-stack">表示形式 <select id="graphDisplay">${options([["node", "ノードエディター"], ["card", "資料カード"]], graph.display)}</select></label>
      <label class="form-stack" data-card-only>画像の表示 <select id="graphImages">${options([
        ["uniform", "揃えて表示"], ["scale", "実寸比で表示"], ["off", "画像枠を非表示"],
      ], graph.image)}</select></label>
      <label class="form-stack" data-card-only>配置 <select id="graphLayout">${options([
        ["radial", "放射状"], ["timeline", "年代順"], ["group", "関係別"],
      ], graph.layout)}</select></label>
      <label class="form-stack" data-card-only>たどる範囲 <select id="graphDepth">${options([[1, "1段"], [2, "2段"]], graph.depth)}</select></label>
    </div>
    <fieldset class="network-checks"><legend>中心と直接つながる資料の条件</legend>
      ${Object.entries(networkModes).map(([key, [label]]) => check(key, label, "graphMode", graph.modes)).join("")}
    </fieldset>
    <details id="graphSettings" ${graph.optionsOpen ? "open" : ""}><summary>表示項目と絞り込み</summary>
      <fieldset class="network-checks" data-card-only><legend>資料カードに表示する項目</legend>
        ${Object.entries(networkFields).map(([key, [label]]) => check(key, label, "graphField", graph.fields)).join("")}
      </fieldset>
      <div class="network-options">
        <label>記録した関係の種類 <select id="graphKind">${options([["", "すべて"], ...relationKinds.map((kind) => [kind, kind])], graph.kind)}</select></label>
        <label>記録した関係の確度 <select id="graphCertainty">${options([["", "すべて"], ["仮説", "仮説"], ["資料で確認", "資料で確認"]], graph.certainty)}</select></label>
        <label>制作年の差 <select id="graphYears">${options([[0, "同じ年"], [5, "5年以内"], [10, "10年以内"], [25, "25年以内"]], graph.years)}</select></label>
        <label class="checkbox" data-card-only><input type="checkbox" id="graphNeighborEdges" ${graph.neighborEdges ? "checked" : ""}>周辺の資料同士も結ぶ</label>
      </div>
    </details>
    <details id="graphLineSettings" ${graph.lineSettingsOpen ? "open" : ""}><summary>接続線の設定</summary>
      <div class="graph-line-settings">
        ${networkLineTypes().map(([key, defaults]) => {
          const {color, width} = networkLineStyle(key, defaults);
          return `<div class="graph-line-setting"><span>${escape(defaults[0])}</span>
            <input type="color" data-graph-line="color" data-line-key="${escape(key)}" value="${color}" aria-label="${escape(defaults[0])}の線の色">
            <input type="number" data-graph-line="width" data-line-key="${escape(key)}" min=".5" max="8" step="any" value="${width}"
              aria-label="${escape(defaults[0])}の線の太さ（px）"></div>`;
        }).join("")}
      </div>
    </details>
  </div>`;
}

function fillGraphSuggestions(query) {
  const input = $("#graphSuggestions");
  if (!input) return;
  const tokens = normalized(query).trim().split(/\s+/).filter(Boolean);
  const found = tokens.length ? state.works.filter((work) => tokens.every((token) => work.searchText.includes(token))) :
    [...new Set([...state.compare, ...state.works.filter((work) => noteOf(work.id).shortlisted).map((work) => work.id), ...featured])]
      .map((id) => state.byId.get(id)).filter(Boolean);
  input.innerHTML = options(found.slice(0, 30).map((work) => [workLabel(work), work.id]));
  return found;
}

function resetNetworkWorkspace() {
  graphExpansions = [];
  editorExpansions = [];
  editorAdded.clear();
  editorPositions.clear();
  networkView?.destroy();
  networkView = null;
}

function networkFocus(id, useEditor = false) {
  if (!state.byId.has(id)) return;
  gatherRelationDraft();
  state.focus = id;
  if (useEditor) graph.display = "node";
  resetNetworkWorkspace();
  graph.limit = defaultGraph.limit;
  graph.links = defaultGraph.links;
  saveNetwork();
  if (routeURL() === "relations") renderRelations();
  else location.hash = "relations";
}

function selectNetworkWork(value) {
  const resolved = relationWork(value);
  if (resolved) return resolved;
  const matches = fillGraphSuggestions(value);
  const sameTitle = matches.filter((work) => normalized(titleOf(work)) === normalized(value).trim());
  return sameTitle.length === 1 ? sameTitle[0] : matches.length === 1 ? matches[0] : null;
}

function networkAsset(work, scale) {
  if (graph.image === "off") return "";
  const measured = graph.image === "scale" && !comparisonReason(work);
  const frame = measured ? ` style="width:${work.width * scale}px;height:${work.height * scale}px"` : "";
  const missing = graph.image === "scale" && !measured ? '<span class="network-size-unknown">法量要確認</span>' : "";
  if (!work.image) return `<div class="network-picture network-missing"${frame} title="${escape(work.image_status)}">
    <span aria-hidden="true">—</span></div><p class="network-image-note">${escape(imageStatus(work))}</p>${missing}`;
  return `<button type="button" class="network-picture"${frame} data-viewer="${work.id}" aria-label="${escape(titleOf(work))}の画像を拡大">
    ${measured ? comparableImage(work, false) : imageMarkup(work)}
  </button>${missing}`;
}

function updateNetworkControl(input) {
  if (input.dataset.graphLine) {
    const key = input.dataset.lineKey;
    const defaults = networkLineTypes().find(([type]) => type === key)?.[1];
    if (!defaults) return;
    const style = networkLineStyle(key, defaults);
    if (input.dataset.graphLine === "color") style.color = input.value;
    else style.width = Number.isFinite(input.valueAsNumber) ? Math.min(8, Math.max(.5, input.valueAsNumber)) : defaults[2];
    input.value = style[input.dataset.graphLine];
    graph.lines[key] = style;
    if (input.dataset.graphLine === "color" && Object.hasOwn(networkModes, key)) {
      for (const port of all(`[data-editor-port="${key}"]`)) port.style.setProperty("--port-color", style.color);
    }
    saveNetwork();
    renderNetworkLegend(graphResults);
    networkView?.redraw();
    return;
  }
  const settings = {
    graphImages: "image", graphLayout: "layout", graphDepth: "depth", graphYears: "years",
    graphKind: "kind", graphCertainty: "certainty", graphNeighborEdges: "neighborEdges",
    graphDisplay: "display",
  };
  const lists = {graphMode: "modes", graphField: "fields"};
  const setting = settings[input.id];
  const list = lists[input.name];
  if (!setting && !list) return;
  if (list) graph[list] = all(`[name="${input.name}"]:checked`).map((element) => element.value);
  if (setting) graph[setting] = input.type === "checkbox" ? input.checked
    : ["depth", "years"].includes(setting) ? Number(input.value) : input.value;
  if (list === "modes" || ["depth", "years", "kind", "certainty"].includes(setting)) graph.limit = defaultGraph.limit;
  graph.optionsOpen = $("#graphSettings").open;
  saveNetwork();
  if (setting === "display") {
    gatherRelationDraft();
    renderRelations();
    $("#graphDisplay").focus({preventScroll: true});
  } else showNetwork(state.byId.get(state.focus), list === "fields" || ["image", "layout"].includes(setting) ? graphResults : undefined);
}

function openNetworkExpansion(id) {
  const work = state.byId.get(id);
  const dialog = $("#graphExpandDialog");
  $("#graphExpandTitle").textContent = `${titleOf(work)}から展開`;
  $("#graphExpandError").hidden = true;
  const modes = graphExpansionModes || graph.modes;
  dialog.querySelector("form").dataset.work = id;
  for (const input of dialog.querySelectorAll("[name=expandMode]")) input.checked = modes.includes(input.value);
  dialog.showModal();
}

function expandNetwork(form) {
  const modes = new FormData(form).getAll("expandMode").filter((mode) => Object.hasOwn(networkModes, mode));
  if (!modes.length) {
    $("#graphExpandError").hidden = false;
    form.querySelector("input")?.focus();
    return;
  }
  graphExpansionModes = modes;
  const id = form.dataset.work;
  graphExpansions.push({id, modes});
  const model = networkModel(state.focus);
  const matchCount = (data) => data.edges.reduce((total, edge) => total + edge.links.length, 0);
  $("#graphExpandDialog").close();
  if (model.nodes.length === graphResults.nodes.length && matchCount(model) === matchCount(graphResults)) {
    graphExpansions.pop();
    toast(model.nodes.length >= graphCapacity ? `表示の上限（${graphCapacity}件）に達しました。` : "この条件で追加できる作品や接続線はありません。");
    return;
  }
  const added = model.nodes.length - graphResults.nodes.length;
  showNetwork(state.byId.get(state.focus), model);
  networkView.fit();
  $(`[data-graph-expand="${id}"]`)?.focus({preventScroll: true});
  toast(added ? `${number.format(added)}件の作品を追加しました。` : "表示中の作品に接続線を追加しました。");
}

function expandEditorPort(button) {
  const id = button.closest("[data-network-node]").dataset.networkNode;
  const mode = button.dataset.editorPort;
  editorExpansions.push({id, modes: [mode]});
  const model = networkModel(state.focus);
  const key = `${id}:${mode}`;
  if (model.shownByPort.get(key)?.size === (graphResults.shownByPort.get(key)?.size ?? 0)) {
    editorExpansions.pop();
    toast(model.nodes.length >= graphCapacity ? `表示の上限（${graphCapacity}件）に達しました。` : "このつながりで展開できる作品はありません。");
    return;
  }
  const visible = new Set(graphResults.nodes.map((node) => node.id));
  const added = model.nodes.filter((node) => !visible.has(node.id));
  showNetwork(state.byId.get(state.focus), model);
  if (added.length) networkView.reveal(added[0].id, id);
  $(`[data-network-node="${id}"] [data-editor-port="${mode}"]`)?.focus({preventScroll: true});
  toast(added.length ? `${number.format(added.length)}件の作品を展開しました。` : "表示中の作品に接続線を追加しました。");
}

function addEditorNode(id) {
  if (!graphResults.nodes.some((node) => node.id === id)) {
    if (graphResults.nodes.length >= graphCapacity) {
      toast(`表示の上限（${graphCapacity}件）に達しました。`);
      return;
    }
    editorAdded.add(id);
    showNetwork(state.byId.get(state.focus));
  }
  networkView.reveal(id);
  $(`[data-network-node="${id}"] [data-editor-handle]`)?.focus({preventScroll: true});
}

function openEditorConnection(origin, target) {
  if (origin === target) return;
  const dialog = $("#graphConnectionDialog");
  const form = dialog.querySelector("form");
  const used = new Set(state.relations.filter((item) =>
    (item.origin === origin && item.target === target) || (item.origin === target && item.target === origin))
    .map((item) => item.kind));
  const kinds = relationKinds.filter((kind) => !used.has(kind));
  if (!kinds.length) {
    toast("この2作品の関係はすでに全種類が記録されています。");
    return;
  }
  form.reset();
  form.dataset.origin = origin;
  form.dataset.target = target;
  form.elements.kind.innerHTML = options(kinds.map((kind) => [kind, kind]));
  $("#graphConnectionWorks").textContent = `${titleOf(state.byId.get(origin))} → ${titleOf(state.byId.get(target))}`;
  $("#graphConnectionError").hidden = true;
  dialog.showModal();
}

function editorNode(node, model) {
  const work = state.byId.get(node.id);
  const title = escape(titleOf(work));
  return `<article class="network-card editor-node${node.depth === 0 ? " is-center" : ""}" data-network-node="${work.id}">
    <header class="editor-node-header" data-editor-drag>
      <button type="button" class="editor-node-handle" data-editor-handle aria-label="${title}を移動" title="ドラッグまたは矢印キーで移動">⠿</button>
      <h3 title="${title}">${title}</h3>
    </header>
    <div class="editor-node-meta">${work.image ? `<button class="editor-thumbnail" data-viewer="${work.id}" aria-label="${title}の画像を拡大">${imageMarkup(work)}</button>` : ""}
      <div><span>${escape(artistOf(work))}</span><span>${escape(dateOf(work))}</span></div>
    </div>
    <div class="editor-node-ports">
      <button type="button" class="editor-port editor-input" data-editor-input title="手動接続の接続先" aria-label="${title}の接続入力">入力</button>
      ${Object.entries(networkModes).map(([mode, [label]]) => {
        const count = model.shownByPort.get(`${work.id}:${mode}`)?.size || 0;
        const color = networkLineStyle(mode, networkModes[mode]).color;
        return `<button type="button" class="editor-port" data-editor-port="${mode}" style="--port-color:${color}"
          aria-label="${title}から${label}で展開${count ? `（${count}件表示中）` : ""}">${label}${count ? `<span class="editor-port-count">${count}</span>` : ""}</button>`;
      }).join("")}
      <button type="button" class="editor-port editor-manual" data-editor-wire aria-pressed="false" title="入力へドラッグ、またはクリックで接続" aria-label="${title}から手動接続">手動接続</button>
    </div>
    <div class="editor-node-actions">
      ${node.depth ? `<button type="button" data-graph-focus="${work.id}">中心にする</button>` : '<span>中心作品</span>'}
      <button type="button" data-detail="${work.id}">詳細</button>
      <button type="button" data-compare="${work.id}" aria-pressed="${selected(work.id)}">${selected(work.id) ? "比較に追加済み" : "比較に追加"}</button>
    </div>
  </article>`;
}

function networkCardActions(node) {
  return `<div class="network-card-actions">
    ${node.depth ? `<button type="button" data-graph-focus="${node.id}">中心にする</button>` : '<span class="network-center-label">中心資料</span>'}
    <button type="button" data-graph-expand="${node.id}" aria-label="${escape(titleOf(state.byId.get(node.id)))}から展開">展開</button>
    <button type="button" data-compare="${node.id}" aria-pressed="${selected(node.id)}">${selected(node.id) ? "比較に追加済み" : "比較に追加"}</button>
  </div>`;
}

function networkCard(node, scale) {
  const work = state.byId.get(node.id);
  return `<article class="network-card ${node.depth === 0 ? "is-center" : ""}" data-network-node="${work.id}">
    ${networkAsset(work, scale)}
    <div class="network-card-info">
      <h3>${detailButton(work)}</h3>
      ${graph.fields.length ? `<dl>${graph.fields.map((key) => {
        const [label, valueOf] = networkFields[key];
        return `<dt>${label}</dt><dd title="${escape(valueOf(work))}">${escape(valueOf(work))}</dd>`;
      }).join("")}</dl>` : ""}
      ${networkCardActions(node)}
    </div>
  </article>`;
}

function positionNetwork(nodes, sizes) {
  const positions = new Map();
  const {width: largestWidth, height: largestHeight} = sizes.reduce((max, size) => ({
    width: Math.max(max.width, size.width), height: Math.max(max.height, size.height),
  }), {width: 0, height: 0});
  const groups = new Map();
  const axis = [];
  if (graph.layout === "timeline" || graph.layout === "group") {
    for (const node of nodes) {
      const year = state.byId.get(node.id).first_year;
      const key = graph.layout === "timeline" ? year === null ? null : Math.floor(year / 10) * 10 : node.via;
      insertIndex(groups, key, node.id);
    }
    const columns = graph.layout === "timeline"
      ? [...groups].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity)) : [...groups];
    columns.forEach(([group, ids], column) => {
      const x = column * (largestWidth + 65);
      const label = graph.layout === "timeline" ? group === null ? "年代未特定" : `${group}年代`
        : group ? networkModes[group][0] : "中心資料";
      axis.push({x, y: -largestHeight / 2 - 26, label});
      ids.forEach((id, row) => positions.set(id, {x, y: row * (largestHeight + 39)}));
    });
  } else {
    positions.set(nodes[0].id, {x: 0, y: 0});
    const stepX = largestWidth + 30;
    const stepY = largestHeight + 28;
    let innerExtent = 0;
    for (const node of nodes.slice(1)) insertIndex(groups, node.depth, node);
    for (const [depth, ring] of [...groups].sort(([a], [b]) => a - b)) {
      const top = Math.ceil(Math.max(0, ring.length - 2) / 2);
      const bottom = Math.max(0, ring.length - 2) - top;
      const rowSpan = Math.max(1, (top - 1) / 2);
      const side = Math.max(rowSpan + (top > 2 ? .35 : 0), innerExtent + (depth - 1));
      positions.set(ring[0].id, {x: stepX * side, y: 0});
      if (ring[1]) positions.set(ring[1].id, {x: -stepX * side, y: 0});
      ring.slice(2, 2 + top).forEach((node, index) =>
        positions.set(node.id, {x: stepX * (index - (top - 1) / 2), y: -stepY * depth}));
      ring.slice(2 + top).forEach((node, index) =>
        positions.set(node.id, {x: stepX * (index - (bottom - 1) / 2), y: stepY * depth}));
      innerExtent = side;
    }
  }
  return {positions, axis};
}

function positionEditorNodes(nodes, sizes) {
  const placed = new Map();
  const sizeById = new Map(nodes.map((node, index) => [node.id, sizes[index]]));
  for (const {id} of nodes) if (editorPositions.has(id)) placed.set(id, editorPositions.get(id));
  for (const {id, parent} of nodes) {
    if (placed.has(id)) continue;
    const size = sizeById.get(id);
    const sourceId = parent || nodes[0].id;
    const source = placed.get(sourceId);
    const offset = source ? (size.width + sizeById.get(sourceId).width) / 2 + 128 : 0;
    const x = (source?.x ?? 0) + (parent ? offset : -offset);
    let y = (source?.y ?? 0) - (parent ? Math.min(size.height / 3, 100) : 0);
    const occupied = [...placed].map(([peer, point]) => ({...point, ...sizeById.get(peer)}))
      .filter((point) => Math.abs(point.x - x) < (point.width + size.width) / 2 + 36)
      .sort((a, b) => a.y - b.y);
    for (const point of occupied) {
      const spacing = (point.height + size.height) / 2 + 36;
      if (Math.abs(point.y - y) < spacing) y = point.y + spacing;
    }
    placed.set(id, {x, y});
    editorPositions.set(id, {x, y});
  }
  return {positions: placed, axis: []};
}

function editorNodeGeometry(card) {
  const rect = card.getBoundingClientRect();
  const offset = (element) => {
    const port = element.getBoundingClientRect();
    return port.top + port.height / 2 - rect.top - rect.height / 2;
  };
  const outputOffsets = new Map([...card.querySelectorAll("[data-editor-port], [data-editor-wire]")]
    .map((element) => [element.dataset.editorPort || "manual", offset(element)]));
  return {inputOffset: offset(card.querySelector("[data-editor-input]")), outputOffsets};
}

function showNetwork(focused, model = networkModel(focused.id)) {
  const editor = graph.display === "node";
  const previousView = editor && networkView?.editor && networkView.centerId === focused.id ? networkView.viewport() : null;
  networkView?.destroy();
  graphResults = model;
  const frame = $("#networkViewport");
  const nodeHost = $("#networkNodes");
  frame.classList.toggle("network-editor", editor);
  frame.closest(".network-display").classList.toggle("has-editor", editor);
  nodeHost.style.transform = "";
  for (const control of all("#relationsPanel [data-card-only]")) control.hidden = editor;
  for (const control of all("#relationsPanel [data-editor-only]")) control.hidden = !editor;
  const works = model.nodes.map((node) => state.byId.get(node.id)).filter((work) => !comparisonReason(work));
  const scale = Math.min(1.2, 154 / Math.max(1, ...works.map((work) => work.width)),
    135 / Math.max(1, ...works.map((work) => work.height)));
  nodeHost.innerHTML = model.nodes.map((node) => editor ? editorNode(node, model) : networkCard(node, scale)).join("");
  const cards = Array.from(nodeHost.querySelectorAll("[data-network-node]"));
  const sizes = cards.map((card) => {
    return {width: card.offsetWidth, height: card.offsetHeight, ...(editor ? editorNodeGeometry(card) : {})};
  });
  const geography = editor ? positionEditorNodes(model.nodes, sizes) : positionNetwork(model.nodes, sizes);
  for (const card of cards) {
    const pos = geography.positions.get(card.dataset.networkNode);
    card.style.left = `${pos.x}px`;
    card.style.top = `${pos.y}px`;
  }
  nodeHost.insertAdjacentHTML("beforeend", geography.axis.map(({x, y, label}) =>
    `<span class="network-axis" style="left:${x}px;top:${y}px">${label}</span>`).join(""));
  networkView = networkNavigation(frame, nodeHost, model, geography.positions, sizes, scale, previousView);
  renderNetworkLegend(model);
  $("#networkSummary").textContent = `${number.format(model.nodes.length)}件を図示 ／ 中心と直接つながる資料 ${number.format(model.direct.length)}件`;
  $("#graphMore").hidden = editor || graph.limit >= 40 || model.nodes.length >= graphCapacity ||
    (graph.depth === 1 && model.direct.length < graph.limit) || model.baseCount < graph.limit;
  renderNetworkLinks(model);
}

function renderNetworkLegend(model) {
  const types = new Map(networkLineTypes());
  const keys = new Set(graph.display === "card" ? graph.modes.filter((key) => key !== "recorded") : []);
  for (const edge of model.edges) for (const link of edge.links) keys.add(networkLineKey(link));
  $("#networkLegend").innerHTML = `<div class="network-legend-colors">
    ${[...keys].map((key) => {
      const defaults = types.get(key) || networkModes.recorded;
      const {color, width} = networkLineStyle(key, defaults);
      return `<span><i style="--edge-color:${color};--edge-width:${width}px"></i>${escape(defaults[0])}</span>`;
    }).join("")}
  </div><p class="hint">実線＝資料で確認　破線＝仮説　点線＝目録・検討タグの一致
    ${graph.display === "card" && graph.image === "scale" ? "　枠の縮尺は全資料で共通。法量要確認の枠は目安です。" : ""}
    ${graph.display === "card" && graph.layout === "timeline" ? "　年代幅のある資料は開始年代に配置。" : ""}</p>`;
}

function renderNetworkLinks(model) {
  const links = model.direct.slice(0, graph.links);
  $("#networkLinks").innerHTML = links.map(([id, matches]) => {
    const work = state.byId.get(id);
    return `<li><div><strong>${detailButton(work)}</strong><span class="hint"> ${escape(artistOf(work))}</span>
      ${matches.map((match) => `<p><span class="tag">${escape(match.label)}</span>
        <span>${escape(match.detail || match.status)}</span></p>`).join("")}</div>
      <button type="button" data-graph-focus="${id}">中心にする</button></li>`;
  }).join("") || '<li class="hint">選んだ条件で直接つながる資料はありません。</li>';
  $("#graphListMore").hidden = model.direct.length <= graph.links;
}

const graphZoomRange = {min: 15, max: 250, step: 1};

function networkNavigation(frame, world, model, positions, sizes, scale, previousView) {
  const canvas = frame.querySelector("canvas");
  const pen = canvas.getContext("2d");
  const centerId = model.nodes[0].id;
  const editor = graph.display === "node";
  const points = model.nodes.map((node, index) => ({...positions.get(node.id), ...sizes[index]}));
  const pointById = new Map(model.nodes.map((node, index) => [node.id, points[index]]));
  let view = previousView || {x: 0, y: 0, zoom: 1};
  let pointer;
  let wireSource;
  let wireEnd;
  let suppressWireClick = false;
  let drawing = 0;
  const lineTypes = new Map(networkLineTypes());
  const events = new AbortController();
  const listeners = {signal: events.signal};
  const zoomSlider = $("#graphZoom");
  const measured = !editor && graph.image === "scale";
  zoomSlider.previousElementSibling.textContent = measured ? "縮尺" : "表示サイズ";

  function portPoint(point, mode) {
    return mode ? {x: point.x + point.width / 2, y: point.y + (point.outputOffsets.get(mode) || 0)}
      : {x: point.x - point.width / 2, y: point.y + point.inputOffset};
  }

  function drawWire(start, end, offset = 0) {
    const handle = Math.max(46, Math.abs(end.x - start.x) * .43);
    pen.beginPath();
    pen.moveTo(start.x, start.y);
    pen.bezierCurveTo(start.x + handle, start.y + offset, end.x - handle, end.y + offset, end.x, end.y);
    pen.stroke();
  }

  function draw() {
    drawing = 0;
    const ratio = window.devicePixelRatio || 1;
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    if (editor) frame.style.backgroundPosition = `${view.x}px ${view.y}px`;
    zoomSlider.value = Math.round(view.zoom * 100);
    showSliderValue(zoomSlider, measured ? scaleLabel(scale * view.zoom) : percentLabel(view.zoom * 100));
    const ruler = $("#graphRuler");
    ruler.hidden = !measured;
    if (measured) updateRuler(ruler, scale * view.zoom);
    pen.translate(view.x, view.y);
    pen.scale(view.zoom, view.zoom);
    for (const edge of model.edges) {
      const start = pointById.get(edge.start), end = pointById.get(edge.end);
      const yStart = start.y, yEnd = end.y;
      const distance = Math.hypot(end.x - start.x, yEnd - yStart);
      if (!distance) continue;
      const perpendicular = {x: (yEnd - yStart) / distance, y: (start.x - end.x) / distance};
      // Draw one line per relationship type while retaining all evidence.
      const kinds = new Map();
      for (const match of edge.links) {
        const key = networkLineKey(match);
        if (!kinds.has(key) || match.status === "資料で確認") kinds.set(key, match);
      }
      [...kinds].forEach(([key, link], index) => {
        const offset = ((kinds.size - 1) / 2 - index) * 13;
        const {color, width: lineWidth} = networkLineStyle(key, lineTypes.get(key) || networkModes.recorded);
        pen.strokeStyle = color;
        pen.lineWidth = lineWidth / view.zoom;
        pen.globalAlpha = editor || edge.start === centerId || edge.end === centerId ? .87 : .62;
        pen.setLineDash(link.status === "資料で確認" ? [] : link.status === "仮説" ? [8, 5] : editor ? [3, 4] : [2, 5]);
        if (editor) {
          const backwards = link.from === edge.end;
          drawWire(portPoint(backwards ? end : start, link.mode), portPoint(backwards ? start : end), offset);
          return;
        }
        pen.beginPath();
        pen.moveTo(start.x, yStart);
        pen.quadraticCurveTo((start.x + end.x) / 2 + perpendicular.x * offset,
          (yStart + yEnd) / 2 + perpendicular.y * offset, end.x, yEnd);
        pen.stroke();
      });
    }
    if (wireSource && wireEnd) {
      pen.strokeStyle = "#b6e5dd";
      pen.globalAlpha = .9;
      pen.lineWidth = 2 / view.zoom;
      pen.setLineDash([5, 3]);
      drawWire(portPoint(pointById.get(wireSource), "manual"), wireEnd);
    }
  }

  function schedule() {
    if (!drawing) drawing = requestAnimationFrame(draw);
  }
  function zoomBy(factor, x = frame.clientWidth / 2, y = frame.clientHeight / 2) {
    zoomTo(view.zoom * factor, x, y);
  }
  function zoomTo(value, x = frame.clientWidth / 2, y = frame.clientHeight / 2) {
    const zoom = Math.min(graphZoomRange.max / 100, Math.max(graphZoomRange.min / 100, value));
    if (zoom === view.zoom) return;
    view = {x: x - (x - view.x) * zoom / view.zoom, y: y - (y - view.y) * zoom / view.zoom, zoom};
    schedule();
  }
  function fit(initial = false) {
    const left = Math.min(...points.map((point) => point.x - point.width / 2));
    const right = Math.max(...points.map((point) => point.x + point.width / 2));
    const top = Math.min(...points.map((point) => point.y - point.height / 2)) - (editor || graph.layout === "radial" ? 0 : 28);
    const bottom = Math.max(...points.map((point) => point.y + point.height / 2));
    const zoom = Math.max(initial ? .59 : .15, Math.min(1, (frame.clientWidth - 42) / (right - left), (frame.clientHeight - 42) / (bottom - top)));
    view = {x: frame.clientWidth / 2 - (left + right) / 2 * zoom,
      y: frame.clientHeight / 2 - (top + bottom) / 2 * zoom, zoom};
    if (initial && (editor || graph.layout === "radial")) {
      const center = points[0];
      view.x = (editor ? Math.min(frame.clientWidth / 2, Math.max(155, frame.clientWidth * .23)) : frame.clientWidth / 2) - center.x * zoom;
      view.y = frame.clientHeight / 2 - center.y * zoom;
    }
    schedule();
  }
  function reveal(id, source) {
    const target = pointById.get(id);
    const origin = pointById.get(source);
    for (const [axis, length, viewportSize] of [["x", "width", frame.clientWidth], ["y", "height", frame.clientHeight]]) {
      const half = target[length] / 2;
      let min = target[axis] - half;
      let max = target[axis] + half;
      if (origin) {
        const totalMin = Math.min(min, origin[axis] - origin[length] / 2);
        const totalMax = Math.max(max, origin[axis] + origin[length] / 2);
        if ((totalMax - totalMin) * view.zoom < viewportSize - 50) {
          min = totalMin;
          max = totalMax;
        }
      }
      const before = min * view.zoom + view[axis];
      const after = max * view.zoom + view[axis];
      if (before < 24) view[axis] += 24 - before;
      else if (after > viewportSize - 24) view[axis] += viewportSize - 24 - after;
    }
    schedule();
  }

  function moveNode(card, dx, dy) {
    const id = card.dataset.networkNode;
    const point = pointById.get(id);
    point.x += dx;
    point.y += dy;
    editorPositions.set(id, {x: point.x, y: point.y});
    card.style.left = `${point.x}px`;
    card.style.top = `${point.y}px`;
    schedule();
  }

  function chooseWire(id) {
    wireSource = id;
    wireEnd = null;
    frame.classList.toggle("is-wiring", Boolean(id));
    for (const button of world.querySelectorAll("[data-editor-wire]")) {
      button.setAttribute("aria-pressed", button.closest("[data-network-node]").dataset.networkNode === id);
    }
    schedule();
  }

  function completeWire(input) {
    const origin = wireSource;
    const target = input?.closest("[data-network-node]").dataset.networkNode;
    chooseWire(null);
    if (origin && target && target !== origin) openEditorConnection(origin, target);
  }

  frame.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointer) return;
    const wire = editor && event.target.closest("[data-editor-wire]");
    const handle = editor && event.target.closest("[data-editor-drag]");
    if (wire) {
      suppressWireClick = false;
      pointer = {id: event.pointerId, wire, x: event.clientX, y: event.clientY};
      wire.setPointerCapture(event.pointerId);
      return;
    }
    const card = handle && (!event.target.closest("button") || event.target.closest("[data-editor-handle]"))
      ? handle.closest("[data-network-node]") : null;
    if (!card && (event.target.closest("button, a") || (editor && event.target.closest(".editor-node")))) return;
    pointer = {id: event.pointerId, card, x: event.clientX, y: event.clientY};
    frame.setPointerCapture(event.pointerId);
    frame.classList.add("dragging");
  }, listeners);
  frame.addEventListener("pointermove", (event) => {
    if (pointer?.id === event.pointerId) {
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      if (pointer.wire) {
        if (!suppressWireClick && Math.hypot(dx, dy) >= 5) {
          chooseWire(pointer.wire.closest("[data-network-node]").dataset.networkNode);
          suppressWireClick = true;
        }
      } else {
        if (pointer.card) moveNode(pointer.card, dx / view.zoom, dy / view.zoom);
        else {
          view.x += dx;
          view.y += dy;
        }
        pointer.x = event.clientX;
        pointer.y = event.clientY;
      }
    }
    if (wireSource) {
      const rect = frame.getBoundingClientRect();
      wireEnd = {x: (event.clientX - rect.left - view.x) / view.zoom, y: (event.clientY - rect.top - view.y) / view.zoom};
    } else if (!pointer) return;
    schedule();
  }, listeners);
  frame.addEventListener("pointerup", (event) => {
    if (pointer?.id === event.pointerId && pointer.wire && suppressWireClick) {
      completeWire(document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-editor-input]"));
    }
  }, listeners);
  for (const name of ["lostpointercapture", "pointercancel"]) {
    frame.addEventListener(name, () => {
      pointer = null;
      frame.classList.remove("dragging");
      if (name === "pointercancel") chooseWire(null);
    }, listeners);
  }
  frame.addEventListener("click", (event) => {
    if (!editor) return;
    const wire = event.target.closest("[data-editor-wire]");
    if (wire && (!suppressWireClick || event.detail === 0)) {
      const id = wire.closest("[data-network-node]").dataset.networkNode;
      chooseWire(id === wireSource ? null : id);
      if (wireSource) toast("接続先の作品の「入力」を選んでください。");
    }
    if (event.target.closest("[data-editor-input]") && wireSource) completeWire(event.target.closest("[data-editor-input]"));
  }, listeners);
  frame.addEventListener("wheel", (event) => {
    if (!event.deltaY) return;
    event.preventDefault();
    const rect = frame.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1);
    const factor = Math.exp(-Math.max(-150, Math.min(150, delta)) * .0015);
    zoomBy(factor, event.clientX - rect.left - frame.clientLeft, event.clientY - rect.top - frame.clientTop);
  }, {...listeners, passive: false});
  frame.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && wireSource) chooseWire(null);
    const handle = editor && event.target.closest("[data-editor-handle]");
    if (event.target !== frame && !handle) return;
    const steps = {ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48]};
    if (!steps[event.key]) return;
    event.preventDefault();
    if (handle) {
      const [dx, dy] = steps[event.key];
      const card = handle.closest("[data-network-node]");
      const step = event.shiftKey ? 1 : .25;
      moveNode(card, -dx * step, -dy * step);
      reveal(card.dataset.networkNode);
      return;
    }
    view.x += steps[event.key][0];
    view.y += steps[event.key][1];
    schedule();
  }, listeners);
  const observer = new ResizeObserver(schedule);
  observer.observe(frame);
  if (previousView) schedule();
  else fit(true);
  return {editor, centerId, viewport: () => ({...view}), reveal, zoomBy, zoomTo, fit, redraw: schedule, destroy() {
    events.abort();
    observer.disconnect();
    frame.classList.remove("dragging", "is-wiring");
    if (drawing) cancelAnimationFrame(drawing);
  }};
}

function exportNetwork() {
  const model = graphResults;
  if (!model) return;
  const fields = graph.fields.filter((key) => key !== "id").map((key) => networkFields[key]);
  const lines = [["資料番号A", "資料名A", "資料番号B", "資料名B", "関係", "確度・由来", "根拠・一致する項目", "掲載ページA", "掲載ページB",
    ...fields.flatMap(([label]) => [label + "A", label + "B"])]];
  for (const edge of model.edges) {
    const a = state.byId.get(edge.start), b = state.byId.get(edge.end);
    for (const match of edge.links) {
      lines.push([a.id, titleOf(a), b.id, titleOf(b), match.label, match.status, match.detail, a.source_url, b.source_url,
        ...fields.flatMap(([, valueOf]) => [valueOf(a), valueOf(b)])]);
    }
  }
  const quote = (value) => {
    const str = String(value);
    return `"${/^\s*[=+@-]/.test(str) ? "'" : ""}${str.replaceAll('"', '""')}"`;
  };
  const url = URL.createObjectURL(new Blob(["\ufeff", lines.map((line) => line.map(quote).join(",")).join("\r\n")],
    {type: "text/csv;charset=utf-8"}));
  const download = document.createElement("a");
  download.href = url;
  download.download = `kcua-network-${state.focus}.csv`;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
