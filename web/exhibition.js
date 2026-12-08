"use strict";
const wallPlanner = {plan:null, saved:[], zoom:100, selectedWall:"", selectedItem:"", source:"candidates", pending:null, dirty:false, cloud:[], online:false, remoteLayout:false, remoteMounts:false, checking:false, exporting:false};
const wallLayoutLimit = 1000000;
const wallGrid = 100;
const wallArrows = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
const wallDefaultMount = {top: 0, bottom: 0, side: 0, color: "#808080"};
const wallMountFields = {top: "top", bottom: "bottom", left: "side", right: "side", color: "color"};
const wallUuid = () => crypto.randomUUID();
const wallId = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const wallWorkId = (v) => typeof v === "string" && /^\d{1,20}$/.test(v);
const wallInt = (v, low, high) => Number.isInteger(v) && v >= low && v <= high;
const wallName = (v, max) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= max && !v.includes("\0");
const wallStore = () => reviewKey + ":wall-drafts-v1";
const wallKey = (id) => reviewKey + ":wall-public-key:" + id;
const wallNew = (i) => ({id:wallUuid(), name:"壁面 " + i, width:4000, height:2400, items:[]});
const wallNewPlan = () => ({id:wallUuid(), name:"無題の展示案", walls:[wallNew(1)]});
function wallMountedSize(i) {
  const {top, bottom, side} = i.mount ?? wallDefaultMount;
  return {w: i.w + 2 * side, h: i.h + top + bottom};
}
function wallValidate(plan) {
  if (!plan || !wallId(plan.id) || !wallName(plan.name,100) || !Array.isArray(plan.walls) || !wallInt(plan.walls.length,1,24)) return false;
  const ids = new Set();
  let count = 0;
  for (const w of plan.walls) {
    if (!w || !wallId(w.id) || ids.has(w.id) || !wallName(w.name,60) ||
      !wallInt(w.width,100,30000) || !wallInt(w.height,100,15000) || !Array.isArray(w.items)) return false;
    if ((w.x !== undefined || w.y !== undefined) &&
        (!wallInt(w.x, 0, wallLayoutLimit) || !wallInt(w.y, 0, wallLayoutLimit))) return false;
    ids.add(w.id); count += w.items.length;
    if (count > 250) return false;
    for (const i of w.items) {
      if (!i || !wallId(i.id) || ids.has(i.id) || !wallWorkId(i.work) ||
        !wallInt(i.w,1,w.width) || !wallInt(i.h,1,w.height)) return false;
      const m = i.mount;
      if (m !== undefined && (!m || !wallInt(m.side, 0, w.width) || !wallInt(m.top, 0, w.height) ||
          !wallInt(m.bottom, 0, w.height) || typeof m.color !== "string" || !/^#[0-9a-f]{6}$/i.test(m.color))) return false;
      const size = wallMountedSize(i);
      if (!wallInt(i.x, 0, w.width - size.w) || !wallInt(i.y, 0, w.height - size.h)) return false;
      ids.add(i.id);
    }
  } return true;
}
function wallRead() {
  try { const a = JSON.parse(localStorage.getItem(wallStore()) || "[]"); return Array.isArray(a) ? a.filter(wallValidate) : []; }
  catch { return []; }
}
function wallSave() {
  const p = wallPlanner.plan;
  if (!wallValidate(p)) throw new Error("案の名前と壁・作品の寸法を確認してください。");
  const saved = wallPlanner.saved.filter((d) => d.id !== p.id).concat(structuredClone(p));
  if (saved.length > 50) throw new Error("下書きは50件までです。不要な案を削除してください。");
  localStorage.setItem(wallStore(), JSON.stringify(saved));
  wallPlanner.saved = saved; wallPlanner.dirty = false;
}
function wallSize(work) {
  if (!work || comparisonReason(work)) return null;
  return {w:Math.round(work.width * 10), h:Math.round(work.height * 10)};
}
function wallPosition(w, i, x, y) {
  const size = wallMountedSize(i);
  if (size.w > w.width || size.h > w.height || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {x:Math.round(Math.max(0,Math.min(w.width-size.w,x))), y:Math.round(Math.max(0,Math.min(w.height-size.h,y)))};
}
const wallFind = (id) => wallPlanner.plan.walls.find((w) => w.id === id);
const wallWork = (id) => state.byId.get(id) || state.quarantineById.get(id);
const wallPhoto = (work, eager = false) => work?.image
  ? `<span class="wall-photo">${imageMarkup(work, eager)}</span>` : "";
const wallRightEdge = (wall) => wall.x + Math.max(wall.width, 800);

function wallInitializePositions(plan) {
  let nextX = 0;
  for (const wall of plan.walls) {
    wall.x ??= Math.min(wallLayoutLimit, nextX);
    wall.y ??= 0;
    nextX = Math.max(nextX, wallRightEdge(wall) + 200);
  }
}

function wallSelect(id) {
  const wall = wallFind(id);
  if (!wall) return;
  if (wallPlanner.selectedWall !== id) wallSelectItem("");
  wallPlanner.selectedWall = id;
  $("#exhibitionWallSelect").value = id;
  for (const field of ["name", "width", "height"]) $(`[data-wall-field="${field}"]`).value = wall[field];
  const layout = $("#exhibitionWallLayout");
  layout.querySelector(".is-selected")?.classList.remove("is-selected");
  layout.querySelector(`[data-design-card="${id}"]`)?.classList.add("is-selected");
  wallRenderArtworkExportControls();
}

function wallRenderControls() {
  const walls = wallPlanner.plan.walls;
  $("#exhibitionWallSelect").innerHTML = options(walls.map((wall) => [wall.id, wall.name]), wallPlanner.selectedWall);
  $("[data-wall-remove]").disabled = walls.length === 1;
  wallSelect(wallFind(wallPlanner.selectedWall)?.id ?? walls[0].id);
}

function wallLayoutExtent(point) {
  const layout = $("#exhibitionWallLayout");
  const walls = wallPlanner.plan.walls;
  const width = Math.max(...walls.map(wallRightEdge), point ? wallRightEdge(point) : 0);
  const height = Math.max(...walls.map((wall) => wall.y + wall.height), point ? point.y + point.height : 0);
  layout.style.setProperty("--layout-width", width);
  layout.style.setProperty("--layout-height", height);
}

function wallPreviewPosition(card, {x, y}) {
  card.style.setProperty("--wall-x", x);
  card.style.setProperty("--wall-y", y);
}

function wallClampPosition(value) {
  return Math.min(wallLayoutLimit, Math.max(0, Math.round(value)));
}

function wallSnapPosition(wall, axis, value, scale) {
  const size = axis === "x" ? "width" : "height";
  let edgeMatch;
  let edgeDistance = 8 / scale;
  for (const other of wallPlanner.plan.walls) {
    if (other === wall) continue;
    const start = other[axis];
    const end = start + other[size];
    for (const anchor of [start, end, start - wall[size], end - wall[size]]) {
      const distance = Math.abs(anchor - value);
      if (anchor >= 0 && anchor <= wallLayoutLimit && distance <= edgeDistance) {
        edgeMatch = anchor;
        edgeDistance = distance;
      }
    }
  }
  if (edgeMatch !== undefined) return edgeMatch;
  const grid = Math.round(value / wallGrid) * wallGrid;
  return Math.abs(grid - value) <= Math.min(5 / scale, wallGrid / 3) ? grid : value;
}

function wallCommitPosition(wall, point) {
  if (wall.x === point.x && wall.y === point.y) return;
  Object.assign(wall, point);
  wallPlanner.dirty = true;
  wallStatus(`${wall.name}を移動しました。左 ${number.format(wall.x)} mm、上 ${number.format(wall.y)} mm。`);
}

let wallDrag = null;
let wallImagesPending;
let wallPreviewAnchor;
let wallPreviewTimer;
function wallEnsureLinkedWorks() {
  if (state.quarantine !== null || state.quarantineError || wallImagesPending) return;
  const list = state.lists.find((entry) => entry.id === wallPlanner.source);
  const ids = (list?.works || []).concat(wallPlanner.plan.walls.flatMap((w) => w.items.map((i) => i.work)));
  if (!ids.some((id) => !wallWork(id))) return;
  const loading = loadQuarantine();
  if (!loading) return;
  wallImagesPending = loading.then(() => {
    if (state.route === "exhibition") {
      wallRenderSources();
      wallRenderBoards();
    }
  }).finally(() => { wallImagesPending = null; });
}
function wallLocate(id) {
  if (!id) return {};
  for(const w of wallPlanner.plan.walls) {const i=w.items.find((i)=>i.id===id); if(i)return {w,i};}
  return {};
}

const wallFormatSize = ({w, h}) => `${number.format(w)} × ${number.format(h)} mm`;
const wallArtworkTitle = (i) => {
  const work = wallWork(i.work);
  return work ? titleOf(work) : i.work;
};
const wallArtworkLabel = (i) =>
  `${wallArtworkTitle(i)}、表具込み ${wallFormatSize(wallMountedSize(i))}、左 ${i.x} mm、上 ${i.y} mm。Enterで選択、矢印キーで移動、Deleteで外す`;
function wallArtworkStyle(i) {
  const {w, h} = wallMountedSize(i);
  const {top, bottom, side, color} = i.mount ?? wallDefaultMount;
  return `--x:${i.x};--y:${i.y};--w:${w};--h:${h};--top:${top};--bottom:${bottom};--side:${side};--mount-color:${color}`;
}

function wallHidePreview() {
  clearTimeout(wallPreviewTimer);
  wallPreviewAnchor = null;
  $("#exhibitionWorkPreview").hidden = true;
}

function bindWallWorkPreview(panel) {
  const preview = $("#exhibitionWorkPreview");
  panel.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch" || event.buttons || $("#detailDialog").open) return;
    if (preview.contains(event.target)) {
      clearTimeout(wallPreviewTimer);
      return;
    }
    const anchor = event.target.closest("[data-preview-work], [data-design-item]");
    if (!anchor) return;
    clearTimeout(wallPreviewTimer);
    if (anchor === wallPreviewAnchor) return;
    const {i} = wallLocate(anchor.dataset.designItem);
    const work = wallWork(i?.work ?? anchor.dataset.previewWork);
    if (!work) {
      wallHidePreview();
      return;
    }
    const paper = i ?? wallSize(work);
    const metadata = [
      ["資料番号", work.id],
      ["作者", artistOf(work)],
      ["制作年", dateOf(work)],
      ["法量", display(work.size_label, "") || (paper ? wallFormatSize(paper) : "")],
      ["表具込み", i?.mount ? wallFormatSize(wallMountedSize(i)) : ""],
    ];
    preview.innerHTML = `<strong>${detailButton(work)}</strong><dl>${metadata.filter(([, value]) => value)
      .map(([label, value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join("")}</dl>`;
    wallPreviewAnchor = anchor;
    preview.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const viewport = document.documentElement;
    const left = Math.max(8, Math.min(rect.left, viewport.clientWidth - preview.offsetWidth - 8));
    const below = rect.bottom + 6;
    const maxTop = viewport.clientHeight - preview.offsetHeight - 8;
    const top = below <= maxTop ? below : Math.min(rect.top - preview.offsetHeight - 6, maxTop);
    preview.style.left = `${left}px`;
    preview.style.top = `${Math.max(8, top)}px`;
  });
  panel.addEventListener("pointerout", (event) => {
    if (!wallPreviewAnchor) return;
    const {target, relatedTarget} = event;
    if ((wallPreviewAnchor.contains(target) || preview.contains(target)) &&
        !wallPreviewAnchor.contains(relatedTarget) && !preview.contains(relatedTarget)) {
      wallPreviewTimer = setTimeout(wallHidePreview, 240);
    }
  });
  panel.addEventListener("dragstart", wallHidePreview);
  document.addEventListener("scroll", (event) => {
    if (wallPreviewAnchor && !preview.contains(event.target)) wallHidePreview();
  }, {capture: true, passive: true});
  window.addEventListener("resize", wallHidePreview);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && wallPreviewAnchor && !$("#detailDialog").open) wallHidePreview();
  });
}

