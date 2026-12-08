"use strict";

const listPageSize = 32;
const listView = {id: "", shown: listPageSize, exportStatus: "", exporting: false, loaded: false, refresh: null};

function sharedListKeyName(id) {
  return `${reviewKey}:shared-list-key:${id}`;
}

function sharedListKey(id) {
  try { return localStorage.getItem(sharedListKeyName(id)); }
  catch { return null; }
}

function canEditList(id) {
  return !catalogAPI || Boolean(sharedListKey(id));
}

async function requestSharedLists(url, method, body, createdListId) {
  const [, , , target, , work] = url.split("/");
  const endpoint = new URL("./lists", catalogAPI);
  if (method === "GET") return fetchJSON(endpoint);
  const id = target || createdListId;
  endpoint.searchParams.set("id", id);
  if (work) endpoint.searchParams.set("work", work);
  let key = sharedListKey(id);
  if (!key && method === "POST") {
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem(sharedListKeyName(id), key); }
    catch { throw new Error("このブラウザーに共有リストの編集キーを保存できませんでした。"); }
  }
  if (!key) throw new Error("このブラウザーから操作できる共有リストを選んでください。");
  const saved = await fetchJSON(endpoint, method, body, {Authorization: `Bearer ${key}`});
  if (method === "DELETE" && !work) {
    try { localStorage.removeItem(sharedListKeyName(id)); }
    catch { /* The server has already deleted the list. */ }
  }
  return saved;
}

function readPreviousBrowserLists() {
  // Earlier versions kept private lists in IndexedDB. They remain available in the user's JSON backup.
  if (!("indexedDB" in window)) return Promise.resolve([]);
  return new Promise((resolve) => {
    const open = indexedDB.open(`${reviewKey}:lists`);
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains("review")) {
        db.close();
        resolve([]);
        return;
      }
      const transaction = db.transaction("review");
      const read = transaction.objectStore("review").get("lists");
      transaction.oncomplete = () => { db.close(); resolve(read.result || []); };
      transaction.onabort = () => { db.close(); resolve([]); };
    };
  });
}

function listName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || [...name].length > 100) throw new Error("リスト名を1〜100文字で入力してください。");
  return name;
}

function addToListButton(id, preview = false) {
  const label = catalogAPI ? "共有リストに追加" : "リストに追加";
  if (preview) return `<span class="gallery-preview-action">${label}</span>`;
  return `<button type="button" data-add-to-list="${id}" aria-haspopup="dialog">${label}</button>`;
}

function activeList() {
  return state.lists.find((list) => list.id === listView.id);
}

function selectList(id) {
  listView.id = id;
  listView.shown = listPageSize;
}

function refreshLists() {
  if (listView.refresh) return listView.refresh;
  const status = $("#listSyncStatus");
  if (catalogAPI) status.textContent = "共有リストを取得中です。";
  listView.refresh = writeTask(async () => {
    try {
      const {lists} = await request("/api/lists");
      const changed = !listView.loaded || JSON.stringify(state.lists) !== JSON.stringify(lists);
      state.lists = lists;
      listView.loaded = true;
      status.textContent = "";
      if (changed && state.route === "lists") renderLists();
    } catch (error) {
      status.textContent = catalogAPI ? "共有リストを取得できませんでした。「更新」で再試行できます。" : error.message;
      if (state.route !== "lists") toast(error.message);
    } finally {
      listView.refresh = null;
    }
  });
  return listView.refresh;
}

function listWorkMarkup(id, editable) {
  const work = visibleWork(id);
  const title = work ? titleOf(work) : "目録で資料が見つかりません";
  const image = work?.image ? `<button type="button" class="list-thumbnail" data-viewer="${id}"
    aria-label="${escape(title)}の画像を拡大">${imageMarkup(work)}</button>` :
    `<div class="list-thumbnail">${work ? imageMarkup(work) : '<span class="no-image">画像なし</span>'}</div>`;
  return `<li class="list-work">
    ${image}
    <div class="list-work-info">
      <h3>${work ? detailButton(work) : title}</h3>
      ${work ? `<p>${escape(artistOf(work))} · ${escape(dateOf(work))}</p>` : ""}
      <p class="hint">${escape(id)}${display(work?.size_label, "") ? ` · ${escape(work.size_label)}` : ""}</p>
    </div>
    <div class="list-work-actions">
      ${work ? addToListButton(id) : ""}
      ${editable ? `<button type="button" class="quiet" data-remove-list-work="${id}"
        aria-label="${escape(work ? title : id)}をこのリストから外す">外す</button>` : ""}
    </div>
  </li>`;
}

