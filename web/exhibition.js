"use strict";
const wallPlanner = {plan:null, saved:[], zoom:100, selectedWall:"", selectedItem:"", source:"candidates", pending:null, dirty:false, cloud:[], online:false, remoteLayout:false, remoteMounts:false, remoteMeasurements:false, checking:false, exporting:false};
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
const wallManualFields = {title:120, artist:100, reference:80};
const wallValidManual = (v) => v && wallName(v.title,wallManualFields.title) &&
  ["artist","reference"].every((field) => v[field] === undefined || wallName(v[field],wallManualFields[field]));
const wallManualPaper = (i) => wallValidManual(i?.manual) && wallInt(i.w,1,30000) && wallInt(i.h,1,15000);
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
  let count = 0, measurements = 0;
  for (const w of plan.walls) {
    if (!w || !wallId(w.id) || ids.has(w.id) || !wallName(w.name,60) ||
      !wallInt(w.width,100,30000) || !wallInt(w.height,100,15000) || !Array.isArray(w.items)) return false;
    if ((w.x !== undefined || w.y !== undefined) &&
        (!wallInt(w.x, 0, wallLayoutLimit) || !wallInt(w.y, 0, wallLayoutLimit))) return false;
    ids.add(w.id); count += w.items.length;
    if (count > 250) return false;
    for (const i of w.items) {
      if (!i || !wallId(i.id) || ids.has(i.id) ||
        !(i.manual === undefined ? wallWorkId(i.work) : i.work === undefined && wallValidManual(i.manual)) ||
        !wallInt(i.w,1,w.width) || !wallInt(i.h,1,w.height)) return false;
      const m = i.mount;
      if (m !== undefined && (!m || !wallInt(m.side, 0, w.width) || !wallInt(m.top, 0, w.height) ||
          !wallInt(m.bottom, 0, w.height) || typeof m.color !== "string" || !/^#[0-9a-f]{6}$/i.test(m.color))) return false;
      const size = wallMountedSize(i);
      if (!wallInt(i.x, 0, w.width - size.w) || !wallInt(i.y, 0, w.height - size.h)) return false;
      ids.add(i.id);
    }
    if (w.measurements !== undefined) {
      if (!Array.isArray(w.measurements) || (measurements += w.measurements.length) > wallMeasurementLimit ||
          !w.measurements.every((d)=>wallSafeMeasurement(d,w,ids))) return false;
    }
  } return true;
}
const wallMeasureMode = {enabled: false, kind:"auto", wall:"", first:null, cursor:null, hoverWall:""};
const wallMeasurementLimit = 120;
const wallMeasureAxes = ["x","y"];
const wallMeasureKinds = ["x","y","line"];
const wallMeasureMax = (w, axis) => axis === "x" ? w.width : w.height;

function wallSafeMeasurement(d, w, ids) {
  if (!d || !wallId(d.id) || ids.has(d.id) || !wallMeasureKinds.includes(d.kind)) return false;
  ids.add(d.id);
  return [d.a,d.b].every((point) => point && wallMeasureAxes.every((axis) => {
    const p = point[axis];
    return p && wallInt(p.mm,0,axis === "x" ? 30000 : 15000) &&
      (p.anchor === undefined ? p.item === undefined :
       wallInt(p.anchor,0,2) && (p.item === undefined || w.items.some((i) => i.id === p.item)));
  }));
}
function wallMeasureLineCoord(w, axis, p) {
  const item = p.item && w.items.find((i) => i.id === p.item);
  let coord = p.mm;
  if (p.anchor !== undefined && (!p.item || item)) {
    coord = item
      ? item[axis] + wallMountedSize(item)[axis === "x" ? "w" : "h"] * p.anchor / 2
      : wallMeasureMax(w,axis) * p.anchor / 2;
  }
  return Math.min(wallMeasureMax(w,axis),Math.max(0,coord));
}
function wallMeasureResolved(w, p) {
  return {x:wallMeasureLineCoord(w,"x",p.x),y:wallMeasureLineCoord(w,"y",p.y)};
}
function wallMeasureDetach(w, item) {
  if (!w) return;
  for (const d of w.measurements || []) for (const p of [d.a,d.b]) for (const axis of wallMeasureAxes) {
    if (p[axis].item === item) p[axis] = {mm:Math.round(wallMeasureLineCoord(w,axis,p[axis]))};
  }
}
function wallGuideLines(w, axis, omit) {
  const other = axis === "x" ? "y" : "x";
  const start = axis === "x" ? "w" : "h";
  const across = axis === "x" ? "h" : "w";
  const list = [0,1,2].map((anchor)=>({anchor,at:wallMeasureMax(w,axis)*anchor/2,min:0,max:wallMeasureMax(w,other)}));
  for (const item of w.items) {
    if (item.id === omit) continue;
    const m = wallMountedSize(item);
    for (const anchor of [0,1,2]) list.push({anchor,item:item.id,at:item[axis]+m[start]*anchor/2,min:item[other],max:item[other]+m[across]});
  }
  return list;
}
function wallMeasurementSnap(w, raw, rect) {
  const result = {};
  for (const axis of wallMeasureAxes) {
    const other=axis === "x" ? "y" : "x";
    const px = axis === "x" ? rect.width : rect.height;
    const oth = axis === "x" ? rect.height : rect.width;
    const limit = Math.min(140,9*wallMeasureMax(w,axis)/Math.max(px,1));
    const transverse = Math.min(140,9*wallMeasureMax(w,other)/Math.max(oth,1));
    let found, score = Infinity;
    for (const line of wallGuideLines(w,axis)) {
      const dist=Math.abs(raw[axis]-line.at);
      if (dist > limit || raw[other] < line.min-transverse || raw[other] > line.max+transverse) continue;
      const candidate = dist / limit + (line.item ? 0 : .001);
      if (candidate < score) { found=line; score=candidate; }
    }
    result[axis]=found ? {mm:Math.round(found.at),anchor:found.anchor,...(found.item ? {item:found.item} : {})} :
      {mm:Math.max(0,Math.min(wallMeasureMax(w,axis),Math.round(raw[axis])))};
  }
  return result;
}
function wallPlacementSnap(w, item, pos, limit, omit) {
  const size=wallMountedSize(item), result={...pos};
  for (const axis of wallMeasureAxes) {
    const max=wallMeasureMax(w,axis);
    const span=size[axis === "x" ? "w" : "h"];
    let score=Infinity;
    for (const guide of wallGuideLines(w,axis,omit)) for (const offset of [0,span/2,span]) {
      const next=guide.at-offset, dx=Math.abs(next-pos[axis]);
      if (next>=0 && next<=max-span && dx<=limit && dx<score) {result[axis]=Math.round(next);score=dx;}
    }
  }
  return result;
}
function wallMeasurementValue(w,d) {
  const a=wallMeasureResolved(w,d.a), b=wallMeasureResolved(w,d.b);
  return d.kind === "x" ? Math.abs(a.x-b.x) : d.kind === "y" ? Math.abs(a.y-b.y) : Math.hypot(a.x-b.x,a.y-b.y);
}
function wallMeasurementLabel(w,d) {
  return new Intl.NumberFormat("ja-JP",{maximumFractionDigits:1}).format(wallMeasurementValue(w,d))+" mm";
}
function wallMeasurementDraw(w,d,ghost=false) {
  const a=wallMeasureResolved(w,d.a), b=wallMeasureResolved(w,d.b);
  const normal = d.kind === "x" ? "y" : d.kind === "y" ? "x" : "";
  const p={...a},q={...b};
  if (normal) p[normal]=q[normal]=(a[normal]+b[normal])/2;
  const toPct=(axis,v)=>100*v/wallMeasureMax(w,axis);
  const line=(l,r)=>`<line x1="${toPct("x",l.x)}%" y1="${toPct("y",l.y)}%" x2="${toPct("x",r.x)}%" y2="${toPct("y",r.y)}%"/>`;
  const point=(r)=>`<circle cx="${toPct("x",r.x)}%" cy="${toPct("y",r.y)}%" r="3"/>`;
  const middle={x:(p.x+q.x)/2,y:(p.y+q.y)/2};
  const percent=(axis)=>Math.max(0,Math.min(100,toPct(axis,middle[axis])));
  const style=`--measure-x:${percent("x")};--measure-y:${percent("y")}`;
  return [`<g class="${ghost?"wall-measure-ghost":""}">${line(a,p)}${line(b,q)}${line(p,q)}${point(a)}${point(b)}</g>`,
    `<span class="wall-measure-number ${ghost?"wall-measure-ghost":""}" style="${style}">${wallMeasurementLabel(w,d)}</span>`];
}
function wallMeasurementKind(w,a,b) {
  if (wallMeasureKinds.includes(wallMeasureMode.kind)) return wallMeasureMode.kind;
  const start=wallMeasureResolved(w,a),end=wallMeasureResolved(w,b);
  return Math.abs(end.x-start.x) >= Math.abs(end.y-start.y) ? "x" : "y";
}
function wallMeasurementLayer(w,canvas) {
  const layer=canvas?.parentElement?.querySelector(".wall-measure-overlay");
  if (!layer) return;
  const lines=[], labels=[];
  for (const d of w.measurements || []) {
    const [l,n]=wallMeasurementDraw(w,d); lines.push(l); labels.push(n);
  }
  if (wallMeasureMode.enabled && wallMeasureMode.hoverWall === w.id && wallMeasureMode.cursor) {
    const cursor=wallMeasureMode.cursor;
    if (wallMeasureMode.first && wallMeasureMode.wall === w.id) {
      const d={kind:wallMeasurementKind(w,wallMeasureMode.first,cursor),a:wallMeasureMode.first,b:cursor};
      const [l,n]=wallMeasurementDraw(w,d,true);lines.push(l);labels.push(n);
    }
    const {x,y}=wallMeasureResolved(w,cursor);
    lines.push(`<circle class="wall-measure-cursor" cx="${100*x/w.width}%" cy="${100*y/w.height}%" r="5"/>`);
  }
  layer.innerHTML=`<svg width="100%" height="100%">${lines.join("")}</svg>${labels.join("")}`;
}
function wallMeasurementRenderList() {
  const list=$("#exhibitionMeasurementList");
  if (!list) return;
  const w=wallFind(wallPlanner.selectedWall);
  list.replaceChildren();
  for (const d of w?.measurements || []) {
    const li=document.createElement("li");
    li.textContent=({x:"水平",y:"垂直",line:"直線"}[d.kind])+" "+wallMeasurementLabel(w,d)+" ";
    const remove=document.createElement("button");
    remove.type="button";remove.dataset.wallMeasureRemove=d.id;remove.textContent="削除";
    remove.setAttribute("aria-label",li.textContent+"の寸法線を削除");
    li.append(remove);list.append(li);
  }
  list.hidden=!list.childElementCount;
}
function wallMeasurementSync() {
  const button=$("#exhibitionMeasure");
  if (!button) return;
  button.setAttribute("aria-pressed",String(wallMeasureMode.enabled));
  button.textContent=wallMeasureMode.enabled ? "寸法の追加を終了" : "＋ 寸法を追加";
  $("#exhibitionMeasureKind").disabled=!wallMeasureMode.enabled;
  $("#exhibitionWalls").classList.toggle("is-measuring",wallMeasureMode.enabled);
  const hint=$("#exhibitionMeasureHint");
  hint.textContent=!wallMeasureMode.enabled ? "同じ壁で2点を選ぶと寸法線を表示します。" :
    wallMeasureMode.first ? "同じ壁の2点目を選んでください。Escで取り消せます。" :
    "1点目を選んでください。壁や表具込みの端・中央に吸着します。";
}
function wallMeasurementReset(enabled=false) {
  Object.assign(wallMeasureMode,{enabled,wall:"",first:null,cursor:null,hoverWall:"",keyboardRaw:null});
  wallMeasurementSync();
  for (const canvas of all("[data-design-wall]")) {
    const w=wallFind(canvas.dataset.designWall);
    if (w) wallMeasurementLayer(w,canvas);
  }
}
function wallMeasurementCursor(w,canvas,raw) {
  const previous=wallMeasureMode.hoverWall;
  wallMeasureMode.hoverWall=w.id;
  wallMeasureMode.cursor=wallMeasurementSnap(w,raw,canvas.getBoundingClientRect());
  if (previous && previous!==w.id) {
    const prior=wallFind(previous);
    if (prior) wallMeasurementLayer(prior,$(`[data-design-wall="${previous}"]`));
  }
  wallMeasurementLayer(w,canvas);
}
function wallMeasurementEvent(canvas,event) {
  const w=wallFind(canvas.dataset.designWall);
  if (!w) return;
  const r=canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  wallMeasurementCursor(w,canvas,{
    x:Math.max(0,Math.min(w.width,(event.clientX-r.left)/r.width*w.width)),
    y:Math.max(0,Math.min(w.height,(event.clientY-r.top)/r.height*w.height))
  });
}
function wallMeasurementPick(canvas) {
  const w=wallFind(canvas.dataset.designWall), p=wallMeasureMode.cursor;
  if (!w || !p || wallMeasureMode.hoverWall!==w.id) return;
  wallSelect(w.id);
  if (!wallMeasureMode.first) {
    wallMeasureMode.first=p;wallMeasureMode.wall=w.id;
  } else if (wallMeasureMode.wall!==w.id) {
    wallStatus("寸法線の2点は同じ壁で選んでください。");
    return;
  } else {
    if (wallPlanner.plan.walls.reduce((n,wall)=>n+(wall.measurements?.length || 0),0)>=wallMeasurementLimit) {
      wallStatus("寸法線は展示案ごとに120本までです。不要な寸法線を削除してください。"); return;
    }
    const d={id:wallUuid(),kind:wallMeasurementKind(w,wallMeasureMode.first,p),a:wallMeasureMode.first,b:p};
    if (!wallMeasurementValue(w,d)) {wallStatus("距離が0にならない2点を選んでください。");return;}
    (w.measurements ??= []).push(d);
    wallPlanner.dirty=true;
    wallMeasureMode.first=null;wallMeasureMode.wall="";
    wallMeasurementRenderList();
    wallStatus(wallMeasurementLabel(w,d)+"の寸法線を追加しました。");
  }
  wallMeasurementSync();
  wallMeasurementLayer(w,canvas);
}
function bindWallMeasurements(panel) {
  $("#exhibitionWalls").insertAdjacentHTML("beforebegin",`
    <div class="exhibition-toolbar wall-measure-tools">
      <label class="checkbox"><input type="checkbox" id="exhibitionArtworkSnap">作品配置をスナップ</label>
      <label>吸着の許容差（mm）<input type="number" id="exhibitionArtworkSnapTolerance" value="20" min="1" max="1000" step="1" disabled></label>
      <button type="button" id="exhibitionMeasure" aria-pressed="false" aria-describedby="exhibitionMeasureHint">＋ 寸法を追加</button>
      <label>寸法線の方向<select id="exhibitionMeasureKind" disabled><option value="auto">自動（水平・垂直）</option><option value="x">水平</option><option value="y">垂直</option><option value="line">2点間の直線</option></select></label>
      <p id="exhibitionMeasureHint" class="hint" role="status">同じ壁で2点を選ぶと寸法線を表示します。</p>
    </div>`);
  $("#exhibitionStatus").insertAdjacentHTML("afterend",`
    <ul id="exhibitionMeasurementList" class="wall-measure-list" aria-label="選択した壁の寸法線" hidden></ul>`);
  $("#exhibitionArtworkSnap").addEventListener("change",(e)=>{$("#exhibitionArtworkSnapTolerance").disabled=!e.target.checked;});
  $("#exhibitionMeasureKind").addEventListener("change",(e)=>{wallMeasureMode.kind=e.target.value;});
  panel.addEventListener("pointermove",(e)=>{
    const c=e.target.closest("[data-design-wall]");
    if (wallMeasureMode.enabled && c && e.pointerType!=="touch") {wallMeasureMode.keyboardRaw=null;wallMeasurementEvent(c,e);}
  });
  panel.addEventListener("keydown",(e)=>{
    if (!wallMeasureMode.enabled) return;
    if (e.key==="Escape") {
      e.preventDefault();e.stopImmediatePropagation();
      wallMeasurementReset(Boolean(wallMeasureMode.first));
      return;
    }
    const c=e.target.closest("[data-design-wall]");
    if (!c || c!==e.target || !(e.key==="Enter" || Object.hasOwn(wallArrows,e.key))) return;
    const w=wallFind(c.dataset.designWall);
    if(!w)return;
    e.preventDefault();e.stopImmediatePropagation();
    if (wallMeasureMode.hoverWall!==w.id || !wallMeasureMode.keyboardRaw) wallMeasureMode.keyboardRaw={x:w.width/2,y:w.height/2};
    const raw=wallMeasureMode.keyboardRaw;
    if (e.key!=="Enter") {
      const [dx,dy]=wallArrows[e.key],step=e.shiftKey?100:10;
      raw.x=Math.max(0,Math.min(w.width,raw.x+dx*step));raw.y=Math.max(0,Math.min(w.height,raw.y+dy*step));
    }
    wallMeasurementCursor(w,c,raw);
    if (e.key==="Enter") wallMeasurementPick(c);
  },true);
}

// A session-only checkpoint remains separate from named drafts and public plans.
const wallWorkingKey = () => wallStore() + ":working";
let wallWorkingTimer = null;
let wallWorkingScroll = [0, 0];
function wallWriteWorkingState() {
  clearTimeout(wallWorkingTimer);wallWorkingTimer=null;
  const p=wallPlanner.plan;
  if (!p) return;
  const host=$("#exhibitionWalls");
  if (state.route === "exhibition" && !$("#exhibitionPanel").hidden) {
    wallWorkingScroll=[host.scrollLeft,host.scrollTop];
  }
  // Keep an in-progress name even when the editor is temporarily blank.
  const plan=wallName(p.name,100) ? p : {...p,name:"無題の展示案"};
  if (!wallValidate(plan)) return;
  const snap=$("#exhibitionArtworkSnap"), tolerance=$("#exhibitionArtworkSnapTolerance");
  const working={
    plan,name:p.name,dirty:wallPlanner.dirty,zoom:wallPlanner.zoom,
    selectedWall:wallPlanner.selectedWall,selectedItem:wallPlanner.selectedItem,
    source:wallPlanner.source,pending:wallPlanner.pending,scroll:wallWorkingScroll,
    wallSnap:$("#exhibitionSnap").checked,artSnap:snap.checked,tolerance:tolerance.value,
    measure:{enabled:wallMeasureMode.enabled,kind:wallMeasureMode.kind,
      wall:wallMeasureMode.wall,first:wallMeasureMode.first}
  };
  try {sessionStorage.setItem(wallWorkingKey(),JSON.stringify(working));}
  catch { /* Editing and regular draft saving work without session storage. */ }
}
function wallScheduleWorkingState() {
  clearTimeout(wallWorkingTimer);
  wallWorkingTimer=setTimeout(wallWriteWorkingState,100);
}
function wallRestoreWorkingState() {
  let active;
  try {active=JSON.parse(sessionStorage.getItem(wallWorkingKey()) || "null");}
  catch {return false;}
  if (!active || !wallValidate(active.plan)) return false;
  wallPlanner.plan=active.plan;
  if (typeof active.name === "string" && active.name.length <= 100 && !active.name.includes("\0")) wallPlanner.plan.name=active.name;
  wallPlanner.dirty=active.dirty === true;
  if (wallInt(active.zoom,40,250)) wallPlanner.zoom=active.zoom;
  const wall=wallFind(active.selectedWall);
  if (wall) {
    wallPlanner.selectedWall=wall.id;
    if (wall.items.some((i)=>i.id===active.selectedItem)) wallPlanner.selectedItem=active.selectedItem;
  }
  if (wallId(active.source)) wallPlanner.source=active.source;
  const work=active.pending?.work;
  const item=active.pending?.item;
  if (wallWorkId(work) && wallWork(work)) wallPlanner.pending={work};
  if (wallId(item) && wallLocate(item).i) wallPlanner.pending={item};
  if (wallManualPaper(active.pending?.paper)) wallPlanner.pending={paper:active.pending.paper};
  if (Array.isArray(active.scroll) && active.scroll.length===2 &&
      active.scroll.every((n)=>Number.isFinite(n) && n>=0)) wallWorkingScroll=active.scroll;
  if (typeof active.wallSnap==="boolean") $("#exhibitionSnap").checked=active.wallSnap;
  const snap=$("#exhibitionArtworkSnap"), tolerance=$("#exhibitionArtworkSnapTolerance");
  snap.checked=active.artSnap===true;
  tolerance.disabled=!snap.checked;
  if (typeof active.tolerance==="string" && (active.tolerance==="" ||
      /^\d{1,4}$/.test(active.tolerance))) tolerance.value=active.tolerance;
  const measure=active.measure;
  if (measure?.enabled===true) {
    wallMeasureMode.enabled=true;
    wallMeasureMode.kind=wallMeasureKinds.includes(measure.kind)?measure.kind:"auto";
    $("#exhibitionMeasureKind").value=wallMeasureMode.kind;
    const measured=wallFind(measure.wall);
    const point=measure.first;
    if (measured && point && wallSafeMeasurement({id:wallUuid(),kind:"line",a:point,b:point},measured,new Set())) {
      wallMeasureMode.wall=measured.id;wallMeasureMode.first=point;
    }
    wallMeasurementSync();
  }
  return true;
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
  wallMeasurementRenderList();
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
  const ids = (list?.works || []).concat(wallPlanner.plan.walls.flatMap((w) => w.items.flatMap((i) => i.work ? [i.work] : [])));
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
  if (i.manual) return i.manual.title;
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
    if (wallMeasureMode.enabled || event.pointerType === "touch" || event.buttons || $("#detailDialog").open) return;
    if (preview.contains(event.target)) {
      clearTimeout(wallPreviewTimer);
      return;
    }
    const anchor = event.target.closest("[data-preview-work], [data-design-item]");
    if (!anchor) return;
    clearTimeout(wallPreviewTimer);
    if (anchor === wallPreviewAnchor) return;
    const {i} = wallLocate(anchor.dataset.designItem);
    const work = i?.manual ? wallManualWork(i) : wallWork(i?.work ?? anchor.dataset.previewWork);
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
    const title = i?.manual ? escape(work.title) : detailButton(work);
    preview.innerHTML = `<strong>${title}</strong>${wallVoteBadge(i?.manual ? null : work.id)}<dl>${metadata.filter(([, value]) => value)
      .map(([label, value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join("")}</dl>`;
    wallUpdateVotes(preview);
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
  $("#exhibitionManualEdit").hidden = !i?.manual;
  $("#exhibitionMount").hidden = !i;
  $("#exhibitionMountHint").hidden = Boolean(i);
  if (!i) return;
  const mount = i.mount ?? wallDefaultMount;
  const height = $("#exhibitionScrollHeight");
  if (height) {
    height.min = i.h + 1;
    height.value = mount.top + mount.bottom ? wallMountedSize(i).h : "";
  }
  const moving = wallPlanner.pending?.item === i.id;
  const work = wallWork(i.work);
  const title = $("#exhibitionMountTitle");
  title.textContent = wallArtworkTitle(i);
  title.parentElement.querySelector(".wall-votes")?.remove();
  title.insertAdjacentHTML("afterend", wallVoteBadge(i.work));
  wallUpdateVotes(title.parentElement);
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
  if (field !== "color" && !wallInt(value, 0, Number.MAX_SAFE_INTEGER)) {
    wallRenderMountControls();
    $("#exhibitionMountStatus").textContent = "余分の寸法を 0 以上の整数（mm）で入力してください。";
    return;
  }
  wallApplyMount(w, i, {...previous, [field]: value});
}

function wallAutoMount() {
  const {w, i} = wallLocate(wallPlanner.selectedItem);
  if (!i) return;
  const input = $("#exhibitionScrollHeight");
  const total = input.valueAsNumber;
  const status = $("#exhibitionMountStatus");
  if (!wallInt(total, i.h + 1, w.height)) {
    status.textContent = i.h >= w.height ? "本紙が壁の高さと同じため、上下に余白を追加できません。"
      : `装丈は本紙より長く、壁に収まる ${i.h + 1}〜${w.height} mm の整数で入力してください。`;
    input.focus();
    return;
  }
  const extra = total - i.h;
  const top = Math.round(extra * 0.6);
  // Approximate two-sun pillars, scaled down for narrow paper or short mounts.
  const side = Math.max(1, Math.round(Math.min(60, i.w * 0.15, extra * 0.15)));
  if (i.w + 2 * side > w.width) {
    status.textContent = `左右各 ${side} mm を加えると壁幅を超えます。左右の余白を手動で設定してください。`;
    return;
  }
  wallApplyMount(w, i, {...(i.mount ?? wallDefaultMount), top, bottom: extra - top, side});
  status.textContent = "掛け軸の余白を自動設定しました。";
}

function wallApplyMount(w, i, mount) {
  const previous = i.mount ?? wallDefaultMount;
  let message = "";
  if (Object.keys(wallDefaultMount).some(key => mount[key] !== previous[key])) {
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
      wallMeasurementLayer(w,$(`[data-design-wall="${w.id}"]`));
      wallMeasurementRenderList();
    } else {
      message = "表具込みの寸法が壁より大きくなります。余分の寸法を小さくしてください。";
    }
  }
  wallRenderMountControls();
  if (message) $("#exhibitionMountStatus").textContent = message;
}

