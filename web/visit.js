"use strict";

const $ = (selector) => document.querySelector(selector);
const scopeGroups={A:"卒業制作",B:"卒業制作",C:"卒業制作",D:"卒業制作",E:"絵手本",F:"絵手本",H:"模本",copy:"模本",G:"参考資料",I:"参考資料",J:"参考資料",K:"参考資料",N:"参考資料",east:"日本・東洋画",recovered:"日本・東洋画"};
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
const trimCache=new Map();
let settings=defaultVisit, playing=false, userMotion=false, layoutWidth=0, layoutFrame=0;
const nf=new Intl.NumberFormat("ja-JP");
const canon=(value)=>String(value??"").normalize("NFKC").trim().toLowerCase();
const label=(v, fallback)=>String(v??"").trim() || fallback;
const selected=new Set();
let works=[], filtered=[], displayCount=pageSize, loaded=false, loadInFlight=false;
let catalogOrigin=location.origin;

function el(tag,text,className){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
}
async function json(url){
  const response=await fetch(url,{credentials:"same-origin",signal:typeof AbortSignal.timeout==="function"?AbortSignal.timeout(14000):undefined});
  if(!response.ok)throw Error("目録に接続できませんでした。");
  return response.json();
}
async function catalog(){
  const response=await fetch(new URL("./index.html",location.href),{credentials:"same-origin",signal:typeof AbortSignal.timeout==="function"?AbortSignal.timeout(6000):undefined});
  if(!response.ok)throw Error("資料室の接続先を確認できませんでした。");
  const doc=new DOMParser().parseFromString(await response.text(),"text/html");
  const api=doc.querySelector('meta[name="kcua-catalog-api"]')?.content.trim();
  if(!api){
    const local=await json(new URL("/api/catalog",location.href));
    if(!Array.isArray(local.works))throw Error("目録を読み込めませんでした。");
    return local.works;
  }
  const endpoint=new URL(api);
  if(endpoint.protocol!=="https:" || endpoint.username || endpoint.password || endpoint.pathname!=="/api/catalog")throw Error("資料室の接続先を確認できませんでした。");
  catalogOrigin=endpoint.origin;
  const data=await json(endpoint);
  const {revision,catalog:info}=data;
  if(!revision||!Number.isInteger(info?.parts)||info.parts<0||info.parts>2000||!Number.isInteger(info.count))throw Error("公開目録の形式を確認できませんでした。");
  const partitions=new Array(info.parts);
  let next=0;
  await Promise.all(Array.from({length:Math.min(6,info.parts)},async()=>{
    while(next<info.parts){
      const part=next++;
      const url=new URL(endpoint);
      url.search=new URLSearchParams({revision,section:"catalog",part});
      partitions[part]=await json(url);
      if(!Array.isArray(partitions[part]))throw Error("公開目録の一部を読み込めませんでした。");
    }
  }));
  const merged=partitions.flat();
  if(merged.length!==info.count)throw Error("公開目録の一部を読み込めませんでした。");
  return merged;
}
function imageURL(raw){
  if(typeof raw!=="string"||!raw)return "";
  try{
    const url=new URL(raw,location.href);
    return (url.origin===catalogOrigin||url.origin===location.origin)&&!url.username&&!url.password&&
      (url.protocol==="https:"||url.origin===location.origin)?url.href:"";
  }catch{return "";}
}
function prepare(row){
  const kinds=[...new Set((Array.isArray(row.scopes)?row.scopes:[]).map((k)=>scopeGroups[k]).filter(Boolean))];
  const tags=new Set((Array.isArray(row.catalog_tags)?row.catalog_tags:[]).map(canon));
  const title=label(row.title,"名称の記載なし"), artist=label(row.artist,"作者の記載なし");
  const date=label(row.date_label,"制作年不詳");
  const ratio=Number(row.width)/Number(row.height);
  return {id:String(row.id??""),title,artist,date,kinds,tags,image:imageURL(row.image),credit:label(row.image_credit,""),
    ratio:Number.isFinite(ratio)&&ratio>0 ? ratio : null,size:label(row.size_label,""),
    bounds:row.image_bounds,pixels:row.pixels,
    search:canon([title,artist,row.id,date,...kinds,...tags].join(" "))};
}
function galleryFilter(items, query, kind, imagesOnly, tags){
  const terms=canon(query).split(/\s+/).filter(Boolean);
  return items.filter((work)=>(!kind||work.kinds.includes(kind))&&(!imagesOnly||work.image)&&
    terms.every((term)=>work.search.includes(term))&&Array.from(tags).every((tag)=>work.tags.has(tag)));
}
function artworkRatio(work){
  return Math.max(.05,Math.min(50,work.ratio??1.25));
}
function catalogWhiteBorder(work,img){
  if(!Array.isArray(work.bounds)||work.bounds.length!==4||
     !Array.isArray(work.pixels)||work.pixels.length!==2)return null;
  const [w,h]=work.pixels, [l,t,r,b]=work.bounds;
  if(w!==img.naturalWidth||h!==img.naturalHeight||
     ![l,t,r,b].every(Number.isInteger)||l<0||t<0||r>w||b>h||r-l<4||b-t<4)return null;
  return l||t||r<w||b<h?[100*t/h,100*(w-r)/w,100*(h-b)/h,100*l/w]:null;
}
function detectWhiteBorder(img, physicalRatio) {
  const scale=Math.min(1,420/Math.max(img.naturalWidth,img.naturalHeight));
  const w=Math.round(img.naturalWidth*scale), h=Math.round(img.naturalHeight*scale);
  if(Math.min(w,h)<24)return null;
  const canvas=document.createElement("canvas"); canvas.width=w; canvas.height=h;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(img,0,0,w,h); const {data}=ctx.getImageData(0,0,w,h);
  const border=(vertical,reverse)=>{
    const length=vertical?w:h, span=vertical?h:w;
    // Catalog thumbnails are square with added white bars even for long scrolls.
    const max=Math.floor(length*(Math.abs(w/h-1)<.02?.48:.16));
    let k=0;
    for(;k<max;k++){
      let bad=0;
      for(let j=Math.floor(span*.03);j<Math.ceil(span*.97);j++){
        const axis=reverse?length-k-1:k;
        const i=4*(vertical?j*w+axis:axis*w+j);
        const a=data[i], b=data[i+1], c=data[i+2];
        if(data[i+3]<253 || Math.min(a,b,c)<247 || Math.max(a,b,c)-Math.min(a,b,c)>5)bad++;
        if(bad>span*.006)break;
      }
      if(bad>span*.006)break;
    }
    return k>=4&&k<max ? Math.max(0,k-2) : 0;
  };
  let left=border(true,false), right=border(true,true), top=border(false,false), bottom=border(false,true);
  const balanced=(a,b)=>a>0&&b>0&&Math.min(a,b)>=.45*Math.max(a,b);
  if(!balanced(left,right))left=right=0;
  if(!balanced(top,bottom))top=bottom=0;
  if(![left,right,top,bottom].some(Boolean))return null;
  // If catalog proportions are close to the frame already, don't trade them for a crop.
  if(physicalRatio) {
    const delta=(actual)=>Math.abs(Math.log(actual/physicalRatio));
    if(delta((w-left-right)/(h-top-bottom))>delta(w/h)+.12)return null;
  }
  return [100*top/h,100*right/w,100*bottom/h,100*left/w];
}
function imageInto(node,work,eager){
  if(!work.image){node.append(el("span","画像はありません"));return;}
  const img=el("img");
  img.alt=eager?work.title:"";
  img.loading=eager?"eager":"lazy";
  img.decoding="async";
  const trim=!eager&&settings.trim&&CSS.supports("object-view-box","inset(1%)");
  if(trim){
    img.crossOrigin="anonymous";
    img.addEventListener("load",()=>{
      try{
        if(!trimCache.has(work.id))trimCache.set(work.id,catalogWhiteBorder(work,img)??detectWhiteBorder(img,work.ratio));
        const margins=trimCache.get(work.id);
        if(margins){img.style.objectViewBox="inset("+margins.map(n=>n.toFixed(3)+"%").join(" ")+")";img.dataset.trimmed="true";}
      }catch{/* An unreadable source stays uncropped. */}
    });
  }
  img.addEventListener("error",()=>{
    if(img.hasAttribute("crossorigin")){img.removeAttribute("crossorigin");img.src=work.image;return;}
    img.replaceWith(el("span","画像を表示できませんでした。"));
  });
  img.src=work.image;
  node.append(img);
}
function tile(work,clone=false){
  const button=el("button","","tile"+(work.image?"":" no-image")), media=el("span","","media");
  button.type="button"; button.setAttribute("aria-label",work.title+"｜"+work.artist);
  button.dataset.work=work.id;
  button.style.setProperty("--aspect",artworkRatio(work));
  if(clone){button.tabIndex=-1;button.setAttribute("aria-hidden","true");}
  imageInto(media,work,false);
  const info=el("span","","tile-caption");
  info.append(el("span",work.title,"tile-title"));
  button.append(media,info);
  button.addEventListener("click",()=>details(work));
  return button;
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
        const node=tile(work,copy);node.style.width=tileSizes[j]+"px";set.append(node);
      });
      track.append(set);
    }
    lane.append(track);buffer.append(lane);
  }
  result.replaceChildren(buffer);
  if(active)Array.from(result.querySelectorAll(".gallery-set:not(.gallery-copy) button")).find(b=>b.dataset.work===active)?.focus({preventScroll:true});
}
function details(work){
  const host=$("#detail-body"), title=el("h2",work.title), media=el("div","","detail-media"), info=el("dl");
  title.id="work-title";imageInto(media,work,true);
  const fields=[["作家",work.artist],["制作年",work.date],["寸法",work.size],["資料番号",work.id],["資料の種類",work.kinds.join("・")]];
  if(work.credit)fields.push(["画像クレジット",work.credit]);
  for(const [key,value] of fields)if(value)info.append(el("dt",key),el("dd",value));
  host.replaceChildren(title,media,info);
  $("#detail").showModal();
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
    const raw=await catalog();
    works=raw.map(prepare).filter((work)=>/^\d{1,20}$/.test(work.id))
      .sort((a,b)=>(featuredIds.get(a.id)??999)-(featuredIds.get(b.id)??999));
    loaded=true;render(true,false);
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
$("#close").addEventListener("click",()=>$("#detail").close());
$("#detail").addEventListener("close",()=>$("#detail-body").replaceChildren());
window.addEventListener("hashchange",()=>{restore();render(true,false);});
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
