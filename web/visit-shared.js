"use strict";

const $ = (selector) => document.querySelector(selector);
const scopeGroups={A:"卒業制作",B:"卒業制作",C:"卒業制作",D:"卒業制作",E:"絵手本",F:"絵手本",H:"模本",copy:"模本",G:"参考資料",I:"参考資料",J:"参考資料",K:"参考資料",N:"参考資料",east:"日本・東洋画",recovered:"日本・東洋画"};
const trimCache=new Map();
const nf=new Intl.NumberFormat("ja-JP");
const canon=(value)=>String(value??"").normalize("NFKC").trim().toLowerCase();
const label=(v, fallback)=>String(v??"").trim() || fallback;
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
  const dated=Number.isInteger(row.first_year)&&Number.isInteger(row.last_year)&&
    row.first_year>0&&row.last_year>=row.first_year&&row.last_year<=9999;
  return {id:String(row.id??""),title,artist,date,kinds,tags,image:imageURL(row.image),credit:label(row.image_credit,""),
    ratio:Number.isFinite(ratio)&&ratio>0 ? ratio : null,size:label(row.size_label,""),
    bounds:row.image_bounds,pixels:row.pixels,
    firstYear:dated?row.first_year:null,lastYear:dated?row.last_year:null,
    search:canon([title,artist,row.id,date,...kinds,...tags].join(" "))};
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
function imageInto(node,work,eager,trim=false){
  if(!work.image){node.append(el("span","画像はありません"));return;}
  const img=el("img");
  img.alt=eager?work.title:"";
  img.loading=eager?"eager":"lazy";
  img.decoding="async";
  if(trim&&CSS.supports("object-view-box","inset(1%)")){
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
function tile(work,{clone=false,trim=false,showDate=false,onOpen=details}={}){
  const button=el("button","","tile"+(work.image?"":" no-image")), media=el("span","","media");
  button.type="button";
  button.setAttribute("aria-label",[work.title,work.artist,...(showDate?[work.date]:[])].join("｜"));
  button.dataset.work=work.id;
  button.style.setProperty("--aspect",artworkRatio(work));
  if(clone){button.tabIndex=-1;button.setAttribute("aria-hidden","true");}
  imageInto(media,work,false,trim);
  const info=el("span","","tile-caption");
  info.append(el("span",work.title,"tile-title"));
  if(showDate)info.append(el("span",work.date,"tile-date"));
  button.append(media,info);
  button.addEventListener("click",()=>onOpen(work));
  return button;
}
function details(work,relatedLink){
  const host=$("#detail-body"), title=el("h2",work.title), media=el("div","","detail-media"), info=el("dl");
  title.id="work-title";imageInto(media,work,true);
  const fields=[["作家",work.artist],["制作年",work.date],["寸法",work.size],["資料番号",work.id],["資料の種類",work.kinds.join("・")]];
  if(work.credit)fields.push(["画像クレジット",work.credit]);
  for(const [key,value] of fields)if(value)info.append(el("dt",key),el("dd",value));
  host.replaceChildren(title,media,info);
  if(relatedLink)host.append(relatedLink);
  $("#detail").showModal();
}

function loadVisitWorks() {
  return catalog().then((rows)=>rows.map(prepare).filter((work)=>/^\d{1,20}$/.test(work.id)));
}

function wireVisitDialog() {
  $("#close").addEventListener("click",()=>$("#detail").close());
  $("#detail").addEventListener("close",()=>$("#detail-body").replaceChildren());
}
