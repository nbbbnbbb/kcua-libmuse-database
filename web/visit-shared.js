"use strict";

const $ = (selector) => document.querySelector(selector);
const scopeGroups={A:"卒業制作",B:"卒業制作",C:"卒業制作",D:"卒業制作",E:"絵手本",F:"絵手本",H:"模本",copy:"模本",G:"参考資料",I:"参考資料",J:"参考資料",K:"参考資料",N:"参考資料",east:"日本・東洋画",recovered:"日本・東洋画"};
const nf=new Intl.NumberFormat("ja-JP");
const canon=(value)=>String(value??"").normalize("NFKC").trim().toLowerCase();
const label=(v, fallback)=>String(v??"").trim() || fallback;
let catalogOrigin=location.origin;
const canCropImages=CSS.supports("width","1cqw");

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
  const tags=new Map((Array.isArray(row.catalog_tags)?row.catalog_tags:[]).filter(canon).map((tag)=>[canon(tag),tag]));
  const title=label(row.title,"名称の記載なし"), artist=label(row.artist,"作者の記載なし");
  const date=label(row.date_label,"制作年不詳");
  const ratio=Number(row.width)/Number(row.height);
  const dated=Number.isInteger(row.first_year)&&Number.isInteger(row.last_year)&&
    row.first_year>0&&row.last_year>=row.first_year&&row.last_year<=9999;
  return {id:String(row.id??""),title,artist,date,kinds,tags,image:imageURL(row.image),credit:label(row.image_credit,""),
    ratio:Number.isFinite(ratio)&&ratio>0 ? ratio : null,size:label(row.size_label,""),
    image_bounds:row.image_bounds,pixels:row.pixels,
    firstYear:dated?row.first_year:null,lastYear:dated?row.last_year:null,
    search:canon([title,artist,row.id,date,...kinds,...tags.values()].join(" "))};
}
function artworkRatio(work){
  return Math.max(.05,Math.min(50,work.ratio??1.25));
}

function galleryRows(items,width,{gap,density}){
  const target=Math.min(242,Math.max(105,width*.185))*100/density;
  const out=[];
  let row=[], total=0;
  const fitted=(sum,count)=>(width-gap*(count-1))/sum;
  for(const work of items){
    const ratio=artworkRatio(work);
    if(row.length){
      const current=fitted(total,row.length), next=fitted(total+ratio,row.length+1);
      if(next<target&&current<=target*1.42&&current-target<target-next){
        out.push({row,height:Math.max(18,current)});row=[];total=0;
      }
    }
    row.push(work);total+=ratio;
    const height=fitted(total,row.length);
    if(height<=target){
      out.push({row,height:Math.max(18,height)});row=[];total=0;
    }
  }
  if(row.length)out.push({row,height:target});
  return out;
}

async function loadVisitChecklist(){
  const checklist=await json(new URL("./exhibition-2026-keichouen-phase-1.json",location.href));
  return checklist.works;
}

