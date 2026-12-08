"use strict";

const $ = (selector) => document.querySelector(selector);
const scopeGroups={A:"卒業制作",B:"卒業制作",C:"卒業制作",D:"卒業制作",E:"絵手本",F:"絵手本",H:"模本",copy:"模本",G:"参考資料",I:"参考資料",J:"参考資料",K:"参考資料",N:"参考資料",east:"日本・東洋画",recovered:"日本・東洋画"};
const motifs=["動物","人物","風景","植物"];
const groups=["絵手本","模本","卒業制作"];
const pageSize=24;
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
  return {id:String(row.id??""),title,artist,date,kinds,tags,image:imageURL(row.image),credit:label(row.image_credit,""),
    search:canon([title,artist,row.id,date,...kinds,...tags].join(" "))};
}
function galleryFilter(items, query, kind, imagesOnly, tags){
  const terms=canon(query).split(/\s+/).filter(Boolean);
  return items.filter((work)=>(!kind||work.kinds.includes(kind))&&(!imagesOnly||work.image)&&
    terms.every((term)=>work.search.includes(term))&&Array.from(tags).every((tag)=>work.tags.has(tag)));
}
function imageInto(node,work,eager){
  if(!work.image){node.append(el("span","画像はありません"));return;}
  const img=el("img");
  img.alt=eager?work.title:"";
  img.loading=eager?"eager":"lazy";
  img.decoding="async";
  img.addEventListener("error",()=>img.replaceWith(el("span","画像を表示できませんでした。")),{once:true});
  img.src=work.image;
  node.append(img);
}
function tile(work){
  const button=el("button","","tile"), media=el("span","","media"), info=el("span","","tile-text");
  button.type="button";
  imageInto(media,work,false);
  info.append(el("span",work.title,"tile-title"),el("span",work.artist+" · "+work.date,"tile-meta"));
  button.append(media,info);
  button.addEventListener("click",()=>details(work));
  return button;
}
function details(work){
  const host=$("#detail-body"), title=el("h2",work.title), media=el("div","","detail-media"), info=el("dl");
  title.id="work-title";imageInto(media,work,true);
  const fields=[["作家",work.artist],["制作年",work.date],["資料番号",work.id],["資料の種類",work.kinds.join("・")]];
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
  for(const b of document.querySelectorAll("[data-tag]"))b.setAttribute("aria-pressed",selected.has(b.dataset.tag));
  if(!loaded)return;
  if(reset){
    filtered=galleryFilter(works,$("#q").value,$("#group").value,$("#images").checked,selected);
    displayCount=pageSize;
  }
  const shown=filtered.slice(0,displayCount);
  const result=$("#results");
  if(reset)result.replaceChildren();
  const firstNew=result.childElementCount;
  const buffer=document.createDocumentFragment();
  for(const work of shown.slice(firstNew))buffer.append(tile(work));
  result.append(buffer);
  $("#status").textContent=filtered.length?
    nf.format(filtered.length)+"件（"+nf.format(shown.length)+"件表示）":
    "条件に合う資料がありません。モチーフや検索語を減らすと探しやすくなります。";
  $("#more").hidden=shown.length>=filtered.length;
  if(!reset&&$("#more").hidden&&result.children[firstNew])result.children[firstNew].focus({preventScroll:true});
}
async function initialize(){
  if(loadInFlight)return;
  loadInFlight=true;
  $("#retry").hidden=true;
  $("#status").textContent="資料を読み込んでいます…";
  try{
    works=(await catalog()).map(prepare).filter((work)=>/^\d{1,20}$/.test(work.id));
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
  if(!selected.delete(tag))selected.add(tag);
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
restore();render(true,false);initialize();
