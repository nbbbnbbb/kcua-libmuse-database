"use strict";

const listPageSize = 32;
const listView = {id: "", shown: listPageSize, exportStatus: "", exporting: false, loaded: false, refresh: null};
const listDragType = "application/x-kcua-list-work";

async function requestSharedLists(url, method, body, createdListId) {
  const [, , , target, , work] = url.split("/");
  const endpoint = new URL("./lists", catalogAPI);
  if (method === "GET") return fetchJSON(endpoint);
  const id = target || createdListId;
  endpoint.searchParams.set("id", id);
  if (work) endpoint.searchParams.set("work", work);
  if (method === "PUT" && work && body) {
    endpoint.searchParams.set("from", body.source);
    endpoint.searchParams.set("mode", body.mode);
    return fetchJSON(endpoint, method);
  }
  return fetchJSON(endpoint, method, body);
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

const checkedWorks = new Set();
let lastMoveTarget = "";

function previousMoveTarget() {
  try { return localStorage.getItem(reviewKey + ":last-move") || lastMoveTarget; }
  catch { return lastMoveTarget; }
}

function rememberMoveTarget(id) {
  lastMoveTarget = id;
  try { localStorage.setItem(reviewKey + ":last-move", id); } catch {}
}

function updateListSelection() {
  const button = $("#listBatchTransfer");
  const remove = $("#listBatchRemove");
  if (!remove) return;
  const boxes = all("[data-check-work]");
  for (const box of boxes) box.checked = checkedWorks.has(box.dataset.checkWork);
  const master = $("#listCheckVisible");
  master.checked = boxes.length > 0 && boxes.every(box => box.checked);
  master.indeterminate = !master.checked && checkedWorks.size > 0;
  master.disabled = !boxes.length;
  if (button) {
    button.disabled = !checkedWorks.size;
    button.textContent = checkedWorks.size ? `選択した${checkedWorks.size}件を移動` : "まとめて移動";
  }
  remove.disabled = !checkedWorks.size;
  remove.textContent = checkedWorks.size ? `選択した${checkedWorks.size}件を外す` : "まとめて外す";
  $("#listClearChecked").disabled = !checkedWorks.size;
}

function selectList(id) {
  if (id !== listView.id) checkedWorks.clear();
  if (catalogAPI) listLikes.resetFilter();
  listView.id = id;
  listView.shown = listPageSize;
}

function refreshLists() {
  if (listView.refresh) return listView.refresh;
  const status = $("#listSyncStatus");
  if (catalogAPI) status.textContent = "共有リストを取得中です。";
  listView.refresh = writeTask(async () => {
    try {
      const [{lists}, votesChanged] = await Promise.all([
        request("/api/lists"),
        catalogAPI && state.route === "lists" && listLikes.refresh(),
      ]);
      const changed = votesChanged || !listView.loaded || JSON.stringify(state.lists) !== JSON.stringify(lists);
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

function listWorkMarkup(id, transferable) {
  const work = visibleWork(id);
  const title = work ? titleOf(work) : "目録で資料が見つかりません";
  const image = work?.image ? `<button type="button" class="list-thumbnail" data-viewer="${id}"
    aria-label="${escape(title)}の画像を拡大">${imageMarkup(work)}</button>` :
    `<div class="list-thumbnail">${work ? imageMarkup(work) : '<span class="no-image">画像なし</span>'}</div>`;
  return `<li class="list-work"${transferable ? ` data-list-work="${id}" draggable="true"` : ""}>
    ${image}
    <div class="list-work-info">
      ${catalogAPI ? `<label class="checkbox list-check"><input type="checkbox" data-check-work="${id}" aria-label="${escape(work ? title : id)}を選択">選択</label>` : ""}
      <h3>${work ? detailButton(work) : title}</h3>
      ${work ? `<p>${escape(artistOf(work))} · ${escape(dateOf(work))}</p>` : ""}
      <p class="hint">${escape(id)}${display(work?.size_label, "") ? ` · ${escape(work.size_label)}` : ""}</p>
      ${catalogAPI ? listLikes.row(listView.id, id, title) : ""}
    </div>
    <div class="list-work-actions">
      ${work ? addToListButton(id) : ""}
      ${transferable ? `<button type="button" class="quiet list-transfer" data-list-transfer="${id}" aria-haspopup="dialog"
        aria-label="${escape(work ? title : id)}を別のリストに移動・コピー">移動・コピー</button>` : ""}
      <button type="button" class="quiet" data-remove-list-work="${id}"
        aria-label="${escape(work ? title : id)}をこのリストから外す">外す</button>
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
  const lists = catalogAPI ? listLikes.orderedLists(state.lists) : state.lists;
  navigation.innerHTML = (catalogAPI ? listLikes.listSort() : "") + lists.map(({id, name, works}) => `
    <button type="button" data-select-list="${id}" aria-pressed="${id === listView.id}">
      <span>${escape(name)}</span><small>${catalogAPI ? listLikes.listTotal({id, works}) : ""}${number.format(works.length)}件</small>
    </button>`).join("");
  const content = $("#listContent");
  const selectable = Boolean(catalogAPI && list?.works.length);
  const transferable = selectable && state.lists.length > 1;
  $("#listTransferHint").hidden = !transferable;
  if (!list) {
    content.innerHTML = catalogAPI && !listView.loaded ? "" :
      `<div class="empty">「${$("#newList").textContent}」からリストを作成できます。</div>`;
    return;
  }
  const ordered = catalogAPI ? listLikes.orderedWorks(list) : list.works;
  const pending = state.quarantine === null && list.works.some((id) => !state.byId.has(id));
  const shownWorks = ordered.slice(0, listView.shown).filter(id => !pending || state.byId.has(id));
  const visibleIds = new Set(shownWorks);
  for (const id of checkedWorks) if (!selectable || !visibleIds.has(id)) checkedWorks.delete(id);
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
  ${catalogAPI ? listLikes.controls(list, ordered.length) : ""}
  ${selectable ? `<div class="toolbar list-batch" role="group" aria-label="選択した作品の操作">
    <label class="checkbox"><input type="checkbox" id="listCheckVisible">表示分を全選択</label>
    ${transferable ? '<button type="button" class="primary" id="listBatchTransfer" aria-haspopup="dialog" disabled>まとめて移動</button>' : ""}
    <button type="button" class="quiet" id="listBatchRemove" aria-haspopup="dialog" disabled>まとめて外す</button>
    <button type="button" class="quiet" id="listClearChecked" disabled>選択解除</button>
  </div>` : ""}
  <p id="listExportStatus" class="hint" role="status">${escape(listView.exportStatus)}</p>
  ${pending ? `<div class="empty">${state.quarantineError
    ? '一部の資料を読み込めませんでした。 <button type="button" data-retry-list-works>再読み込み</button>'
    : "資料を読み込んでいます。"}</div>` : ""}
  ${list.works.length ? `<ul class="list-works">${shownWorks.map((id) => listWorkMarkup(id, transferable)).join("")}</ul>` :
    `<div class="empty">各画面の「${catalogAPI ? "共有リストに追加" : "リストに追加"}」から資料を保存できます。</div>`}
  ${!pending && ordered.length > listView.shown
    ? '<button type="button" class="load-more" data-more-list-works>さらに表示</button>' : ""}`;
  if (selectable) updateListSelection();
}

function updateListDialog() {
  const form = $("#listForm");
  const picking = !$("#listPickerLabel").hidden;
  const naming = !picking || !form.elements.list.value;
  $("#listNameLabel").hidden = !naming;
  form.elements.name.disabled = !naming;
  form.elements.name.required = naming;
  $("#saveList").textContent = form.dataset.source ? (form.elements.mode.value === "move" ? "移動" : "コピー") :
    form.dataset.rename ? "名前を保存" :
    catalogAPI ? (form.dataset.work && !naming ? "追加" : "共有リストを保存") :
      form.dataset.work ? (naming ? "作成して追加" : "追加") : "作成";
}

async function openListDialog({work, list, create = false, source, destination, batch}) {
  if (!work && !list && !create) return;
  if (work && catalogAPI && !source) await refreshLists();
  const dialog = $("#listDialog");
  if (dialog.open) return;
  const form = $("#listForm");
  const destinations = work ? state.lists.filter(({id}) => id !== source) : [];
  if (source && (!destinations.length || (destination && !destinations.some(({id}) => id === destination)))) return;
  const preferred = destination || (source ? previousMoveTarget() : listView.id);
  const selected = destinations.find(({id}) => id === preferred) || destinations[0];
  form.batchWorks = batch;
  if (source && selected) destinations.unshift(...destinations.splice(destinations.indexOf(selected), 1));
  delete form.dataset.createdId;
  form.dataset.work = work?.id || "";
  form.dataset.rename = list?.id || "";
  form.dataset.source = source || "";
  $("#listDialogTitle").textContent = source ? "別の共有リストに移動・コピー" :
    work ? (catalogAPI ? "共有リストに追加" : "リストに追加") :
    list ? "リスト名を変更" : (catalogAPI ? "共有リストを作成" : "新規リスト");
  $("#listDialogWork").hidden = !work;
  $("#listDialogWork").textContent = batch ? `「${activeList().name}」から選択した${batch.length}件` : work ? `${titleOf(work)}（${work.id}）` : "";
  $("#listPickerLabel").hidden = !destinations.length;
  $("#listTransferModeLabel").hidden = !source;
  form.elements.mode.disabled = !source;
  form.elements.mode.value = source ? "move" : "copy";
  $("#listDialogError").hidden = true;
  form.elements.name.value = list?.name || "";
  form.elements.list.innerHTML = work ? options([
    ...destinations.map(({id, name, works}) => {
      const existing = batch ? batch.filter(key => works.includes(key)).length : 0;
      return [id, name + (batch ? (existing ? `（${existing}件追加済み）` : "") : works.includes(work.id) ? "（追加済み）" : "")];
    }),
    ...(!source ? [["", catalogAPI ? "新しい共有リストを作成" : "新しいリストを作成"]] : []),
  ], selected?.id || "") : "";
  updateListDialog();
  dialog.showModal();
  if (destination) form.elements.mode.focus();
  else if (form.elements.name.disabled) form.elements.list.focus();
  else form.elements.name.select();
}

function saveListForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const work = form.dataset.work;
  const rename = form.dataset.rename;
  const source = form.dataset.source;
  const transfer = source ? {source, mode: form.elements.mode.value} : undefined;
  const destination = work && form.elements.list.value;
  const batch = source && form.batchWorks;
  let completed = 0;
  const nameInput = form.elements.name.disabled ? null : form.elements.name.value;
  const errorText = $("#listDialogError");
  const dialog = $("#listDialog");
  const submit = $("#saveList");
  if (submit.disabled) return;
  errorText.hidden = true;
  submit.disabled = true;
  $("#closeListDialog").disabled = true;
  if (source) form.elements.list.disabled = form.elements.mode.disabled = true;
  writeTask(async () => {
    try {
      const name = nameInput === null ? "" : listName(nameInput);
      const alreadySaved = state.lists.find((list) => list.id === destination)?.works.includes(work);
      if (catalogAPI && !rename && !destination) form.dataset.createdId ||= crypto.randomUUID();
      let saved;
      if (batch) {
        for (const id of batch) {
          submit.textContent = `${transfer.mode === "move" ? "移動" : "コピー"}中　${completed + 1} / ${batch.length}`;
          saved = await request(`/api/lists/${destination}/works/${id}`, "PUT", transfer);
          state.lists = saved.lists;
          checkedWorks.delete(id);
          completed++;
          if (completed === 1 && transfer.mode === "move") rememberMoveTarget(destination);
        }
      } else saved = rename ? await request(`/api/lists/${rename}`, "PUT", {name}) :
        destination ? await request(`/api/lists/${destination}/works/${work}`, "PUT", transfer) :
          await request("/api/lists", "POST", work ? {name, work} : {name}, form.dataset.createdId);
      state.lists = saved.lists;
      if (!batch && transfer?.mode === "move") rememberMoveTarget(destination);
      listView.loaded = true;
      $("#listSyncStatus").textContent = "";
      const savedList = state.lists.find((list) => list.id === saved.id);
      dialog.close();
      if (state.route !== "lists" || !work) {
        if (listView.id !== saved.id) selectList(saved.id);
      }
      if (state.route === "lists") {
        renderLists();
        if (source) {
          const target = $(`[data-list-transfer="${work}"]`) || $(`[data-select-list="${listView.id}"]`);
          target?.focus({preventScroll: true});
        } else if (work) $(`[data-add-to-list="${work}"]`)?.focus({preventScroll: true});
        else $(`[data-select-list="${saved.id}"]`)?.focus();
      }
      const feedback = batch ? `「${savedList.name}」に${completed}件を${transfer.mode === "move" ? "移動" : "コピー"}しました。` : transfer
        ? `「${savedList.name}」に${transfer.mode === "move" ? "移動しました。" : alreadySaved ? "追加済みです。" : "コピーしました。"}`
        : work
        ? `「${savedList.name}」に${alreadySaved ? "追加済みです。" : "追加しました。"}`
        : rename ? "リスト名を変更しました。" : `「${savedList.name}」を作成しました。`;
      toast(feedback);
    } catch (error) {
      if (batch) {
        form.batchWorks = batch.slice(completed);
        form.dataset.work = form.batchWorks[0];
        form.elements.list.innerHTML = options(state.lists.filter(l => l.id !== source).map(l => [l.id, l.name]), destination);
        $("#listDialogWork").textContent = `${batch.length}件中${completed}件完了。残り${form.batchWorks.length}件`;
        if (state.route === "lists") renderLists();
      }
      errorText.textContent = error.message;
      errorText.hidden = false;
    } finally {
      if (source) {
        form.elements.list.disabled = form.elements.mode.disabled = false;
        updateListDialog();
      }
      submit.disabled = false;
      $("#closeListDialog").disabled = false;
    }
  });
}

function openListTransfer(work, source, destination, batch) {
  openListDialog({work: visibleWork(work) || {id: work, title: "目録で資料が見つかりません"}, source, destination, batch});
}

function bindListTransfers() {
  const panel = $("#listsPanel");
  const navigation = $("#listNavigation");
  panel.addEventListener("change", ({target}) => {
    if (target.id === "listCheckVisible") {
      checkedWorks.clear();
      if (target.checked) for (const box of all("[data-check-work]")) checkedWorks.add(box.dataset.checkWork);
    } else if (target.dataset.checkWork) {
      if (target.checked) checkedWorks.add(target.dataset.checkWork);
      else checkedWorks.delete(target.dataset.checkWork);
    } else return;
    updateListSelection();
  });
  let drag = null;
  let highlighted = null;
  const highlight = (target) => {
    if (highlighted === target) return;
    highlighted?.classList.remove("list-drop-hover");
    highlighted = target;
    highlighted?.classList.add("list-drop-hover");
  };
  const endDrag = () => {
    drag = null;
    highlight(null);
    for (const target of navigation.querySelectorAll(".list-drop-target")) target.classList.remove("list-drop-target");
  };
  panel.addEventListener("dragstart", (event) => {
    const row = event.target.closest("[data-list-work]");
    if (!row || !event.dataTransfer) return;
    const source = listView.id;
    drag = {source, work: row.dataset.listWork};
    event.dataTransfer.clearData();
    event.dataTransfer.setData(listDragType, drag.work);
    event.dataTransfer.effectAllowed = "move";
    for (const target of navigation.querySelectorAll("[data-select-list]")) {
      target.classList.toggle("list-drop-target", target.dataset.selectList !== source);
    }
  });
  document.addEventListener("dragend", () => { if (drag) endDrag(); });
  const dropTarget = (event) => {
    if (!drag || !event.dataTransfer?.types.includes(listDragType)) return null;
    const target = event.target.closest("[data-select-list]");
    return target && target.dataset.selectList !== drag.source ? target : null;
  };
  navigation.addEventListener("dragover", (event) => {
    const target = dropTarget(event);
    highlight(target);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  });
  navigation.addEventListener("dragleave", (event) => {
    if (!navigation.contains(event.relatedTarget)) highlight(null);
  });
  navigation.addEventListener("drop", (event) => {
    const target = dropTarget(event);
    if (!target) return;
    event.preventDefault();
    const {work, source} = drag;
    endDrag();
    const batch = checkedWorks.has(work) && checkedWorks.size > 1 ? [...checkedWorks] : undefined;
    openListTransfer(work, source, target.dataset.selectList, batch);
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
    const ordered = catalogAPI ? listLikes.orderedWorks(list) : list.works;
    const works = ordered.map((id) => visibleWork(id) || {id, title: "目録で資料が見つかりません"});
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

function confirmListRemoval(list, ids) {
  const dialog = $("#removeWorksDialog");
  if (!ids.length || dialog.open) return;
  const cancel = $("#cancelRemoveWorks");
  const confirm = $("#confirmRemoveWorks");
  const status = $("#removeWorksStatus");
  const pending = ids.slice();
  const preview = () => {
    $("#removeWorksQuestion").textContent = `「${list.name}」から以下の${pending.length}件を外しますか？`;
    $("#removeWorksPreview").innerHTML = pending.map(id => {
      const work = visibleWork(id);
      return `<li>${work ? escape(titleOf(work)) + "　" : ""}${escape(id)}</li>`;
    }).join("");
    confirm.textContent = `${pending.length}件を外す`;
  };
  $("#removeWorksNotice").hidden = !catalogAPI;
  status.textContent = "";
  preview();
  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => { if (confirm.disabled) event.preventDefault(); };
  confirm.onclick = () => {
    if (confirm.disabled || !pending.length) return;
    confirm.disabled = cancel.disabled = true;
    writeTask(async () => {
      try {
        while (pending.length) {
          const id = pending[0];
          status.textContent = `処理中　${ids.length - pending.length + 1} / ${ids.length}`;
          const {lists} = await request(`/api/lists/${list.id}/works/${id}`, "DELETE");
          state.lists = lists;
          pending.shift();
          if (listView.id === list.id) checkedWorks.delete(id);
        }
        dialog.close();
        toast(`「${list.name}」から${ids.length}件を外しました。`);
      } catch (error) {
        preview();
        status.textContent = `${ids.length}件中${ids.length - pending.length}件完了。残り${pending.length}件です。${error.message}`;
      } finally {
        confirm.disabled = cancel.disabled = false;
        if (state.route === "lists") {
          renderLists();
          if (!dialog.open && listView.id === list.id) {
            const index = (catalogAPI ? listLikes.orderedWorks(list) : list.works).indexOf(ids[0]);
            const buttons = all("[data-remove-list-work]");
            (buttons[Math.min(index, buttons.length - 1)] || $("[data-rename-list]"))?.focus({preventScroll: true});
          }
        }
      }
    });
  };
  dialog.showModal();
}

function bindLists() {
  $("#listForm").addEventListener("submit", saveListForm);
  $("#listPicker").addEventListener("change", updateListDialog);
  $("#listTransferMode").addEventListener("change", updateListDialog);
  $("#closeListDialog").addEventListener("click", () => $("#listDialog").close());
  $("#listDialog").addEventListener("cancel", (event) => {
    if ($("#saveList").disabled) event.preventDefault();
  });
  $("#newList").addEventListener("click", () => openListDialog({create: true}));
  $("#refreshSharedLists").addEventListener("click", refreshLists);
  if (catalogAPI) {
    listLikes.bind();
    bindListTransfers();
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
    if (button.id === "listClearChecked") {
      checkedWorks.clear();
      updateListSelection();
    }
    if ((button.id === "listBatchTransfer" || button.id === "listBatchRemove") && checkedWorks.size) {
      const batch = all("[data-check-work]").filter(box => box.checked).map(box => box.dataset.checkWork);
      if (button.id === "listBatchRemove") confirmListRemoval(list, batch);
      else if (batch.length) openListTransfer(batch[0], list.id, undefined, batch);
    }
    if (action.listTransfer) openListTransfer(action.listTransfer, list.id);
    if (action.listExport) downloadActiveList(action.listExport, list);
    if (action.renameList !== undefined) openListDialog({list});
    if (action.deleteList !== undefined && window.confirm(`「${list.name}」を削除しますか？${
      catalogAPI ? "\n公開版を使う全員の一覧から削除されます。" : ""
    }`)) {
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
    if (action.removeListWork) confirmListRemoval(list, [action.removeListWork]);
  });
}