function wallCanvasPoint(w, canvas, event) {
  const rect=canvas.getBoundingClientRect();
  return {
    x:(event.clientX-rect.left)/rect.width*w.width,
    y:(event.clientY-rect.top)/rect.height*w.height,
  };
}
function wallArtworkPlacement(w, canvas, payload, event) {
  const old=wallLocate(payload.item), work=wallWork(payload.work), paper=old.i ?? payload.paper ?? wallSize(work);
  if (!paper) throw new Error("この作品は寸法を確認できません。");
  if (!old.i && wallPlanner.plan.walls.reduce((n,w)=>n+w.items.length,0)>=250) throw new Error("作品は250点まで配置できます。");
  const size=wallMountedSize(paper);
  const point=event ? wallCanvasPoint(w,canvas,event) : {x:w.width/2,y:w.height/2};
  const grab=payload.grab ?? {x:size.w/2,y:size.h/2};
  let pos=wallPosition(w,paper,point.x-grab.x,point.y-grab.y);
  if (!pos) throw new Error("作品がこの壁に収まりません。");
  if (event && $("#exhibitionArtworkSnap").checked) {
    const tolerance=$("#exhibitionArtworkSnapTolerance").valueAsNumber;
    if (!wallInt(tolerance,1,1000)) throw new Error("吸着の許容差は1～1000 mmの整数で入力してください。");
    pos=wallPlacementSnap(w,paper,pos,tolerance,old.i?.id);
  }
  return {old, item:{...paper,...(!paper.manual && {work: old.i?.work ?? work.id}),...pos}};
}
function wallStatus(msg) { $("#exhibitionStatus").textContent=msg; }
function wallCanvas(canvas,payload,event) {
  const w=wallFind(canvas.dataset.designWall);
  if (!w) return;
  const {old,item}=wallArtworkPlacement(w,canvas,payload,event);
  if (old.w) {
    if (old.w!==w) wallMeasureDetach(old.w,item.id);
    old.w.items=old.w.items.filter((i)=>i.id!==item.id);
  } else {
    item.id=wallUuid();
  }
  w.items.push(item);
  wallSelect(w.id);
  wallPlanner.selectedItem = item.id;
  wallPlanner.pending=null; wallPlanner.dirty=true; wallRenderBoards(); wallRenderSources();
  $(`[data-design-item="${item.id}"]`)?.focus({preventScroll:true});
  wallStatus(w.name+"に配置しました。");
}

