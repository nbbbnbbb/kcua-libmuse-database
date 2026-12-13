"use strict";

const pageSize=30;
const featuredIds=new Map([
  "201880001000","112100001000","114240001000","137620165000","116030001000",
  "100700001000","201940001000","116040001000","132390001000","114730001000",
  "200060001000","116050001000","203410001000","201930001000","135350006000",
  "138640001000","114270001000","130011960100","204470001000","201500001000",
  "132410001000","112150001000","138650002000","200390001000","122790001000",
].map((id,i)=>[id,i]));
const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
let settings=visitDefaultSettings, playing=false, userMotion=false, layoutWidth=0, layoutFrame=0;
let works=[], filtered=[], displayCount=pageSize, loaded=false, loadInFlight=false;
const more=$("#more");
const moreObserver=typeof IntersectionObserver==="function" ? new IntersectionObserver(entries=>{
  if(entries.some(entry=>entry.isIntersecting))loadMore();
}) : null;
const filters=wireVisitFilters({onChange(){
  filters.save(new URLSearchParams());
  window.scrollTo(0,0);
  render();
}});
function motionState(){
  const button=$("#motion");
  const active=playing;
  $("#results").classList.toggle("is-playing",active);
  button.hidden=false;
  button.textContent=active?"流れを止める":"流れを再生";
  button.setAttribute("aria-pressed",String(active));
}
function rebuildGallery(extend=false){
  const result=$("#results"), width=Math.floor(result.clientWidth);
  if(!width||!loaded)return;
  const active=document.activeElement;
  // The last row can change shape when more works are available to fill it.
  const append=extend&&width===layoutWidth;
  const startRow=append?Math.max(0,result.childElementCount-1):0;
  layoutWidth=width;
  result.style.setProperty("--gap",settings.gap+"px");
  result.style.setProperty("--zoom",settings.zoom/100);
  result.classList.toggle("allow-zoom",settings.hover);
  const buffer=document.createDocumentFragment();
  const rows=galleryRows(filtered.slice(0,displayCount),width,settings);
  for(let i=startRow;i<rows.length;i++){
    const {row,height}=rows[i];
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
  if(append){
    result.lastElementChild?.remove();
    result.append(buffer);
  }else result.replaceChildren(buffer);
  if(active?.dataset.work&&!active.isConnected){
    result.querySelector(`.gallery-set:not(.gallery-copy) [data-work="${active.dataset.work}"]`)?.focus({preventScroll:true});
  }
}
function openGalleryWork(work,event){
  const params=new URLSearchParams({year:work.firstYear??"undated",work:work.id});
  const link=el("a","年表で見る","visit-detail-link");
  link.href="./visit-timeline.html#"+params;
  details(work,link,settings.trim,event);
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
function render(reset=true){
  if(!loaded)return;
  if(reset){
    filtered=filters.apply(works);
    displayCount=pageSize;
  }
  const count=Math.min(displayCount,filtered.length);
  rebuildGallery(!reset);
  $("#status").textContent=filtered.length?
    nf.format(filtered.length)+"件の収蔵品のうち "+nf.format(count)+"件を表示":
    "条件に合う資料がありません。検索条件を変えてみてください。";
  more.hidden=count>=filtered.length;
  moreObserver?.unobserve(more);
  moreObserver?.takeRecords();
  if(!more.hidden)moreObserver?.observe(more);
}

function loadMore(){
  if(more.hidden)return;
  const next=filtered[displayCount];
  if(!next)return;
  const wasFocused=document.activeElement===more;
  displayCount+=pageSize;
  render(false);
  if(wasFocused)$(`#results .gallery-set:not(.gallery-copy) [data-work="${next.id}"]`)?.focus({preventScroll:true});
}

async function initialize(){
  if(loadInFlight)return;
  loadInFlight=true;
  $("#retry").hidden=true;
  $("#status").textContent="資料を読み込んでいます…";
  try{
    works=(await loadVisitWorks())
      .sort((a,b)=>(featuredIds.get(a.id)??999)-(featuredIds.get(b.id)??999));
    filters.setTags(works);
    loaded=true;render();
    showExhibitCover();
    openLinkedWork();
  }catch{
    $("#status").textContent="目録を読み込めませんでした。接続を確認してから、もう一度お試しください。";
    $("#retry").hidden=false;
  }finally{loadInFlight=false;}
}
more.addEventListener("click",loadMore);
$("#retry").addEventListener("click",initialize);
wireVisitDialog();
$("#detail").addEventListener("close",()=>{
  if(new URLSearchParams(location.hash.slice(1)).has("work"))filters.save(new URLSearchParams());
});
window.addEventListener("hashchange",()=>{filters.restore();render();openLinkedWork();});
const full=$("#full-screen");
if(document.fullscreenEnabled&&document.documentElement.requestFullscreen){
  full.hidden=false;
  full.addEventListener("click",async()=>{
    try { if(document.fullscreenElement)await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { /* On unsupported kiosk browsers the current view remains usable. */ }
  });
  document.addEventListener("fullscreenchange",()=>{full.textContent=document.fullscreenElement?"全画面を閉じる":"全画面";});
}
$("#motion").addEventListener("click",()=>{userMotion=true;playing=!playing;motionState();});
reducedMotion.addEventListener?.("change",()=>{if(!userMotion){playing=settings.motion&&!reducedMotion.matches;motionState();}});
new ResizeObserver(()=>{
  if(!loaded||Math.floor($("#results").clientWidth)===layoutWidth)return;
  cancelAnimationFrame(layoutFrame);layoutFrame=requestAnimationFrame(()=>rebuildGallery());
}).observe($("#results"));
loadVisitSettings({preview:new URLSearchParams(location.search).get("preview")==="1"}).then(value=>{
  applyVisitTypography(value);
  settings=value;if(!userMotion)playing=settings.motion&&!reducedMotion.matches;motionState();
  initialize();
});
