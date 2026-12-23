"use strict";

// Keep votes separate from list membership. Display order never changes the
// original array shared with the exhibition planner or the full-scale wall.
const listLikes = (() => {
  let votes = new Map(), totals = new Map(), colors = new Map(), nickname = "", device = "";
  let loaded = false, unavailable = false, listOrder = "created", workOrder = "added", filter = "";
  let pending = null;
  const sending = new Set();
  const key = (list, work) => list + ":" + work;
  const voters = (list, work) => votes.get(key(list, work)) || [];
  const count = (list) => list.works.reduce((n, work) => n + voters(list.id, work).length, 0);
  const url = () => new URL("./list-likes", catalogAPI);
  const heart = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 21 3.8 13C-3.5 5.2 6.4-1 12 6.1 17.6-1 27.5 5.2 20.2 13Z"/></svg>';
  const normalize = (text) => text.normalize("NFC").trim().replace(/\s+/gu, " ");
  const valid = (name) => name && [...name].length <= 24 && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(name) &&
    /[^\p{Cf}\p{Z}\p{M}]/u.test(name);
  const storageKey = (field) => reviewKey + ":list-likes:" + field;
  function stored(field) {
    try { return localStorage.getItem(storageKey(field)); } catch { return null; }
  }
  function save(field, value) {
    try { localStorage.setItem(storageKey(field), value); } catch { /* In-memory identity for this tab. */ }
  }
  function browserId() {
    const existing = stored("device");
    if (existing) return existing;
    if (!device) device = crypto.randomUUID();
    save("device", device);
    return device;
  }
  function accept(rows) {
    const next = new Map(), sums = new Map(), palette = new Map();
    for (const {list, work, name, color} of rows) {
      const id = key(list, work);
      if (!next.has(id)) next.set(id, []);
      next.get(id).push(name);
      sums.set(work, (sums.get(work) || 0) + 1);
      // The same nickname gets the same hue across devices and all lists.
      palette.set(name, Math.round((Number(color) * 137.508 + 212) % 360));
    }
    const changed = !loaded || unavailable || JSON.stringify([...votes]) !== JSON.stringify([...next]);
    votes = next;
    totals = sums;
    colors = palette;
    loaded = true;
    unavailable = false;
    return changed;
  }
  async function refresh() {
    try {
      const response = await fetch(url(), {cache: "no-store", signal: AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error();
      return accept((await response.json()).likes);
    } catch {
      unavailable = true;
      return true;
    }
  }
  function workCount(work, listId) {
    if (!loaded || unavailable) return null;
    if (listId) return voters(listId, work).length;
    return totals.get(work) || 0;
  }
  function namesFor(list) {
    const names = new Map();
    for (const work of list.works) for (const name of voters(list.id, work)) {
      names.set(name, (names.get(name) || 0) + 1);
    }
    return [...names].sort(([a], [b]) => a.localeCompare(b, "ja"));
  }
  function orderedWorks(list) {
    const matches = (work) => voters(list.id, work).includes(filter);
    if (filter && !list.works.some(matches)) filter = "";
    const order = filter ? list.works.filter(matches) : list.works.slice();
    if (workOrder === "liked") order.sort((a, b) => voters(list.id, b).length - voters(list.id, a).length);
    return order;
  }
  function orderedLists(lists) {
    return listOrder === "liked" ? lists.slice().sort((a, b) => count(b) - count(a)) : lists;
  }
  function listSort() {
    if (!loaded) return "";
    return '<label class="vote-sort">リストの順序<select data-sort-lists>' +
      options([["created", "作成順"], ["liked", "いいね合計順"]], listOrder) + '</select></label>';
  }
  function listTotal(list) {
    if (!loaded || !count(list)) return "";
    return '<span class="vote-total" aria-label="いいね合計">' + heart + number.format(count(list)) + '</span>';
  }
  function badge(name, suffix = "") {
    const hue = colors.get(name) ?? 150;
    return `<span class="voter-badge" style="--voter-hue:${hue}">${escape(name)}${suffix}</span>`;
  }
  function controls(list, visible) {
    const status = unavailable ? '<p class="vote-error" role="status">いいねを取得できませんでした。「更新」で再試行してください。</p>' : "";
    if (!loaded) return status;
    const names = namesFor(list);
    return `${status}<div class="vote-controls">
      <label class="vote-sort">作品の順序<select data-sort-works>
        ${options([["added", "登録順"], ["liked", "いいねが多い順"]], workOrder)}
      </select></label>
      <button type="button" class="quiet vote-name" data-vote-profile aria-haspopup="dialog">
        ${nickname ? badge(nickname) + "名前を切り替え" : "ニックネームを設定"}
      </button>
    </div>
    ${names.length ? `<div class="voter-filters" role="group" aria-label="いいねした人で絞り込む">
      <span>いいねした人</span>
      <button type="button" data-voter="" aria-pressed="${!filter}">全員</button>
      ${names.map(([name, n]) => `<button type="button" data-voter="${escape(name)}" aria-pressed="${filter === name}">${badge(name, " <b>" + n + "</b>")}</button>`).join("")}
      ${filter ? `<span>${visible}件を表示中</span>` : ""}
    </div>` : ""}`;
  }
  function row(list, work, title) {
    if (!loaded) return "";
    const names = voters(list, work), mine = names.includes(nickname);
    const label = (mine ? "いいねを取り消す" : "いいね") + "　" + title + "　" + names.length + "件";
    return `<div class="vote-row">
      <button type="button" class="vote-heart" data-like-work="${work}" aria-pressed="${mine}"
        ${!nickname ? 'aria-haspopup="dialog"' : ""} ${sending.has(key(list, work)) ? "disabled" : ""}
        aria-label="${escape(label)}" title="${mine ? "いいねを取り消す" : "いいね"}">
        ${heart}<span>${names.length}</span>
      </button>
      ${names.map(name => badge(name)).join("")}
    </div>`;
  }

  function openName(work = "") {
    const dialog = $("#voteDialog");
    pending = work ? {list: listView.id, work} : null;
    $("#voteHeading").textContent = work ? "いいねする名前を入力" : "ニックネームを設定";
    $("#voteWork").textContent = work ? titleOf(visibleWork(work) || {title: work}) : "";
    $("#voteWork").hidden = !work;
    $("#voteName").value = nickname;
    $("#voteError").textContent = "";
    $("#voteSave").textContent = work ? "この名前でいいね" : "この名前を使う";
    dialog.showModal();
    $("#voteName").select();
  }
  function focusVote(work) {
    const button = work && $(`[data-like-work="${work}"]`);
    if (button) {
      button.focus({preventScroll: true});
      if (workOrder === "liked") button.scrollIntoView({block: "nearest"});
    } else $("[data-vote-profile]")?.focus({preventScroll: true});
  }
  function send(list, work, liked, name) {
    const id = key(list, work);
    if (sending.has(id)) return;
    sending.add(id);
    const button = $(`[data-like-work="${work}"]`);
    if (button) button.disabled = true;
    writeTask(async () => {
      try {
        const {likes} = await fetchJSON(url(), "PUT", {list, work, name, browser: browserId(), liked});
        accept(likes);
      } catch (error) {
        toast(error.message || "いいねを保存できませんでした。「更新」で確認してください。");
      } finally {
        sending.delete(id);
        if (state.route === "lists") {
          renderLists();
          if (list === listView.id) focusVote(work);
        }
      }
    });
  }
  function bind() {
    const storedName = normalize(stored("nickname") || "");
    if (valid(storedName)) nickname = storedName;
    $("#voteCancel").onclick = () => $("#voteDialog").close();
    $("#voteForm").onsubmit = (event) => {
      event.preventDefault();
      const name = normalize($("#voteName").value);
      if (!valid(name)) {
        $("#voteError").textContent = "ニックネームを1〜24文字で入力してください。";
        $("#voteName").focus();
        return;
      }
      nickname = name;
      save("nickname", name);
      $("#voteDialog").close();
      renderLists();
      if (pending) send(pending.list, pending.work, true, nickname);
      else focusVote();
      pending = null;
    };
    window.addEventListener("storage", event => {
      if (event.key !== storageKey("nickname")) return;
      const value = normalize(event.newValue || "");
      nickname = valid(value) ? value : "";
      if (state.route === "lists") renderLists();
    });
    $("#listsPanel").addEventListener("change", event => {
      const field = event.target;
      const lists = field.matches("[data-sort-lists]");
      if (lists) listOrder = field.value;
      else if (field.matches("[data-sort-works]")) workOrder = field.value;
      else return;
      renderLists();
      $(lists ? "[data-sort-lists]" : "[data-sort-works]")?.focus({preventScroll: true});
    });
    $("#listsPanel").addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button || button.disabled) return;
      const action = button.dataset;
      if (action.voteProfile !== undefined) openName();
      if (action.voter !== undefined) {
        filter = action.voter;
        listView.shown = listPageSize;
        renderLists();
        all("[data-voter]").find(b => b.dataset.voter === filter)?.focus({preventScroll: true});
      }
      if (action.likeWork) {
        if (!nickname) openName(action.likeWork);
        else send(listView.id, action.likeWork, !voters(listView.id, action.likeWork).includes(nickname), nickname);
      }
    });
  }
  return {bind, refresh, workCount, orderedLists, orderedWorks, controls, row, listSort, listTotal, resetFilter() { filter = ""; }};
})();