function wallOpenManualDialog(item) {
  const form = $("#exhibitionManualForm");
  form.reset();
  form.dataset.item = item?.id ?? "";
  $("#exhibitionManualTitle").textContent = item ? "目録外資料を編集" : "目録外資料を追加";
  $("#exhibitionManualSubmit").textContent = item ? "変更を適用" : "配置先を選ぶ";
  for (const name of Object.keys(wallManualFields)) form.elements.namedItem(name).value = item?.manual[name] ?? "";
  form.elements.namedItem("width").value = item?.w ?? "";
  form.elements.namedItem("height").value = item?.h ?? "";
  $("#exhibitionManualError").textContent = "";
  $("#exhibitionManualDialog").showModal();
}

function wallSubmitManual(form) {
  const values = new FormData(form);
  const manual = Object.fromEntries(Object.keys(wallManualFields).map((name) => [name, values.get(name).trim()])
    .filter(([, value]) => value));
  const paper = {manual,w:Number(values.get("width")),h:Number(values.get("height"))};
  if (!wallManualPaper(paper)) throw new Error("資料名と、mm単位の幅・高さを入力してください。");
  const {w,i} = wallLocate(form.dataset.item);
  if (form.dataset.item) {
    if (!i?.manual) throw new Error("編集する資料が見つかりません。");
    const pos = wallPosition(w,{...i,...paper},i.x,i.y);
    if (!pos) throw new Error("表具込みの寸法が壁面に収まりません。");
    Object.assign(i,paper,pos);
    wallPlanner.dirty = true;
    wallRenderBoards();
    wallStatus("目録外資料の情報を更新しました。");
  } else {
    if (!wallPlanner.plan.walls.some((wall) => paper.w <= wall.width && paper.h <= wall.height)) {
      throw new Error("この寸法の資料を置ける壁面がありません。");
    }
    wallMeasurementReset();
    wallPlanner.pending = {paper};
    wallRenderSources();
    wallRenderMountControls();
    wallStatus("配置先の壁面を選んでください。");
  }
  $("#exhibitionManualDialog").close();
  if (!i) $(`[data-design-wall="${wallPlanner.selectedWall}"]`)?.focus();
  wallScheduleWorkingState();
}

