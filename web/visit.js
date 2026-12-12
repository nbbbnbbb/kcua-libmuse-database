"use strict";

const motifs=["動物","人物","風景","植物"];
const groups=["絵手本","模本","卒業制作"];
const pageSize=30;
const featuredIds=new Map([
  "201880001000","112100001000","114240001000","137620165000","116030001000",
  "100700001000","201940001000","116040001000","132390001000","114730001000",
  "200060001000","116050001000","203410001000","201930001000","135350006000",
  "138640001000","114270001000","130011960100","204470001000","201500001000",
  "132410001000","112150001000","138650002000","200390001000","122790001000",
].map((id,i)=>[id,i]));
const defaultVisit={motion:true,speed:18,variation:35,hover:true,zoom:112,gap:5,density:100,trim:true,direction:"mixed"};
const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
let settings=defaultVisit, playing=false, userMotion=false, layoutWidth=0, layoutFrame=0;
const selected=new Set();
let works=[], filtered=[], displayCount=pageSize, loaded=false, loadInFlight=false;

function galleryFilter(items, query, kind, imagesOnly, tags){
  const terms=canon(query).split(/\s+/).filter(Boolean);
  return items.filter((work)=>(!kind||work.kinds.includes(kind))&&(!imagesOnly||work.image)&&
    terms.every((term)=>work.search.includes(term))&&Array.from(tags).every((tag)=>work.tags.has(tag)));
}
function galleryRows(items,width){
  const gap=settings.gap, target=Math.min(242,Math.max(105,width*.185))*100/settings.density;
  const out=[];
  let row=[], total=0;
  for(const work of items){
    const ratio=artworkRatio(work);
    const goal=(sum,count)=>(width-gap*Math.max(0,count-1))/sum;
    if(row.length&&goal(total+ratio,row.length+1)<target&&
       (Math.abs(goal(total,row.length)-target)<Math.abs(goal(total+ratio,row.length+1)-target)||row.length>=8)){
      out.push({row,total,full:true});row=[];total=0;
    }
    row.push(work);total+=ratio;
    if(goal(total,row.length)<=target||row.length>=9){
      out.push({row,total,full:true});row=[];total=0;
    }
  }
  if(row.length)out.push({row,total,full:false});
  return out.map(({row,total,full})=>{
    const fitted=(width-gap*(row.length-1))/total;
    const height=Math.max(18,Math.min(fitted,full?target*1.42:target));
    return {row,height};
  });
}
function motionState(){
  const button=$("#motion");
  const active=playing;
  $("#results").classList.toggle("is-playing",active);
  button.hidden=false;
  button.textContent=active?"流れを止める":"流れを再生";
  button.setAttribute("aria-pressed",String(active));
}
function rebuildGallery(){
  const result=$("#results"), width=Math.floor(result.clientWidth);
  if(!width||!loaded)return;
  const active=document.activeElement?.dataset.work;
  layoutWidth=width;
  result.style.setProperty("--gap",settings.gap+"px");
  result.style.setProperty("--zoom",settings.zoom/100);
  result.classList.toggle("allow-zoom",settings.hover);
  const buffer=document.createDocumentFragment();
  for(const [i,{row,height}] of galleryRows(filtered.slice(0,displayCount),width).entries()){
    const lane=el("div","","gallery-row"), track=el("div","","gallery-track");
    const tileSizes=row.map(work=>Math.min(width,artworkRatio(work)*height));
    const dist=tileSizes.reduce((n,size)=>n+size+settings.gap,0);
    lane.style.setProperty("--row-height",height+"px");
    lane.style.setProperty("--loop-width",dist+"px");
    const jitter=((i*73+19)%97)/48-1;
    const speed=settings.speed*(1+jitter*settings.variation/100);
    lane.style.setProperty("--duration",Math.max(4,dist/speed)+"s");
    const right=settings.direction==="right"||
      (settings.direction==="alternating"&&i%2===1)||
      (settings.direction==="mixed"&&[false,true,false,false,true][i%5]);
    lane.classList.toggle("rightward",right);
    const canFlow=row.length>=2&&dist>=width*.76;
    lane.classList.toggle("can-flow",canFlow);
    // As one set scrolls out, keep enough following sets to cover the lane.
    // The last set has no trailing gap, so include that gap in the coverage math.
    const setCount=canFlow?1+Math.ceil((width+settings.gap)/dist):1;
    for(let setIndex=0;setIndex<setCount;setIndex++){
      const copy=setIndex>0;
      const set=el("div","",copy?"gallery-set gallery-copy":"gallery-set");
      if(copy)set.setAttribute("aria-hidden","true");
      row.forEach((work,j)=>{
        const node=tile(work,{clone:copy,trim:settings.trim,onOpen:openGalleryWork});node.style.width=tileSizes[j]+"px";set.append(node);
      });
      track.append(set);
    }
    lane.append(track);buffer.append(lane);
  }
  result.replaceChildren(buffer);
  if(active)Array.from(result.querySelectorAll(".gallery-set:not(.gallery-copy) button")).find(b=>b.dataset.work===active)?.focus({preventScroll:true});
}
function openGalleryWork(work){
  const params=new URLSearchParams({year:work.firstYear??"undated",work:work.id});
  const link=el("a","年表で見る","visit-detail-link");
  link.href="./visit-timeline.html#"+params;
  details(work,link,settings.trim);
}
function shareState(){
  const state=new URLSearchParams();
  const q=$("#q").value.trim();
  if(q)state.set("q",q);
  if($("#group").value)state.set("group",$("#group").value);
  if(!$("#images").checked)state.set("images","0");
  for(const tag of selected)state.append("tag",tag);
  const hash=state.size?"#"+state.toString():"";
  if(location.hash!==hash)history.replaceState(null,"",location.pathname+location.search+hash);
}
function restore(){
  const state=new URLSearchParams(location.hash.slice(1));
  $("#q").value=(state.get("q")||"").slice(0,120);
  $("#group").value=groups.includes(state.get("group"))?state.get("group"):"";
  $("#images").checked=state.get("images")!=="0";
  selected.clear();
  for(const tag of state.getAll("tag"))if(motifs.includes(tag))selected.add(tag);
}
function openLinkedWork(){
  const id=new URLSearchParams(location.hash.slice(1)).get("work");
  const work=id&&works.find((item)=>item.id===id);
  if(work&&!$("#detail").open)openGalleryWork(work);
}
function showExhibitCover(){
  const cover=$("#exhibit-cover"), work=works.find((item)=>item.id==="116040001000");
  if(!work?.image)return;
  const image=imageInto(cover.querySelector(".exhibit-cover-image"),work,true,settings.trim);
  image.addEventListener("load",()=>{cover.hidden=false;},{once:true});
}
function render(reset=true,updateURL=true){
  if(updateURL)shareState();
  for(const b of document.querySelectorAll("[data-tag]"))b.setAttribute("aria-pressed",b.dataset.tag?selected.has(b.dataset.tag):selected.size===0);
  if(!loaded)return;
  if(reset){
    filtered=galleryFilter(works,$("#q").value,$("#group").value,$("#images").checked,selected);
    displayCount=pageSize;
  }
  const count=Math.min(displayCount,filtered.length);
  rebuildGallery();
  $("#status").textContent=filtered.length?
    nf.format(filtered.length)+"件の収蔵品のうち "+nf.format(count)+"件を表示":
    "条件に合う資料がありません。検索条件を変えてみてください。";
  const more=$("#more"), wasFocused=document.activeElement===more;
  more.hidden=count>=filtered.length;
  if(!reset&&more.hidden&&wasFocused)$("#results .gallery-set:not(.gallery-copy) button:last-child")?.focus();
}

