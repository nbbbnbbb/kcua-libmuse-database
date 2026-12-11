import {createHash} from "node:crypto";
import {neon} from "@neondatabase/serverless";
const idRe=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const mm=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const wallLayoutLimit = 1000000;
const measurementLimit = 120;
const named=(v,max)=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=max&&!v.includes("\0");
function cleanMaterial(item) {
  if (item.manual === undefined) {
    if (typeof item.work !== "string" || !/^\d{1,20}$/.test(item.work)) throw Error();
    return {work:item.work};
  }
  const material = item.manual;
  if (!material || item.work !== undefined || !named(material.title,120)) throw Error();
  const manual = {title:material.title.trim()};
  for (const [field, max] of [["artist",100],["reference",80]]) {
    if (material[field] === undefined) continue;
    if (!named(material[field],max)) throw Error();
    manual[field] = material[field].trim();
  }
  return {manual};
}
function clean(p,id){
  if(!p||p.id!==id||!named(p.name,100)||!Array.isArray(p.walls)||!mm(p.walls.length,1,24))throw Error();
  const seen=new Set();let count=0,measurementCount=0;
  function safeId(v){if(typeof v!=="string"||!idRe.test(v)||seen.has(v))throw Error();seen.add(v);return v;}
  return {id,name:p.name.trim(),walls:p.walls.map((w)=>{
   if(!w||!named(w.name,60)||!mm(w.width,100,30000)||!mm(w.height,100,15000)||!Array.isArray(w.items))throw Error();
   const wid=safeId(w.id);count+=w.items.length;if(count>250)throw Error();
   const hasPosition = w.x !== undefined || w.y !== undefined;
   if (hasPosition && (!mm(w.x, 0, wallLayoutLimit) || !mm(w.y, 0, wallLayoutLimit))) throw Error();
   const position = hasPosition ? {x: w.x, y: w.y} : {};
   const items=w.items.map((i)=>{
     if(!i||!mm(i.w,1,w.width)||!mm(i.h,1,w.height))throw Error();
     let mount;
     if (i.mount !== undefined) {
       const m = i.mount;
       if (!m || !mm(m.side, 0, w.width) || !mm(m.top, 0, w.height) || !mm(m.bottom, 0, w.height) ||
           typeof m.color !== "string" || !/^#[0-9a-f]{6}$/i.test(m.color)) throw Error();
       mount = {top: m.top, bottom: m.bottom, side: m.side, color: m.color};
     }
     const width = i.w + 2 * (mount?.side ?? 0);
     const height = i.h + (mount ? mount.top + mount.bottom : 0);
     if (!mm(i.x, 0, w.width - width) || !mm(i.y, 0, w.height - height)) throw Error();
     return {id:safeId(i.id),...cleanMaterial(i),w:i.w,h:i.h,x:i.x,y:i.y,...(mount ? {mount} : {})};
   });
   let measurements;
   if (w.measurements !== undefined) {
     if (!Array.isArray(w.measurements) || (measurementCount+=w.measurements.length)>measurementLimit) throw Error();
     const allowed = new Set(items.map((i)=>i.id));
     function point(p) {
       if (!p) throw Error();
       return Object.fromEntries(["x","y"].map((axis)=>{
         const a=p[axis],max=axis==="x"?30000:15000;
         if (!a || !mm(a.mm,0,max)) throw Error();
         if (a.anchor===undefined) {
           if (a.item!==undefined) throw Error();
           return [axis,{mm:a.mm}];
         }
         if (!mm(a.anchor,0,2) || (a.item!==undefined && !allowed.has(a.item))) throw Error();
         return [axis,{mm:a.mm,anchor:a.anchor,...(a.item===undefined?{}:{item:a.item})}];
       }));
     }
     measurements=w.measurements.map((d)=>{
       if (!d || !["x","y","line"].includes(d.kind)) throw Error();
       return {id:safeId(d.id),kind:d.kind,a:point(d.a),b:point(d.b)};
     });
   }
   return {id:wid,name:w.name.trim(),width:w.width,height:w.height,...position,items,...(measurements===undefined?{}:{measurements})};
  })};
}
export default {async fetch(request){
  const m=request.method,allowed=process.env.SHARED_LIST_ORIGIN||"https://nbbbnbbb.github.io";
  const headers={"Access-Control-Allow-Origin":m==="GET"?"*":allowed,"Cache-Control":"no-store",
   "X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff"};
  const reply=(data,status=200)=>Response.json(data,{status,headers});
  if(!["GET","PUT","DELETE","OPTIONS"].includes(m))return reply({error:"操作方法を確認してください。"},405);
  if(m!=="GET"&&request.headers.get("Origin")!==allowed)return reply({error:"公開版から操作してください。"},403);
  if(m==="OPTIONS")return new Response(null,{status:204,headers:{...headers,
   "Access-Control-Allow-Methods":"GET, PUT, DELETE, OPTIONS","Access-Control-Allow-Headers":"Authorization, Content-Type","Access-Control-Max-Age":"600"}});
  const q=new URL(request.url).searchParams,id=q.get("id");let hash,plan;
  if(m==="GET"&&q.size&&(q.size!==1||!idRe.test(id??"")))return reply({error:"展示案IDを確認してください。"},400);
  if(m!=="GET"){
    if(q.size!==1||!idRe.test(id??""))return reply({error:"展示案IDを確認してください。"},400);
    const key=request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!key)return reply({error:"編集キーが必要です。"},403);
    hash=createHash("sha256").update(key).digest("hex");
    if(m==="PUT"){
      if(request.headers.get("Content-Type")?.split(";",1)[0]?.trim().toLowerCase()!=="application/json")return reply({error:"JSONを送信してください。"},415);
      try{const raw=await request.text();if(new TextEncoder().encode(raw).length>400000)return reply({error:"展示案が大きすぎます。"},413);plan=clean(JSON.parse(raw),id);}
      catch{return reply({error:"展示案の寸法・位置・形式を確認してください。"},400);}
    }
  }
  try {
    const sql=neon(process.env.DATABASE_URL);
    if(m==="GET"){
     if(id){
      const rows=await sql`SELECT document FROM public_exhibition_designs WHERE id=${id}`;
      return rows.length?reply({design:rows[0].document}):reply({error:"この展示案は公開されていません。"},404);
     }
     const rows=await sql`SELECT document FROM public_exhibition_designs ORDER BY updated_at DESC LIMIT 50`;
     return reply({designs:rows.map((r)=>r.document), wallCoordinates:true, mountDimensions:true, measurementAnnotations:true, manualMaterials:true});
    }
    const rows=m==="DELETE"?await sql`DELETE FROM public_exhibition_designs WHERE id=${id} AND edit_key_hash=${hash} RETURNING id`:
     await sql`INSERT INTO public_exhibition_designs (id,document,edit_key_hash) VALUES (${id},${JSON.stringify(plan)}::jsonb,${hash})
     ON CONFLICT (id) DO UPDATE SET document=EXCLUDED.document,updated_at=now()
     WHERE public_exhibition_designs.edit_key_hash=EXCLUDED.edit_key_hash RETURNING id`;
    return rows.length?reply({id}):reply({error:"この公開案を編集できません。"},403);
  }catch(e){console.error("Exhibition plans unavailable",e.code??e.name);return reply({error:"展示案の共有DBを利用できません。"},503);}
}};