function bindWallArtworkDrag(panel) {
  let payload;
  const type="application/x-kcua-wall";
  const preview=document.createElement("div");
  preview.className="wall-placement-preview";
  preview.setAttribute("aria-hidden","true");
  // The wall preview shows the actual placement, including snap and edge limits.
  const dragImage=document.createElement("canvas");
  dragImage.width=dragImage.height=1;
  const clear=()=>{ payload=null; preview.remove(); };

  panel.addEventListener("dragstart",(event)=>{
    const source=event.target.closest('[draggable="true"]');
    if (!source) return;
    const {designItem:item,previewWork:work}=source.dataset;
    if (!item && !work) return;
    if (wallMeasureMode.enabled) { event.preventDefault(); return; }
    payload={item,work};
    if (item) {
      const old=wallLocate(item);
      const point=wallCanvasPoint(old.w,source.closest("[data-design-wall]"),event);
      payload.grab={x:point.x-old.i.x,y:point.y-old.i.y};
    }
    event.dataTransfer.setData(type,item ?? work);
    event.dataTransfer.effectAllowed=item ? "move" : "copy";
    event.dataTransfer.setDragImage(dragImage,0,0);
  });
  panel.addEventListener("dragover",(event)=>{
    const canvas=event.target.closest("[data-design-wall]");
    if (!payload || !canvas || wallMeasureMode.enabled || !event.dataTransfer.types.includes(type)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect=payload.item ? "move" : "copy";
    try {
      const {item}=wallArtworkPlacement(wallFind(canvas.dataset.designWall),canvas,payload,event);
      preview.style.cssText=wallArtworkStyle(item);
      if (preview.parentElement!==canvas) canvas.append(preview);
    } catch {
      preview.remove();
    }
  });
  panel.addEventListener("dragleave",(event)=>{
    const canvas=preview.parentElement;
    if (canvas?.contains(event.target) && !canvas.contains(event.relatedTarget)) preview.remove();
  });
  panel.addEventListener("drop",(event)=>{
    const canvas=event.target.closest("[data-design-wall]");
    if (!payload || !canvas || !event.dataTransfer.getData(type)) return;
    event.preventDefault();
    const placement=payload;
    clear();
    if (wallMeasureMode.enabled) return;
    try { wallCanvas(canvas,placement,event); } catch (error) { wallStatus(error.message); }
  });
  panel.addEventListener("dragend",clear);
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
      '<div class="wall-board-surface"><div class="wall-canvas" tabindex="0" role="region" aria-label="'+escape(w.name)+'" data-design-wall="'+w.id+'">'+
      w.items.map((i)=>{
        const msg = escape(wallArtworkLabel(i));
        return `<button type="button" class="wall-art" draggable="true" data-design-item="${i.id}"
          aria-pressed="${i.id === wallPlanner.selectedItem}" aria-label="${msg}" style="${wallArtworkStyle(i)}">
          <span class="wall-paper">${wallPhoto(wallWork(i.work), true) || escape(wallArtworkTitle(i))}</span>${wallVoteBadge(i.work)}</button>`;
      }).join("")+'</div><div class="wall-measure-overlay" aria-hidden="true"></div></div><p class="hint">'+number.format(w.width)+' × '+number.format(w.height)+' mm · '+w.items.length+'点</p></section>';
  }).join("");
  wallUpdateVotes(layout);
  for (const canvas of layout.querySelectorAll("[data-design-wall]")) wallMeasurementLayer(wallFind(canvas.dataset.designWall),canvas);
  wallLayoutExtent();
  wallRenderControls();
  wallRenderMountControls();
  host.scrollLeft=left; host.scrollTop=top;
}
// The plan stores work IDs, not the list from which each work was placed.
function wallVoteBadge(work) {
  return catalogAPI && work ? `<span class="wall-votes" data-wall-votes="${escape(work)}"></span>` : "";
}
function wallUpdateVotes(root) {
  if (!catalogAPI) return;
  const source = state.lists.find(l => l.id === wallPlanner.source);
  const members = new Set(source?.works);
  for (const badge of root.querySelectorAll("[data-wall-votes]")) {
    const work = badge.dataset.wallVotes;
    const local = members.has(work);
    const count = listLikes.workCount(work, local ? source.id : null);
    const scope = local ? source.name : "全共有リスト合計";
    badge.textContent = count == null ? "" : (count ? "♥ " : "♡ ") + (local ? "" : "計") + number.format(count);
    badge.title = count == null ? "" : `${scope}のいいね ${count}件`;
    badge.setAttribute("aria-label", badge.title);
    badge.classList.toggle("has-votes", count > 0);
  }
}
function wallRefreshVotes() {
  if (!catalogAPI || state.route !== "exhibition") return;
  writeTask(async () => {
    if (state.route !== "exhibition") return;
    const changed = await listLikes.refresh();
    if (state.route !== "exhibition") return;
    if (changed && $("#exhibitionOrder").value === "liked") wallRenderSources();
    else wallUpdateVotes($("#exhibitionPanel"));
  });
}
function wallRenderSources() {
  wallEnsureLinkedWorks();
  $("#exhibitionManualCancel").hidden = !wallPlanner.pending?.paper;
  const opts=[["candidates","検討候補"],...state.lists.map((l)=>[l.id,l.name])];
  if(listView.loaded && !opts.some(([id])=>id===wallPlanner.source))wallPlanner.source="candidates";
  $("#exhibitionSource").innerHTML=options(opts,opts.some(([id])=>id===wallPlanner.source)?wallPlanner.source:"candidates");
  const list=state.lists.find((l)=>l.id===wallPlanner.source);
  const works=list?(list.works||[]).map(wallWork).filter(Boolean):state.works.filter((w)=>noteOf(w.id).shortlisted);
  // Both branches build a new array. Stable ties retain the source order.
  if (catalogAPI && $("#exhibitionOrder").value === "liked") {
    const score = w => listLikes.workCount(w.id, list?.id) ?? 0;
    works.sort((a, b) => score(b) - score(a));
  }
  const host = $("#exhibitionWorks");
  if (wallPreviewAnchor && host.contains(wallPreviewAnchor)) wallHidePreview();
  host.innerHTML=works.map((w)=>{
    const s=wallSize(w);
    return `<div class="wall-candidate" data-preview-work="${w.id}" draggable="${Boolean(s)}">
      <button type="button" class="wall-candidate-place" data-design-work="${w.id}"
        aria-label="${escape(titleOf(w))}の配置先を選ぶ" aria-pressed="${wallPlanner.pending?.work === w.id}" ${s ? "" : "disabled"}>
        ${wallPhoto(w) || "配置"}</button>
      <div>${detailButton(w)}${wallVoteBadge(w.id)}<small>${s ? wallFormatSize(s) : "寸法要確認"}</small></div>
    </div>`;
  }).join("") || '<p class="hint">このリストに作品がありません。</p>';
  wallUpdateVotes($("#exhibitionPanel"));
}
let wallPublicLinkAttempt = "";
const wallPublicID = () => new URLSearchParams(location.hash.split("?", 2)[1] || "").get("plan");
function wallPublicURL(id) {
  const url=new URL(location.pathname,location.origin);
  url.hash=id?"exhibition?plan="+id:"exhibition";
  return url;
}
function wallSetPublicURL(id) {
  wallPublicLinkAttempt=id||"";
  if(catalogRoute()==="exhibition") updateViewURL(wallPublicURL(id),true);
}
function wallOpenPublished(plan) {
  return wallOpen(wallOwnerKey(plan.id)?plan:{...plan,id:wallUuid()},plan.id);
}
async function wallOpenLinkedPlan() {
  const id=wallPublicID();
  if(!id){wallPublicLinkAttempt="";return;}
  if(wallPublicLinkAttempt===id)return;
  wallPublicLinkAttempt=id;
  if(!wallId(id)){wallStatus("公開案のリンクを確認してください。");return;}
  if(!catalogAPI){wallStatus("この環境では公開案を読み込めません。");return;}
  const active=()=>catalogRoute()==="exhibition"&&wallPublicID()===id&&wallPublicLinkAttempt===id;
  try{
    const url=new URL("./exhibition-designs",catalogAPI);
    const direct=new URL(url);direct.searchParams.set("id",id);
    let plan;
    const response=await fetch(direct);
    if(response.ok)plan=(await response.json()).design;
    else if(response.status===400 || response.status===405){
      // Older deployments only serve the latest public plans as an unfiltered list.
      plan=(await fetchJSON(url)).designs?.find((p)=>p.id===id);
    }else if(response.status!==404)throw new Error("公開案を読み込めません。");
    if(!active())return;
    if(!wallValidate(plan)||plan.id!==id){wallStatus("公開案が見つかりません。公開が取り消されたか、共有先が未更新の可能性があります。");return;}
    if(!wallOpenPublished(plan)){wallSetPublicURL(null);wallRenderSaved();}
  }catch{
    if(active())wallStatus("公開案を読み込めませんでした。再読み込みしてお試しください。");
  }
}