async function initialize(){
  if(loadInFlight)return;
  loadInFlight=true;
  $("#retry").hidden=true;
  $("#status").textContent="資料を読み込んでいます…";
  try{
    works=(await loadVisitWorks())
      .sort((a,b)=>(featuredIds.get(a.id)??999)-(featuredIds.get(b.id)??999));
    loaded=true;render(true,false);
    showExhibitCover();
    openLinkedWork();
  }catch{
    $("#status").textContent="目録を読み込めませんでした。接続を確認してから、もう一度お試しください。";
    $("#retry").hidden=false;
  }finally{loadInFlight=false;}
}
$("#finder").addEventListener("submit",e=>{e.preventDefault();render();});
$("#motifs").addEventListener("click",e=>{
  const button=e.target.closest("[data-tag]");
  if(!button)return;
  const tag=button.dataset.tag;
  if(!tag)selected.clear();
  else if(selected.has(tag))selected.delete(tag);
  else {selected.clear();selected.add(tag);}
  render();
});
for(const field of ["#group","#images"])$(field).addEventListener("change",()=>render());
$("#q").addEventListener("search",()=>render());
$("#clear-filters").addEventListener("click",()=>{
  $("#finder").reset();selected.clear();render();$("#q").focus();
});
$("#more").addEventListener("click",()=>{displayCount+=pageSize;render(false,false);});
$("#retry").addEventListener("click",initialize);
wireVisitDialog();
$("#detail").addEventListener("close",()=>{
  if(new URLSearchParams(location.hash.slice(1)).has("work"))shareState();
});
window.addEventListener("hashchange",()=>{restore();render(true,false);openLinkedWork();});
const full=$("#full-screen");
if(document.fullscreenEnabled&&document.documentElement.requestFullscreen){
  full.hidden=false;
  full.addEventListener("click",async()=>{
    try { if(document.fullscreenElement)await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { /* On unsupported kiosk browsers the current view remains usable. */ }
  });
  document.addEventListener("fullscreenchange",()=>{full.textContent=document.fullscreenElement?"全画面を閉じる":"全画面";});
}
$("#open-finder").addEventListener("click",()=>{
  const panel=$("#finder-panel"), button=$("#open-finder");
  panel.hidden=!panel.hidden;button.setAttribute("aria-expanded",String(!panel.hidden));
  if(!panel.hidden)$("#q").focus();
});
$("#motion").addEventListener("click",()=>{userMotion=true;playing=!playing;motionState();});
reducedMotion.addEventListener?.("change",()=>{if(!userMotion){playing=settings.motion&&!reducedMotion.matches;motionState();}});
new ResizeObserver(()=>{
  if(!loaded||Math.floor($("#results").clientWidth)===layoutWidth)return;
  cancelAnimationFrame(layoutFrame);layoutFrame=requestAnimationFrame(rebuildGallery);
}).observe($("#results"));
const state=new URLSearchParams(location.hash.slice(1));
if(state.has("q")||state.has("group")||state.get("images")==="0"){
  $("#finder-panel").hidden=false;$("#open-finder").setAttribute("aria-expanded","true");
}
restore();render(true,false);
const settingsReady=typeof loadVisitSettings==="function"
  ? loadVisitSettings({preview:new URLSearchParams(location.search).get("preview")==="1"})
  : Promise.resolve(defaultVisit);
Promise.resolve(settingsReady).catch(()=>defaultVisit).then(value=>{
  settings={...defaultVisit,...value};if(!userMotion)playing=settings.motion&&!reducedMotion.matches;motionState();
  initialize();
});
