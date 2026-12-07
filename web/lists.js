"use strict";

const listPageSize = 32;
const listView = {id: "", shown: listPageSize, exportStatus: "", exporting: false};
let listDatabase;
let listChanges;

function openListDatabase() {
  if (!listDatabase) {
    listDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open(`${reviewKey}:lists`, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("review");
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          listDatabase = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(() => {
      listDatabase = null;
      throw new Error("このブラウザーのリスト保存領域を開けませんでした。");
    });
  }
  return listDatabase;
}

async function requestBrowserLists(url, method, body) {
  const db = await openListDatabase();
  const writing = method !== "GET";
  return new Promise((resolve, reject) => {
    // Read and write under one transaction so concurrent tabs cannot overwrite each other.
    const transaction = db.transaction("review", writing ? "readwrite" : "readonly");
    const store = transaction.objectStore("review");
    const read = store.get("lists");
    let result, failure;
    read.onsuccess = () => {
      try {
        result = updateBrowserLists(read.result || [], url, method, body);
        if (writing) store.put(result.lists, "lists");
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.onabort = () => reject(failure || new Error(writing
      ? "このブラウザーのリストを保存できませんでした。"
      : "このブラウザーのリストを読み込めませんでした。"));
    transaction.oncomplete = () => {
      if (writing) listChanges?.postMessage(null);
      resolve(result);
    };
  });
}

function listName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || [...name].length > 100) throw new Error("リスト名を1〜100文字で入力してください。");
  return name;
}

function addListWork(list, work) {
  if (!state.byId.has(work) && !state.quarantineById.has(work)) throw new Error("資料が見つかりません。");
  if (!list.works.includes(work)) list.works.push(work);
}

function updateBrowserLists(lists, url, method, body) {
  if (url === "/api/lists" && method === "GET") return {lists};
  if (url === "/api/lists" && method === "POST") {
    const list = {id: crypto.randomUUID(), name: listName(body.name), works: []};
    if (body.work != null) addListWork(list, body.work);
    lists.push(list);
    return {id: list.id, lists};
  }
  const match = url.match(/^\/api\/lists\/([0-9a-f-]{36})(?:\/works\/([0-9]+))?$/);
  if (match && ["PUT", "DELETE"].includes(method)) {
    const [, id, work] = match;
    const index = lists.findIndex((list) => list.id === id);
    if (index < 0) throw new Error("リストが見つかりません。");
    const list = lists[index];
    if (method === "PUT") {
      if (work) addListWork(list, work);
      else list.name = listName(body.name);
    } else if (work) {
      list.works = list.works.filter((saved) => saved !== work);
    } else {
      lists.splice(index, 1);
    }
    return {id, lists};
  }
  throw new Error("この操作を実行できませんでした。");
}

function addToListButton(id, preview = false) {
  if (preview) return '<span class="gallery-preview-action">リストに追加</span>';
  return `<button type="button" data-add-to-list="${id}" aria-haspopup="dialog">リストに追加</button>`;
}

function activeList() {
  return state.lists.find((list) => list.id === listView.id);
}

function selectList(id) {
  listView.id = id;
  listView.shown = listPageSize;
}

function refreshLists() {
  writeTask(async () => {
    const {lists} = await request("/api/lists");
    if (JSON.stringify(state.lists) === JSON.stringify(lists)) return;
    state.lists = lists;
    if (state.route === "lists") renderLists();
  });
}

function listWorkMarkup(id) {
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
      <button type="button" class="quiet" data-remove-list-work="${id}"
        aria-label="${escape(work ? title : id)}をこのリストから外す">外す</button>
    </div>
  </li>`;
}

function renderLists() {
  let list = activeList();
  if (!list) {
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
    content.innerHTML = '<div class="empty">「新規リスト」でリストを作成できます。</div>';
    return;
  }
  const pending = state.quarantine === null && list.works.some((id) => !state.byId.has(id));
  if (pending && !state.quarantineError) loadQuarantine();
  const disabled = !list.works.length || pending || listView.exporting ? "disabled" : "";
  content.innerHTML = `<div class="list-summary">
    <div><h2>${escape(list.name)}</h2><p class="hint">${number.format(list.works.length)}件</p></div>
    <div class="toolbar list-summary-actions">
      <button type="button" class="quiet" data-rename-list aria-haspopup="dialog">名前を変更</button>
      <button type="button" class="quiet" data-delete-list>リストを削除</button>
    </div>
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
    .filter((id) => !pending || state.byId.has(id)).map(listWorkMarkup).join("")}</ul>` :
    '<div class="empty">各画面の「リストに追加」から資料を保存できます。</div>'}
  ${!pending && list.works.length > listView.shown
    ? '<button type="button" class="load-more" data-more-list-works>さらに表示</button>' : ""}`;
}

function updateListDialog() {
  const form = $("#listForm");
  const picking = Boolean(form.dataset.work && state.lists.length);
  const naming = !picking || !form.elements.list.value;
  $("#listNameLabel").hidden = !naming;
  form.elements.name.disabled = !naming;
  form.elements.name.required = naming;
  $("#saveList").textContent = form.dataset.rename ? "名前を保存" :
    form.dataset.work ? (naming ? "作成して追加" : "追加") : "作成";
}

function openListDialog({work, list, create = false}) {
  if (!work && !list && !create) return;
  const dialog = $("#listDialog");
  if (dialog.open) return;
  const form = $("#listForm");
  form.dataset.work = work?.id || "";
  form.dataset.rename = list?.id || "";
  $("#listDialogTitle").textContent = work ? "リストに追加" : list ? "リスト名を変更" : "新規リスト";
  $("#listDialogWork").hidden = !work;
  $("#listDialogWork").textContent = work ? `${titleOf(work)}（${work.id}）` : "";
  $("#listPickerLabel").hidden = !work || !state.lists.length;
  $("#listDialogError").hidden = true;
  form.elements.name.value = list?.name || "";
  form.elements.list.innerHTML = work ? options([
    ...state.lists.map(({id, name, works}) => [id, name + (works.includes(work.id) ? "（追加済み）" : "")]),
    ["", "新しいリストを作成"],
  ], listView.id || state.lists[0]?.id || "") : "";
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
      const saved = rename ? await request(`/api/lists/${rename}`, "PUT", {name}) :
        destination ? await request(`/api/lists/${destination}/works/${work}`, "PUT") :
          await request("/api/lists", "POST", work ? {name, work} : {name});
      state.lists = saved.lists;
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
    if (action.renameList !== undefined) openListDialog({list});
    if (action.listExport) downloadActiveList(action.listExport, list);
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
  if (catalogAPI && "BroadcastChannel" in window) {
    listChanges = new BroadcastChannel(`${reviewKey}:lists`);
    listChanges.addEventListener("message", refreshLists);
  }
}