function wallRenderSaved() {
  $("#exhibitionSaved").innerHTML=options([["","下書きを開く"],...wallPlanner.saved.map((p)=>[p.id,p.name])],"");
  $("#exhibitionDelete").disabled=!wallPlanner.saved.some((p)=>p.id===wallPlanner.plan.id);
  $("#exhibitionCloud").hidden=!wallPlanner.online;
  $("#exhibitionCopyPublishedLink").hidden=!wallId(wallPublicID())||wallPlanner.activePublicId!==wallPublicID();
  $("#exhibitionPublished").innerHTML=options([["","公開案を開く"],...wallPlanner.cloud.map((p)=>[p.id,p.name])],"");
  $("#exhibitionUnpublish").disabled=!wallPlanner.cloud.some((p)=>p.id===wallPlanner.plan.id)||!wallOwnerKey(wallPlanner.plan.id);
}
function wallOwnerKey(id) { try {return localStorage.getItem(wallKey(id));} catch {return null;} }
function renderExhibition() {
  let recovered=false;
  if (!wallPlanner.plan) {
    wallPlanner.saved=wallRead();
    recovered=wallRestoreWorkingState();
    if (!recovered) wallPlanner.plan=wallNewPlan();
    wallInitializePositions(wallPlanner.plan);
  }
  $("#exhibitionName").value=wallPlanner.plan.name; $("#exhibitionZoom").value=wallPlanner.zoom;
  wallRenderSources(); wallRenderBoards(); wallRenderSaved();
  if (recovered) {
    const host=$("#exhibitionWalls");
    const scroll=[...wallWorkingScroll];
    requestAnimationFrame(()=>{
      if(state.route==="exhibition") host.scrollTo(...scroll);
    });
    if (wallPlanner.dirty) wallStatus("このタブの作業中の案を復元しました。必要に応じて下書きとして保存できます。");
  }
  if (!listView.loaded) (listView.refresh || refreshLists())?.then(()=>{
    if(state.route==="exhibition")wallRenderSources();
  });
  wallRefreshVotes();
  if(catalogAPI && !wallPlanner.checked) wallRefreshCloud();
  void wallOpenLinkedPlan();
}
function wallOpen(plan,publicId=null) {
  if(wallPlanner.dirty && !confirm("未保存の変更を破棄して開きますか？"))return false;
  if(publicId||wallPublicID())wallSetPublicURL(publicId);
  wallPlanner.activePublicId=publicId;
  wallPlanner.plan = structuredClone(plan);
  wallInitializePositions(wallPlanner.plan);
  wallPlanner.selectedWall = "";
  wallPlanner.selectedItem = "";
  wallPlanner.pending = null;
  wallPlanner.dirty = false;
  wallMeasurementReset();
  renderExhibition();
  wallWriteWorkingState();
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
  for (const button of all("[data-exhibition-elevation]")) button.disabled = wallPlanner.exporting;
}