function wallRenderMountControls() {
  const {i} = wallLocate(wallPlanner.selectedItem);
  $("#exhibitionMount").hidden = !i;
  $("#exhibitionMountHint").hidden = Boolean(i);
  if (!i) return;
  const mount = i.mount ?? wallDefaultMount;
  const moving = wallPlanner.pending?.item === i.id;
  const work = wallWork(i.work);
  const title = $("#exhibitionMountTitle");
  title.textContent = work ? titleOf(work) : i.work;
  title.disabled = !work;
  if (work) title.dataset.detail = work.id;
  else delete title.dataset.detail;
  for (const input of all("[data-mount-field]")) input.value = mount[wallMountFields[input.dataset.mountField]];
  $("#exhibitionPaperSize").textContent = wallFormatSize(i);
  $("#exhibitionMountedSize").textContent = wallFormatSize(wallMountedSize(i));
  $("#exhibitionMoveArtwork").textContent = moving ? "移動を取り消す" : "移動先を選ぶ";
  $("#exhibitionMountStatus").textContent = moving ? "移動先の壁面を選んでください。" : "";
}

function wallSelectItem(id) {
  $("#exhibitionWallLayout").querySelector('.wall-art[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
  wallPlanner.selectedItem = id;
  if (id) $(`[data-design-item="${id}"]`)?.setAttribute("aria-pressed", "true");
  wallRenderMountControls();
}

function wallEditMount(input) {
  const {w, i} = wallLocate(wallPlanner.selectedItem);
  if (!i) return;
  const field = wallMountFields[input.dataset.mountField];
  const value = field === "color" ? input.value : input.valueAsNumber;
  const previous = i.mount ?? wallDefaultMount;
  let message = "";
  if (field !== "color" && !wallInt(value, 0, Number.MAX_SAFE_INTEGER)) {
    message = "余分の寸法を 0 以上の整数（mm）で入力してください。";
  } else if (value !== previous[field]) {
    const mount = {...previous, [field]: value};
    // Keep the paper in place when the new mount still fits at that position.
    const pos = wallPosition(w, {...i, mount}, i.x + previous.side - mount.side, i.y + previous.top - mount.top);
    if (pos) {
      Object.assign(i, pos, {mount});
      wallPlanner.dirty = true;
      const button = $(`[data-design-item="${i.id}"]`);
      if (button) {
        button.setAttribute("style", wallArtworkStyle(i));
        button.setAttribute("aria-label", wallArtworkLabel(i));
      }
    } else {
      message = "表具込みの寸法が壁より大きくなります。余分の寸法を小さくしてください。";
    }
  }
  wallRenderMountControls();
  if (message) $("#exhibitionMountStatus").textContent = message;
}

function wallPlace(w, payload, x, y) {
  const old=wallLocate(payload.item), work=wallWork(payload.work), paper=old.i || wallSize(work);
  if (!paper) throw new Error("この作品は寸法を確認できません。");
  if (!old.i && wallPlanner.plan.walls.reduce((n,w)=>n+w.items.length,0)>=250) throw new Error("作品は250点まで配置できます。");
  const size = wallMountedSize(paper);
  const pos=wallPosition(w,paper,x-size.w/2,y-size.h/2);
  if (!pos) throw new Error("作品がこの壁に収まりません。");
  const item = {...(old.i || {id: wallUuid(), work: work.id, ...paper}), ...pos};
  if(old.w) old.w.items=old.w.items.filter((i)=>i.id!==item.id);
  w.items.push(item); return item;
}
function wallStatus(msg) { $("#exhibitionStatus").textContent=msg; }
function wallCanvas(canvas,payload,event) {
  const w=wallFind(canvas.dataset.designWall);
  if (!w) return;
  const rect=canvas.getBoundingClientRect();
  const i=wallPlace(w,payload,event?(event.clientX-rect.left)/rect.width*w.width:w.width/2,
    event?(event.clientY-rect.top)/rect.height*w.height:w.height/2);
  wallSelect(w.id);
  wallPlanner.selectedItem = i.id;
  wallPlanner.pending=null; wallPlanner.dirty=true; wallRenderBoards(); wallRenderSources();
  $(('[data-design-item="'+i.id+'"]'))?.focus({preventScroll:true});
  wallStatus(w.name+"に配置しました。");
}
function wallRenderBoards() {
  if (wallDrag) return;
  if (wallPlanner.pending?.item && !wallLocate(wallPlanner.pending.item).i) wallPlanner.pending = null;
  wallEnsureLinkedWorks();
  const host=$("#exhibitionWalls"), left=host.scrollLeft, top=host.scrollTop;
  const layout = $("#exhibitionWallLayout");
  if (wallPreviewAnchor && layout.contains(wallPreviewAnchor)) wallHidePreview();
  host.style.setProperty("--wall-scale",wallPlanner.zoom/1000+"px");
  layout.innerHTML=wallPlanner.plan.walls.map((w)=>{
    const moveLabel = escape(`${w.name}を移動`);
    return `<section class="wall-card" data-design-card="${w.id}" style="--wall-x:${w.x};--wall-y:${w.y};--wall-width:${w.width};--wall-height:${w.height}">
      <button type="button" class="wall-move" data-wall-move aria-label="${moveLabel}" aria-describedby="exhibitionMoveHint" title="${moveLabel}">⠿ ${escape(w.name)}</button>`+
      '<div class="wall-canvas" tabindex="0" role="region" aria-label="'+escape(w.name)+'" data-design-wall="'+w.id+'">'+
      w.items.map((i)=>{
        const msg = escape(wallArtworkLabel(i));
        return `<button type="button" class="wall-art" draggable="true" data-design-item="${i.id}"
          aria-pressed="${i.id === wallPlanner.selectedItem}" aria-label="${msg}" style="${wallArtworkStyle(i)}">
          <span class="wall-paper">${wallPhoto(wallWork(i.work), true) || escape(wallArtworkTitle(i))}</span></button>`;
      }).join("")+'</div><p class="hint">'+number.format(w.width)+' × '+number.format(w.height)+' mm · '+w.items.length+'点</p></section>';
  }).join("");
  wallLayoutExtent();
  wallRenderControls();
  wallRenderMountControls();
  host.scrollLeft=left; host.scrollTop=top;
}
function wallRenderSources() {
  wallEnsureLinkedWorks();
  const opts=[["candidates","検討候補"],...state.lists.map((l)=>[l.id,l.name])];
  if(!opts.some(([id])=>id===wallPlanner.source))wallPlanner.source="candidates";
  $("#exhibitionSource").innerHTML=options(opts,wallPlanner.source);
  const list=state.lists.find((l)=>l.id===wallPlanner.source);
  const works=list?(list.works||[]).map(wallWork).filter(Boolean):state.works.filter((w)=>noteOf(w.id).shortlisted);
  const host = $("#exhibitionWorks");
  if (wallPreviewAnchor && host.contains(wallPreviewAnchor)) wallHidePreview();
  host.innerHTML=works.map((w)=>{
    const s=wallSize(w);
    return `<div class="wall-candidate" data-preview-work="${w.id}" draggable="${Boolean(s)}">
      <button type="button" class="wall-candidate-place" data-design-work="${w.id}"
        aria-label="${escape(titleOf(w))}の配置先を選ぶ" aria-pressed="${wallPlanner.pending?.work === w.id}" ${s ? "" : "disabled"}>
        ${wallPhoto(w) || "配置"}</button>
      <div>${detailButton(w)}<small>${s ? wallFormatSize(s) : "寸法要確認"}</small></div>
    </div>`;
  }).join("") || '<p class="hint">このリストに作品がありません。</p>';
}
function wallRenderSaved() {
  $("#exhibitionSaved").innerHTML=options([["","下書きを開く"],...wallPlanner.saved.map((p)=>[p.id,p.name])],"");
  $("#exhibitionDelete").disabled=!wallPlanner.saved.some((p)=>p.id===wallPlanner.plan.id);
  $("#exhibitionCloud").hidden=!wallPlanner.online;
  $("#exhibitionPublished").innerHTML=options([["","公開案を開く"],...wallPlanner.cloud.map((p)=>[p.id,p.name])],"");
  $("#exhibitionUnpublish").disabled=!wallPlanner.cloud.some((p)=>p.id===wallPlanner.plan.id)||!wallOwnerKey(wallPlanner.plan.id);
}
function wallOwnerKey(id) { try {return localStorage.getItem(wallKey(id));} catch {return null;} }
function renderExhibition() {
  if(!wallPlanner.plan){wallPlanner.saved=wallRead(); wallPlanner.plan=wallNewPlan(); wallInitializePositions(wallPlanner.plan);}
  $("#exhibitionName").value=wallPlanner.plan.name; $("#exhibitionZoom").value=wallPlanner.zoom;
  wallRenderSources(); wallRenderBoards(); wallRenderSaved();
  if(!listView.loaded&&!listView.refresh) refreshLists()?.then(()=>{if(state.route==="exhibition")wallRenderSources();});
  if(catalogAPI && !wallPlanner.checked) wallRefreshCloud();
}
function wallOpen(plan) {
  if(wallPlanner.dirty && !confirm("未保存の変更を破棄して開きますか？"))return false;
  wallPlanner.plan = structuredClone(plan);
  wallInitializePositions(wallPlanner.plan);
  wallPlanner.selectedWall = "";
  wallPlanner.selectedItem = "";
  wallPlanner.pending = null;
  wallPlanner.dirty = false;
  renderExhibition();
  return true;
}
function wallExport() {
  const p=wallPlanner.plan;
  if(!wallValidate(p)) throw new Error("案の名前と寸法を確認してください。");
  const url=URL.createObjectURL(new Blob([JSON.stringify({kind:"kcua-wall-plan",version:1,plan:p},null,2)],{type:"application/json"}));
  const link=document.createElement("a"); link.href=url;
  link.download=p.name.replace(/[\\/:*?"<>|]/g,"_")+".exhibition.json"; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  wallStatus("展示案を書き出しました。関係者にファイルを直接渡せます。");
}

function wallRenderArtworkExportControls() {
  const selectedHasWorks = Boolean(wallFind(wallPlanner.selectedWall)?.items.length);
  const planHasWorks = wallPlanner.plan.walls.some((wall) => wall.items.length);
  for (const button of all("[data-exhibition-export]")) {
    const hasWorks = button.dataset.exhibitionExport === "wall" ? selectedHasWorks : planHasWorks;
    button.disabled = wallPlanner.exporting || !hasWorks;
  }
}

async function wallExportArtworkList(button) {
  if (wallPlanner.exporting) return;
  const plan = wallPlanner.plan;
  const selected = wallFind(wallPlanner.selectedWall);
  const singleWall = button.dataset.exhibitionExport === "wall";
  if (singleWall && !selected) return;
  const walls = singleWall ? [selected] : plan.walls;
  const name = `${plan.name.trim() || "無題の展示案"} — ${singleWall ? selected.name : "全壁面"}`;
  const placements = walls.flatMap((wall) => [...wall.items].sort((a, b) => a.x - b.x || a.y - b.y)
    .map((item) => ({id: item.work, wallName: wall.name})));
  if (!placements.length) return;

  const status = $("#exhibitionExportStatus");
  const setStatus = (message) => {
    status.hidden = false;
    status.textContent = message;
  };
  wallPlanner.exporting = true;
  wallRenderArtworkExportControls();
  setStatus("書き出しの準備中です。");
  try {
    if (placements.some(({id}) => !wallWork(id))) await loadQuarantine();
    const works = placements.map(({id, wallName}) => ({
      ...(wallWork(id) || {id, title: "目録で資料が見つかりません"}), wallName,
    }));
    const result = await exportSavedList(button.dataset.format, name, works, setStatus);
    setStatus(result);
    toast(result);
  } catch (error) {
    const message = error.message || "作品リストを書き出せませんでした。";
    setStatus(message);
    toast(message);
  } finally {
    wallPlanner.exporting = false;
    wallRenderArtworkExportControls();
    if (state.route === "exhibition" && document.activeElement === document.body) {
      button.focus({preventScroll: true});
    }
  }
}

async function wallRefreshCloud() {
  if(wallPlanner.checking)return;
  wallPlanner.checking=true;wallPlanner.checked=true;
  try {
    const d=await fetchJSON(new URL("./exhibition-designs",catalogAPI));
    wallPlanner.online=Array.isArray(d.designs); wallPlanner.cloud=wallPlanner.online?d.designs.filter(wallValidate):[];
    wallPlanner.remoteLayout = d.wallCoordinates === true;
    wallPlanner.remoteMounts = d.mountDimensions === true;
  } catch {wallPlanner.online=false;}
  finally {wallPlanner.checking=false; if(state.route==="exhibition")wallRenderSaved();}
}
async function wallPublish(remove) {
  const p=structuredClone(wallPlanner.plan);
  if(!wallPlanner.online || (!remove && !wallValidate(p)))throw new Error("公開先または展示案を確認してください。");
  if (!remove && !wallPlanner.remoteLayout) throw new Error("公開先が壁の位置の保存に対応しているか確認してください。");
  if (!remove && !wallPlanner.remoteMounts && p.walls.some((w) => w.items.some((i) => i.mount))) {
    throw new Error("公開先が表具の保存に対応していません。展示案は下書きまたは JSON で保存できます。");
  }
  if(!confirm(remove?"この展示案の公開を取り消しますか？":"公開版の利用者全員に、この展示案の名前と作品配置を見せますか？"))return;
  let key=wallOwnerKey(p.id);
  if(!key && !remove) {
    key=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
    localStorage.setItem(wallKey(p.id),key);
  }
  if(!key)throw new Error("編集キーがこのブラウザーにありません。");
  const url=new URL("./exhibition-designs",catalogAPI);url.searchParams.set("id",p.id);
  await fetchJSON(url,remove?"DELETE":"PUT",remove?undefined:p,{Authorization:"Bearer "+key});
  await wallRefreshCloud();
  wallStatus(remove?"公開を取り消しました。":"公開版の利用者に展示案を公開しました。");
}

function bindWallMovement(host) {
  const layout = $("#exhibitionWallLayout");
  host.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-wall-move]");
    if (!handle || event.button !== 0 || wallDrag) return;
    const card = handle.closest("[data-design-card]");
    const wall = wallFind(card.dataset.designCard);
    if (!wall) return;
    const rect = card.getBoundingClientRect();
    wallSelect(wall.id);
    wallDrag = {id: event.pointerId, card, wall, startX: event.clientX, startY: event.clientY,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top};
    handle.setPointerCapture(event.pointerId);
  });

  host.addEventListener("pointermove", (event) => {
    if (event.pointerId !== wallDrag?.id) return;
    const {wall, card, offsetX, offsetY, startX, startY} = wallDrag;
    if (!wallDrag.point && Math.hypot(event.clientX - startX, event.clientY - startY) < 3) return;
    card.classList.add("is-dragged");
    const view = host.getBoundingClientRect();
    if (event.clientX > view.right - 22) host.scrollLeft += 12;
    if (event.clientX < view.left + 22) host.scrollLeft -= 12;
    if (event.clientY > view.bottom - 22) host.scrollTop += 12;
    if (event.clientY < view.top + 22) host.scrollTop -= 12;

    const rect = layout.getBoundingClientRect();
    const scale = wallPlanner.zoom / 1000;
    const snap = $("#exhibitionSnap").checked;
    const x = (event.clientX - rect.left - offsetX) / scale;
    const y = (event.clientY - rect.top - offsetY) / scale;
    const point = {
      x: wallClampPosition(snap ? wallSnapPosition(wall, "x", x, scale) : x),
      y: wallClampPosition(snap ? wallSnapPosition(wall, "y", y, scale) : y),
    };
    wallDrag.point = point;
    wallPreviewPosition(card, point);
    wallLayoutExtent({...wall, ...point});
  });

  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    host.addEventListener(type, (event) => {
      if (event.pointerId !== wallDrag?.id) return;
      const {wall, point} = wallDrag;
      wallDrag = null;
      if (point && type === "pointerup") wallCommitPosition(wall, point);
      wallRenderBoards();
      $(`[data-design-card="${wall.id}"] [data-wall-move]`)?.focus({preventScroll: true});
    });
  }

  host.addEventListener("keydown", (event) => {
    const handle = event.target.closest("[data-wall-move]");
    if (!handle || !Object.hasOwn(wallArrows, event.key)) return;
    const card = handle.closest("[data-design-card]");
    const wall = wallFind(card.dataset.designCard);
    if (!wall || wallDrag) return;
    event.preventDefault();
    const [dx, dy] = wallArrows[event.key];
    const step = event.shiftKey ? 100 : 10;
    wallSelect(wall.id);
    wallCommitPosition(wall, {x: wallClampPosition(wall.x + dx * step), y: wallClampPosition(wall.y + dy * step)});
    wallPreviewPosition(card, wall);
    wallLayoutExtent();
    handle.scrollIntoView({block: "nearest", inline: "nearest"});
  });
}