function indexVisitChecklist(entries){
  const result=new Map();
  for(const entry of entries){
    if(!result.has(entry.id))result.set(entry.id,[]);
    result.get(entry.id).push(entry);
  }
  return result;
}
function imageInto(node,work,eager,trim=true){
  if(!work.image){node.append(el("span","画像はありません"));return;}
  const img=el("img");
  img.alt=eager?work.title:"";
  img.loading=eager?"eager":"lazy";
  img.decoding="async";
  let frame;
  if(trim&&canCropImages){
    frame=el("span","","artwork-window");
    const crop=el("span","","artwork-crop");
    frame.append(crop);
    crop.append(img);
    const [width,height]=work.pixels||[];
    if(width>0&&height>0){
      const initial=ArtworkCrop.recorded(work)||[0,0,width,height];
      for(const [name,value] of Object.entries(ArtworkCrop.properties(width,height,initial))) frame.style.setProperty(name,value);
    }
    img.crossOrigin="anonymous";
    img.addEventListener("load",()=>ArtworkCrop.updateFrame(img,work));
  }
  img.addEventListener("error",()=>{
    if(!ArtworkCrop.retryWithoutCors(img)) (frame||img).replaceWith(el("span","画像を表示できませんでした。"));
  });
  img.src=work.image;
  node.append(frame||img);
  return img;
}
function tile(work,{clone=false,trim=true,showDate=false,showArtist=false,markExhibit=true,
  onOpen=(item,event)=>details(item,null,trim,event)}={}){
  const button=el("button","","tile"+(work.image?"":" no-image")), media=el("span","","media");
  button.type="button";
  const featured=markExhibit&&work.phaseOne?.length>0;
  button.classList.toggle("phase-one-tile",featured);
  button.setAttribute("aria-label",[work.title,work.artist,showDate&&work.date,featured&&"第1期出品"].filter(Boolean).join("｜"));
  button.dataset.work=work.id;
  button.style.setProperty("--aspect",artworkRatio(work));
  if(clone){button.tabIndex=-1;button.setAttribute("aria-hidden","true");}
  imageInto(media,work,false,trim);
  const info=el("span","","tile-caption");
  info.append(el("span",work.title,"tile-title"));
  if(showArtist||!work.image)info.append(el("span",work.artist,"tile-date"));
  if(showDate)info.append(el("span",work.date,"tile-date"));
  if(work.tags?.size){
    const tags=el("span",[...work.tags.values()].slice(0,2).join(" ・ "),"tile-tags");
    if(showDate)info.append(tags);
    else{
      button.classList.add("has-tags");
      button.append(tags);
    }
  }
  if(featured)button.append(el("span","第1期出品","phase-one-badge"));
  button.append(media,info);
  button.addEventListener("click",event=>onOpen(work,event));
  return button;
}
function details(work,relatedLink,trim=true,event){
  const dialog=$("#detail"), host=$("#detail-body"), title=el("h2",work.title), info=el("dl");
  const media=el(work.image?"button":"div","","detail-media");
  if(work.image){
    media.type="button";
    media.setAttribute("aria-label","画像を閉じる");
    media.addEventListener("click",()=>dialog.close());
  }
  title.id="work-title";imageInto(media,work,true,trim);
  const fields=[["作家",work.artist],["制作年",work.date],["寸法",work.size],["資料番号",work.id],["資料の種類",work.kinds.join("・")]];
  if(work.tags?.size)fields.push(["目録タグ",[...work.tags.values()].join("、")]);
  if(work.phaseOne?.length){
    const walls=new Set(work.phaseOne.map(({wall})=>wall));
    const forms=new Set(work.phaseOne.map(({form})=>form).filter(Boolean));
    fields.push(["第1期の展示場所",[...walls].join("、")],["展示形態",[...forms].join("、")]);
  }
  if(work.credit)fields.push(["画像クレジット",work.credit]);
  for(const [key,value] of fields)if(value)info.append(el("dt",key),el("dd",value));
  host.replaceChildren(title,media,info);
  if(relatedLink)host.append(relatedLink);
  dialog.setAttribute("data-analytics-work", work.id);
  dialog.showModal();
  const tracker=globalThis.VisitAnalytics;
  if(tracker)tracker.track("work", {work:work.id, title:work.title.replace(/\s+/g," ").slice(0,160), period:tracker.readPeriod(event?.currentTarget)}, event);
}

async function loadVisitWorks(checklist=loadVisitChecklist()) {
  const [rows,entries]=await Promise.all([catalog(),checklist]);
  const exhibit=indexVisitChecklist(entries);
  return rows.map(prepare).filter((work)=>/^\d{1,20}$/.test(work.id)).map((work)=>({
    ...work,phaseOne:exhibit.get(work.id),
  }));
}

function wireVisitDialog() {
  const dialog=$("#detail");
  $("#close").addEventListener("click",()=>dialog.close());
  dialog.addEventListener("close",()=>$("#detail-body").replaceChildren());
  function onBackdrop({target,clientX,clientY}){
    if(target!==dialog)return false;
    const {top,right,bottom,left}=dialog.getBoundingClientRect();
    return clientX<left||clientX>=right||clientY<top||clientY>=bottom;
  }
  let pressedBackdrop=false;
  dialog.addEventListener("pointerdown",event=>{pressedBackdrop=onBackdrop(event);});
  dialog.addEventListener("click",event=>{
    if(pressedBackdrop&&onBackdrop(event))dialog.close();
    pressedBackdrop=false;
  });
}