async function wallExportArtworkList(button) {
  if (wallPlanner.exporting) return;
  const plan = wallPlanner.plan;
  const selected = wallFind(wallPlanner.selectedWall);
  const singleWall = button.dataset.exhibitionExport === "wall";
  if (singleWall && !selected) return;
  const elevations = wallElevationPlacements(plan.walls, wallElevationSettings)
    .filter(({wall}) => !singleWall || wall === selected);
  const name = `${plan.name.trim() || "無題の展示案"} — ${singleWall ? elevations[0].name : "全壁面"}`;
  if (!elevations.some(({placements}) => placements.length)) return;
  const ids = wallElevationWorkIds(elevations);

  const status = $("#exhibitionExportStatus");
  const setStatus = (message) => {
    status.hidden = false;
    status.textContent = message;
  };
  wallPlanner.exporting = true;
  wallRenderArtworkExportControls();
  setStatus("書き出しの準備中です。");
  try {
    if ([...ids].some(id => !wallWork(id))) await loadQuarantine();
    const works = wallElevationListRows(elevations, new Map([...ids].map(id => [id, wallWork(id)])));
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
    wallPlanner.remoteMeasurements = d.measurementAnnotations === true;
    wallPlanner.remoteManual = d.manualMaterials === true;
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
  if (!remove && !wallPlanner.remoteMeasurements && p.walls.some((w)=>w.measurements?.length)) {
    throw new Error("公開先が寸法線の保存に対応していません。展示案は下書きまたは JSON で保存できます。");
  }
  if (!remove && !wallPlanner.remoteManual && p.walls.some((w)=>w.items.some((i)=>i.manual))) {
    throw new Error("公開先が目録外資料の保存に対応していません。");
  }
  if(!confirm(remove?"この展示案の公開を取り消しますか？":"展示案の名前、作品配置、入力した目録外資料の情報をすべての利用者に公開しますか？"))return;
  let key=wallOwnerKey(p.id);
  if(!key && !remove) {
    key=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
    localStorage.setItem(wallKey(p.id),key);
  }
  if(!key)throw new Error("編集キーがこのブラウザーにありません。");
  const url=new URL("./exhibition-designs",catalogAPI);url.searchParams.set("id",p.id);
  await fetchJSON(url,remove?"DELETE":"PUT",remove?undefined:p,{Authorization:"Bearer "+key});
  if(wallPlanner.plan.id===p.id&&catalogRoute()==="exhibition"){
    wallPlanner.activePublicId=remove?null:p.id;
    wallSetPublicURL(wallPlanner.activePublicId);
  }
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
 bindWallElevationSettings();
 bindWallMeasurements(panel);
 bindWallMovement($("#exhibitionWalls"));
 bindWallWorkPreview(panel);
 if (catalogAPI) {
   $("#exhibitionOrderLabel").hidden = false;
   window.addEventListener("focus", wallRefreshVotes);
 }
 bindWallArtworkDrag(panel);
 $("#exhibitionManualForm").addEventListener("submit",(event)=>{
   event.preventDefault();
   try { wallSubmitManual(event.currentTarget); }
   catch (error) { $("#exhibitionManualError").textContent = error.message; }
 });
 for (const type of ["click","input","change","drop","pointerup","keydown"]) {
   panel.addEventListener(type,wallScheduleWorkingState,true);
 }
 $("#exhibitionWalls").addEventListener("scroll",wallScheduleWorkingState,{passive:true});
 // Flush before a menu click can hide the planner and when a document is replaced.
 document.addEventListener("click",(e)=>{
   if (state.route==="exhibition" && e.target.closest("[data-route]")) wallWriteWorkingState();
 },true);
 window.addEventListener("pagehide",wallWriteWorkingState);
 document.addEventListener("visibilitychange",()=>{if(document.hidden)wallWriteWorkingState();});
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
    if(b?.id==="exhibitionCopyPublishedLink"){
      const id=wallPublicID();
      if(!wallId(id)||wallPlanner.activePublicId!==id)return;
      try{await navigator.clipboard.writeText(wallPublicURL(id).href);wallStatus("公開案のリンクをコピーしました。");}
      catch{wallStatus("コピーできませんでした。アドレス欄のURLをコピーしてください。");}
      return;
    }
    if(b?.id==="exhibitionAutoMount") return wallAutoMount();
    if(b?.id==="exhibitionManualAdd") wallOpenManualDialog();
    else if(b?.id==="exhibitionManualEdit") wallOpenManualDialog(wallLocate(wallPlanner.selectedItem).i);
    else if(b?.id==="exhibitionManualClose") $("#exhibitionManualDialog").close();
    else if(b?.id==="exhibitionManualCancel") {
      wallPlanner.pending = null; wallRenderSources(); wallStatus("目録外資料の配置を取り消しました。");
    } else if(b?.id==="exhibitionMeasure") {
      wallPlanner.pending=null;wallRenderSources();wallRenderMountControls();wallHidePreview();
      wallMeasurementReset(!wallMeasureMode.enabled);
    } else if(b?.dataset.wallMeasureRemove) {
      const w=wallFind(wallPlanner.selectedWall);
      w.measurements=w.measurements.filter((d)=>d.id!==b.dataset.wallMeasureRemove);
      wallPlanner.dirty=true;wallMeasurementRenderList();
      wallMeasurementLayer(w,$(`[data-design-wall="${w.id}"]`));
      $("#exhibitionMeasure").focus({preventScroll:true});
      wallStatus("寸法線を削除しました。");
    } else if(c && wallMeasureMode.enabled && e.detail) {
      e.preventDefault();
      wallMeasurementEvent(c,e);wallMeasurementPick(c);
    } else if(b?.dataset.designWork){wallMeasurementReset();wallPlanner.pending=wallPlanner.pending?.work===b.dataset.designWork?null:{work:b.dataset.designWork};wallRenderSources();wallRenderMountControls();
      $(('[data-design-work="'+b.dataset.designWork+'"]'))?.focus({preventScroll:true});wallStatus(wallPlanner.pending?"配置先をタップ、または壁にフォーカスしてEnter。":"");}
    else if(b?.hasAttribute("data-wall-move"))wallSelect(b.closest("[data-design-card]").dataset.designCard);
    else if(c && wallPlanner.pending){wallCanvas(c,wallPlanner.pending,e.detail?e:null);}
    else if(b?.dataset.designItem){
      wallSelect(c.dataset.designWall);
      wallSelectItem(b.dataset.designItem);
    } else if(b?.id==="exhibitionMoveArtwork"){
      wallMeasurementReset();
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
      if((!w.items.length && !w.measurements?.length)||confirm("壁と配置済みの作品・寸法線を案から外しますか？")){wallPlanner.plan.walls=wallPlanner.plan.walls.filter((x)=>x!==w);wallPlanner.dirty=true;wallRenderBoards();}
    } else if(b?.id==="exhibitionNew")wallOpen(wallNewPlan());
    else if(b?.id==="exhibitionSave"){wallSave();wallRenderSaved();wallStatus("このブラウザーに下書きとして保存しました。");}
    else if(b?.id==="exhibitionDelete"&&confirm("このブラウザーの下書きを削除しますか？ 公開案には影響しません。")){
      const saved=wallPlanner.saved.filter((p)=>p.id!==wallPlanner.plan.id);localStorage.setItem(wallStore(),JSON.stringify(saved));
      wallPlanner.saved=saved;wallPlanner.dirty=false;wallOpen(wallNewPlan());wallStatus("下書きを削除しました。");
    } else if(b?.id==="exhibitionDownload")wallExport();
    else if(b?.dataset.exhibitionExport)await wallExportArtworkList(b);
    else if(b?.dataset.exhibitionElevation)await exportExhibitionElevation(b.dataset.exhibitionElevation,$("#exhibitionElevationScope").value);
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
     if(a.id==="exhibitionOrder"){
       wallRenderSources();
       $("#exhibitionWorks").scrollTop=0;
       return;
     }
     if(a.id==="exhibitionSource"){wallPlanner.source=a.value;wallPlanner.pending=null;wallRenderSources();$("#exhibitionWorks").scrollTop=0;wallRenderMountControls();return;}
     if(a.id==="exhibitionWallSelect"){
       wallSelect(a.value);
       $(`[data-design-card="${a.value}"] [data-wall-move]`)?.scrollIntoView({block: "nearest", inline: "nearest"});
       return;
     }
     if(a.id==="exhibitionSaved"||a.id==="exhibitionPublished"){
       const p=(a.id==="exhibitionSaved"?wallPlanner.saved:wallPlanner.cloud).find((p)=>p.id===a.value);
       if(p){if(a.id==="exhibitionPublished")wallOpenPublished(p);else wallOpen(p);}
       a.value="";return;
     }
     if(a.id==="exhibitionFile"){
       const f=a.files[0];try{
        if(!f||f.size>400000)throw new Error("400KB以下の展示案ファイルを選んでください。");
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
       const canvas=card.querySelector("[data-design-wall]");
       canvas.setAttribute("aria-label",w.name);
       wallMeasurementLayer(w,canvas);
       wallMeasurementRenderList();
       card.querySelector("p").textContent=number.format(w.width)+" × "+number.format(w.height)+" mm · "+w.items.length+"点";
     }
   }catch(error){wallStatus(error.message);}
 });
 panel.addEventListener("keydown",(e)=>{
   const c=e.target.closest("[data-design-wall]");
   if(c===e.target&&e.key==="Enter"&&wallPlanner.pending){e.preventDefault();try{wallCanvas(c,wallPlanner.pending);}catch(error){wallStatus(error.message);}return;}
   const id=e.target.dataset.designItem, {w,i}=wallLocate(id);
   if(!i||!["Delete","Backspace","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
   e.preventDefault();const step=e.shiftKey?100:10;
   if(["Delete","Backspace"].includes(e.key)){
    if (wallPlanner.selectedItem === id) wallPlanner.selectedItem = "";
    wallMeasureDetach(w,i.id);
    w.items=w.items.filter((x)=>x!==i);wallPlanner.dirty=true;wallRenderBoards();
    $(('[data-design-wall="'+w.id+'"]'))?.focus({preventScroll:true});}
   else {Object.assign(i,wallPosition(w,i,i.x+({ArrowLeft:-step,ArrowRight:step}[e.key]||0),i.y+({ArrowUp:-step,ArrowDown:step}[e.key]||0)));
     wallPlanner.dirty=true;wallRenderBoards();$(('[data-design-item="'+id+'"]'))?.focus({preventScroll:true});}
 });
}