function renderLists() {
  let list = activeList();
  if (!list && (!catalogAPI || listView.loaded)) {
    list = state.lists[0];
    selectList(list?.id || "");
  }
  const navigation = $("#listNavigation");
  navigation.hidden = !list;
  navigation.innerHTML = state.lists.map(({id, name, works}) => `
    <button type="button" data-select-list="${id}" aria-pressed="${id === listView.id}">
      <span>${escape(name)}</span><small>${number.format(works.length)}件</small>
    </button>`).join("");
  const content = $("#listContent");
  if (!list) {
    content.innerHTML = catalogAPI && !listView.loaded ? "" :
      `<div class="empty">「${$("#newList").textContent}」からリストを作成できます。</div>`;
    return;
  }
  const pending = state.quarantine === null && list.works.some((id) => !state.byId.has(id));
  if (pending && !state.quarantineError) loadQuarantine();
  const editable = canEditList(list.id);
  const disabled = !list.works.length || pending || listView.exporting ? "disabled" : "";
  content.innerHTML = `<div class="list-summary">
    <div><h2>${escape(list.name)}</h2><p class="hint">${number.format(list.works.length)}件</p></div>
    ${editable ? `<div class="toolbar list-summary-actions">
      <button type="button" class="quiet" data-rename-list aria-haspopup="dialog">名前を変更</button>
      <button type="button" class="quiet" data-delete-list>リストを削除</button>
    </div>` : ""}
  </div>
  <div class="toolbar list-export" role="group" aria-label="リストの書き出し">
    <span>書き出し</span>
    <button type="button" data-list-export="pdf" ${disabled}>PDF</button>
    <button type="button" data-list-export="jpg" ${disabled}>JPG</button>
    <button type="button" data-list-export="csv" ${disabled}>CSV</button>
  </div>
  <p id="listExportStatus" class="hint" role="status">${escape(listView.exportStatus)}</p>
  ${pending ? `<div class="empty">${state.quarantineError
    ? '一部の資料を読み込めませんでした。 <button type="button" data-retry-list-works>再読み込み</button>'
    : "資料を読み込んでいます。"}</div>` : ""}
  ${list.works.length ? `<ul class="list-works">${list.works.slice(0, listView.shown)
    .filter((id) => !pending || state.byId.has(id)).map((id) => listWorkMarkup(id, editable)).join("")}</ul>` :
    `<div class="empty">${editable ? `各画面の「${catalogAPI ? "共有リストに追加" : "リストに追加"}」から資料を保存できます。` : "この共有リストには資料がありません。"}</div>`}
  ${!pending && list.works.length > listView.shown
    ? '<button type="button" class="load-more" data-more-list-works>さらに表示</button>' : ""}`;
}

function updateListDialog() {
  const form = $("#listForm");
  const picking = !$("#listPickerLabel").hidden;
  const naming = !picking || !form.elements.list.value;
  $("#listNameLabel").hidden = !naming;
  form.elements.name.disabled = !naming;
  form.elements.name.required = naming;
  $("#saveList").textContent = form.dataset.rename ? "名前を保存" :
    catalogAPI ? (form.dataset.work && !naming ? "追加" : "共有リストを保存") :
      form.dataset.work ? (naming ? "作成して追加" : "追加") : "作成";
}

async function openListDialog({work, list, create = false}) {
  if (!work && !list && !create) return;
  if (work && catalogAPI && !listView.loaded) await refreshLists();
  const dialog = $("#listDialog");
  if (dialog.open) return;
  const form = $("#listForm");
  const editable = work ? state.lists.filter(({id}) => canEditList(id)) : [];
  const selected = editable.find(({id}) => id === listView.id) || editable[0];
  delete form.dataset.createdId;
  form.dataset.work = work?.id || "";
  form.dataset.rename = list?.id || "";
  $("#listDialogTitle").textContent = work ? (catalogAPI ? "共有リストに追加" : "リストに追加") :
    list ? "リスト名を変更" : (catalogAPI ? "共有リストを作成" : "新規リスト");
  $("#listDialogWork").hidden = !work;
  $("#listDialogWork").textContent = work ? `${titleOf(work)}（${work.id}）` : "";
  $("#listPickerLabel").hidden = !editable.length;
  $("#listDialogError").hidden = true;
  form.elements.name.value = list?.name || "";
  form.elements.list.innerHTML = work ? options([
    ...editable.map(({id, name, works}) => [id, name + (works.includes(work.id) ? "（追加済み）" : "")]),
    ["", catalogAPI ? "新しい共有リストを作成" : "新しいリストを作成"],
  ], selected?.id || "") : "";
  updateListDialog();
  dialog.showModal();
  if (form.elements.name.disabled) form.elements.list.focus();
  else form.elements.name.select();
}

function saveListForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const work = form.dataset.work;
  const rename = form.dataset.rename;
  const destination = work && form.elements.list.value;
  const nameInput = form.elements.name.disabled ? null : form.elements.name.value;
  const errorText = $("#listDialogError");
  const dialog = $("#listDialog");
  const submit = $("#saveList");
  if (submit.disabled) return;
  errorText.hidden = true;
  submit.disabled = true;
  $("#closeListDialog").disabled = true;
  writeTask(async () => {
    try {
      const name = nameInput === null ? "" : listName(nameInput);
      const alreadySaved = state.lists.find((list) => list.id === destination)?.works.includes(work);
      if (catalogAPI && !rename && !destination) form.dataset.createdId ||= crypto.randomUUID();
      const saved = rename ? await request(`/api/lists/${rename}`, "PUT", {name}) :
        destination ? await request(`/api/lists/${destination}/works/${work}`, "PUT") :
          await request("/api/lists", "POST", work ? {name, work} : {name}, form.dataset.createdId);
      state.lists = saved.lists;
      listView.loaded = true;
      $("#listSyncStatus").textContent = "";
      const savedList = state.lists.find((list) => list.id === saved.id);
      dialog.close();
      if (state.route !== "lists" || !work) {
        if (listView.id !== saved.id) selectList(saved.id);
      }
      if (state.route === "lists") {
        renderLists();
        if (work) $(`[data-add-to-list="${work}"]`)?.focus({preventScroll: true});
        else $(`[data-select-list="${saved.id}"]`)?.focus();
      }
      const feedback = work
        ? `「${savedList.name}」に${alreadySaved ? "追加済みです。" : "追加しました。"}`
        : rename ? "リスト名を変更しました。" : `「${savedList.name}」を作成しました。`;
      toast(feedback);
    } catch (error) {
      errorText.textContent = error.message;
      errorText.hidden = false;
    } finally {
      submit.disabled = false;
      $("#closeListDialog").disabled = false;
    }
  });
}

async function downloadActiveList(format, list) {
  if (listView.exporting) return;
  listView.exporting = true;
  const setStatus = (message) => {
    listView.exportStatus = message;
    const status = $("#listExportStatus");
    if (status) status.textContent = message;
  };
  setStatus("書き出しの準備中です。");
  for (const button of all("[data-list-export]")) button.disabled = true;
  try {
    const works = list.works.map((id) => visibleWork(id) || {id, title: "目録で資料が見つかりません"});
    const result = await exportSavedList(format, list.name, works, setStatus);
    setStatus(result);
    toast(result);
  } catch (error) {
    setStatus(error.message || "リストを書き出せませんでした。");
    toast(listView.exportStatus);
  } finally {
    listView.exporting = false;
    if (state.route === "lists") {
      renderLists();
      if (listView.id === list.id) $(`[data-list-export="${format}"]`)?.focus({preventScroll: true});
    }
  }
}

function bindLists() {
  $("#listForm").addEventListener("submit", saveListForm);
  $("#listPicker").addEventListener("change", updateListDialog);
  $("#closeListDialog").addEventListener("click", () => $("#listDialog").close());
  $("#listDialog").addEventListener("cancel", (event) => {
    if ($("#saveList").disabled) event.preventDefault();
  });
  $("#newList").addEventListener("click", () => openListDialog({create: true}));
  $("#refreshSharedLists").addEventListener("click", refreshLists);
  if (catalogAPI) {
    $("#listsHeadingTitle").textContent = "共有リスト";
    $('[data-route="lists"] .list-nav-label').textContent = "共有リスト";
    $("#newList").textContent = "共有リストを作成";
    $("#refreshSharedLists").hidden = false;
    $("#listSharingNotice").hidden = false;
    $("#viewerAddToList").textContent = "共有リストに追加";
    window.addEventListener("focus", () => {
      if (state.route === "lists") refreshLists();
    });
  }
  $("#listsPanel").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const action = button.dataset;
    const list = activeList();
    if (action.selectList) {
      selectList(action.selectList);
      if (!listView.exporting) listView.exportStatus = "";
      renderLists();
      $(`[data-select-list="${listView.id}"]`)?.focus();
    }
    if (action.moreListWorks !== undefined) {
      const shown = listView.shown;
      listView.shown += listPageSize;
      renderLists();
      all(".list-work")[shown]?.querySelector(".list-work-info button, .list-work-actions button")?.focus();
    }
    if (action.retryListWorks !== undefined) {
      loadQuarantine();
      renderLists();
    }
    if (!list) return;
    if (action.listExport) downloadActiveList(action.listExport, list);
    if (!canEditList(list.id)) return;
    if (action.renameList !== undefined) openListDialog({list});
    if (action.deleteList !== undefined && window.confirm(`「${list.name}」を削除しますか？`)) {
      writeTask(async () => {
        const saved = await request(`/api/lists/${list.id}`, "DELETE");
        state.lists = saved.lists;
        if (state.route === "lists") {
          renderLists();
          $("#newList").focus();
        }
        toast("リストを削除しました。");
      });
    }
    if (action.removeListWork) writeTask(async () => {
      const {lists} = await request(`/api/lists/${list.id}/works/${action.removeListWork}`, "DELETE");
      state.lists = lists;
      if (state.route === "lists") {
        const index = list.works.indexOf(action.removeListWork);
        renderLists();
        const buttons = all("[data-remove-list-work]");
        (buttons[Math.min(index, buttons.length - 1)] || $("[data-rename-list]"))?.focus({preventScroll: true});
      }
      toast("リストから外しました。");
    });
  });
}