function bindExhibition() {
 const panel=$("#exhibitionPanel");
 bindWallMovement($("#exhibitionWalls"));
 bindWallWorkPreview(panel);
 panel.addEventListener("input",(e)=>{
   if(e.target.id==="exhibitionName"){wallPlanner.plan.name=e.target.value;wallPlanner.dirty=true;}
   if(e.target.id==="exhibitionZoom"){wallPlanner.zoom=e.target.valueAsNumber;$("#exhibitionWalls").style.setProperty("--wall-scale",wallPlanner.zoom/1000+"px");}
   const field = e.target.dataset.mountField;
   if (field === "left" || field === "right") {
     const other = field === "left" ? "right" : "left";
     $(`[data-mount-field="${other}"]`).value = e.target.value;
   }
 });
 panel.addEventListener("click",async(e)=>{
   const b=e.target.closest("button"), c=e.target.closest("[data-design-wall]");
   try {
    if(b?.dataset.designWork){wallPlanner.pending=wallPlanner.pending?.work===b.dataset.designWork?null:{work:b.dataset.designWork};wallRenderSources();wallRenderMountControls();
      $(('[data-design-work="'+b.dataset.designWork+'"]'))?.focus({preventScroll:true});wallStatus(wallPlanner.pending?"配置先をタップ、または壁にフォーカスしてEnter。":"");}
    else if(b?.hasAttribute("data-wall-move"))wallSelect(b.closest("[data-design-card]").dataset.designCard);
    else if(c && wallPlanner.pending){wallCanvas(c,wallPlanner.pending,e.detail?e:null);}
    else if(b?.dataset.designItem){
      wallSelect(c.dataset.designWall);
      wallSelectItem(b.dataset.designItem);
    } else if(b?.id==="exhibitionMoveArtwork"){
      const {i} = wallLocate(wallPlanner.selectedItem);
      if (!i) return;
      const moving = wallPlanner.pending?.item === i.id;
      wallPlanner.pending = moving ? null : {item: i.id};
      wallRenderSources();
      wallRenderMountControls();
    } else if(b?.id==="exhibitionAddWall"){
      if(wallPlanner.plan.walls.length>=24)throw new Error("壁は24面までです。");
      const w=wallNew(wallPlanner.plan.walls.length+1);
      wallPlanner.plan.walls.push(w);
      wallInitializePositions(wallPlanner.plan);
      wallPlanner.selectedWall = w.id;
      wallPlanner.dirty=true;wallRenderBoards();
      $(`[data-design-card="${w.id}"] [data-wall-move]`)?.scrollIntoView({block: "nearest", inline: "nearest"});
      $("[data-wall-field='name']").focus({preventScroll: true});
    } else if(b?.hasAttribute("data-wall-remove")){
      const w=wallFind(wallPlanner.selectedWall);
      if (!w || wallPlanner.plan.walls.length === 1) return;
      if(!w.items.length||confirm("壁と配置済みの作品を案から外しますか？")){wallPlanner.plan.walls=wallPlanner.plan.walls.filter((x)=>x!==w);wallPlanner.dirty=true;wallRenderBoards();}
    } else if(b?.id==="exhibitionNew")wallOpen(wallNewPlan());
    else if(b?.id==="exhibitionSave"){wallSave();wallRenderSaved();wallStatus("このブラウザーに下書きとして保存しました。");}
    else if(b?.id==="exhibitionDelete"&&confirm("このブラウザーの下書きを削除しますか？ 公開案には影響しません。")){
      const saved=wallPlanner.saved.filter((p)=>p.id!==wallPlanner.plan.id);localStorage.setItem(wallStore(),JSON.stringify(saved));
      wallPlanner.saved=saved;wallPlanner.dirty=false;wallOpen(wallNewPlan());wallStatus("下書きを削除しました。");
    } else if(b?.id==="exhibitionDownload")wallExport();
    else if(b?.dataset.exhibitionExport)await wallExportArtworkList(b);
    else if(b?.id==="exhibitionUpload")$("#exhibitionFile").click();
    else if(["exhibitionPublish","exhibitionUnpublish"].includes(b?.id)){
      b.disabled=true;try{await wallPublish(b.id==="exhibitionUnpublish");}finally{b.disabled=false;wallRenderSaved();}
    } else if(c){
      wallSelect(c.dataset.designWall);
      wallSelectItem("");
    }
   }catch(error){wallStatus(error.message);}
 });
 panel.addEventListener("change",async(e)=>{
   const a=e.target;
   try {
     if(a.dataset.mountField){wallEditMount(a);return;}
     if(a.id==="exhibitionSource"){wallPlanner.source=a.value;wallPlanner.pending=null;wallRenderSources();wallRenderMountControls();return;}
     if(a.id==="exhibitionWallSelect"){
       wallSelect(a.value);
       $(`[data-design-card="${a.value}"] [data-wall-move]`)?.scrollIntoView({block: "nearest", inline: "nearest"});
       return;
     }
     if(a.id==="exhibitionSaved"||a.id==="exhibitionPublished"){
       const p=(a.id==="exhibitionSaved"?wallPlanner.saved:wallPlanner.cloud).find((p)=>p.id===a.value);
       if(p)wallOpen(a.id==="exhibitionPublished"&&!wallOwnerKey(p.id)?{...p,id:wallUuid()}:p);a.value="";return;
     }
     if(a.id==="exhibitionFile"){
       const f=a.files[0];try{
        if(!f||f.size>150000)throw new Error("150KB以下の展示案ファイルを選んでください。");
        const d=JSON.parse(await f.text());
        if(d.kind!=="kcua-wall-plan"||d.version!==1||!wallValidate(d.plan))throw new Error("展示案ファイルの形式を確認してください。");
        if(wallOpen({...d.plan,id:wallUuid()}))wallStatus("コピーを読み込みました。下書きとして保存できます。");
       }finally{a.value="";}return;
     }
     if(a.dataset.wallField){
       const w=wallFind(wallPlanner.selectedWall), key=a.dataset.wallField;
       if (!w) return;
       const card=$(`[data-design-card="${w.id}"]`);
       const v=key==="name"?a.value.trim():a.valueAsNumber;
       if(key==="name"?!wallName(v,60):!wallInt(v,100,key==="width"?30000:15000)||
          w.items.some((i)=>{
            const size = wallMountedSize(i);
            return key==="width"?i.x+size.w>v:i.y+size.h>v;
          })){
         a.value=w[key];throw new Error("寸法を確認してください。はみ出す作品がある場合は先に移動してください。");}
       w[key]=v; wallPlanner.dirty=true;
       if(key==="name"){
         const handle = card.querySelector("[data-wall-move]");
         handle.textContent = `⠿ ${w.name}`;
         handle.title = `${w.name}を移動`;
         handle.setAttribute("aria-label", handle.title);
         $("#exhibitionWallSelect").selectedOptions[0].textContent = w.name;
       } else {
         card.style.setProperty("--wall-width",w.width);
         card.style.setProperty("--wall-height",w.height);
         wallLayoutExtent();
       }
       card.querySelector("[data-design-wall]").setAttribute("aria-label",w.name);
       card.querySelector("p").textContent=number.format(w.width)+" × "+number.format(w.height)+" mm · "+w.items.length+"点";
     }
   }catch(error){wallStatus(error.message);}
 });
 panel.addEventListener("dragstart",(e)=>{
   const b=e.target.closest("[data-preview-work],[data-design-item]");if(!b)return;
   e.dataTransfer.setData("application/x-kcua-wall",JSON.stringify({item:b.dataset.designItem,work:b.dataset.previewWork}));
   e.dataTransfer.effectAllowed=b.dataset.designItem?"move":"copy";
 });
 panel.addEventListener("dragover",(e)=>{if(e.target.closest("[data-design-wall]")&&e.dataTransfer.types.includes("application/x-kcua-wall"))e.preventDefault();});
 panel.addEventListener("drop",(e)=>{
   const c=e.target.closest("[data-design-wall]"),s=e.dataTransfer.getData("application/x-kcua-wall");if(!c||!s)return;
   e.preventDefault();try{wallCanvas(c,JSON.parse(s),e);}catch(error){wallStatus(error.message);}
 });
 panel.addEventListener("keydown",(e)=>{
   const c=e.target.closest("[data-design-wall]");
   if(c===e.target&&e.key==="Enter"&&wallPlanner.pending){e.preventDefault();try{wallCanvas(c,wallPlanner.pending);}catch(error){wallStatus(error.message);}return;}
   const id=e.target.dataset.designItem, {w,i}=wallLocate(id);
   if(!i||!["Delete","Backspace","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
   e.preventDefault();const step=e.shiftKey?100:10;
   if(["Delete","Backspace"].includes(e.key)){
    if (wallPlanner.selectedItem === id) wallPlanner.selectedItem = "";
    w.items=w.items.filter((x)=>x!==i);wallPlanner.dirty=true;wallRenderBoards();
    $(('[data-design-wall="'+w.id+'"]'))?.focus({preventScroll:true});}
   else {Object.assign(i,wallPosition(w,i,i.x+({ArrowLeft:-step,ArrowRight:step}[e.key]||0),i.y+({ArrowUp:-step,ArrowDown:step}[e.key]||0)));
     wallPlanner.dirty=true;wallRenderBoards();$(('[data-design-item="'+id+'"]'))?.focus({preventScroll:true});}
 });
}
