import {neon} from "@neondatabase/serverless";

const timelineEventCategories = ["university", "kyotoArt", "nihonga", "art", "society"];

function normalizeTimelineEvents(value) {
  if (!value || typeof value.enabled !== "boolean" ||
      !Array.isArray(value.categories) || value.categories.length > timelineEventCategories.length ||
      !value.categories.every((category) => timelineEventCategories.includes(category)) ||
      ![1, 2, 3].includes(value.minimumImportance) || ![1, 2, 3, 4].includes(value.previewCount)) return null;
  return {
    enabled: value.enabled,
    categories: timelineEventCategories.filter((category) => value.categories.includes(category)),
    minimumImportance: value.minimumImportance,
    previewCount: value.previewCount,
  };
}
export function normalizeVisitSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {motion,speed,variation,direction="mixed",hover,zoom,gap,density,trim}=value;
  const ints=[[speed,4,36],[variation,0,70],[zoom,100,135],[gap,2,16],[density,60,150]];
  if ([motion,hover,trim].some(x=>typeof x!=="boolean") ||
      !ints.every(([x,min,max])=>Number.isInteger(x)&&x>=min&&x<=max) ||
      !["mixed","alternating","left","right"].includes(direction)) return null;
  const settings = {motion,speed,variation,direction,hover,zoom,gap,density,trim};
  if (value.timelineStep !== undefined) {
    if (![1, 5, 10, 50].includes(value.timelineStep)) return null;
    settings.timelineStep = value.timelineStep;
  }
  const {timelineExhibitBorderColor, timelineExhibitBorderWidth} = value;
  if (timelineExhibitBorderColor !== undefined) {
    if (typeof timelineExhibitBorderColor !== "string" || !/^#[0-9a-f]{6}$/i.test(timelineExhibitBorderColor)) return null;
    settings.timelineExhibitBorderColor = timelineExhibitBorderColor.toLowerCase();
  }
  if (timelineExhibitBorderWidth !== undefined) {
    if (!Number.isInteger(timelineExhibitBorderWidth) || timelineExhibitBorderWidth < 1 || timelineExhibitBorderWidth > 10) return null;
    settings.timelineExhibitBorderWidth = timelineExhibitBorderWidth;
  }
  for (const key of ["headerTextScale", "timelineTitleScale", "timelineInfoScale", "timelineYearScale"]) {
    const scale = value[key];
    if (scale === undefined) continue;
    if (!Number.isInteger(scale) || scale < 75 || scale > 150) return null;
    settings[key] = scale;
  }
  if (value.timelineEvents === undefined) return settings;
  const timelineEvents = normalizeTimelineEvents(value.timelineEvents);
  return timelineEvents ? {...settings, timelineEvents} : null;
}

const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"};

export function visitSettingsAPI(connect=neon, env=process.env) {
  return {async fetch(request) {
    const readHeaders={...headers,"Access-Control-Allow-Origin":"*"};
    if(request.method!=="GET")return Response.json({error:"公開設定の編集には管理画面へのログインが必要です。"},{status:405,headers:{...readHeaders,Allow:"GET"}});
    if(new URL(request.url).search)return Response.json({error:"URLの形式を確認してください。"},{status:400,headers:readHeaders});
    try {
      const sql=connect(env.DATABASE_URL);
      const [row]=await sql`SELECT settings, revision FROM visit_public_settings WHERE id = 1`;
      const settings=normalizeVisitSettings(row?.settings);
      if(row&&!settings)return Response.json({error:"保存された設定の形式を確認できませんでした。"},{status:503,headers:readHeaders});
      return Response.json({version:1,settings,revision:row?.revision??0,adminAvailable:Boolean(env.VISIT_ADMIN_PASSWORD),
        timelineEventsAvailable:true,timelineStepAvailable:true,typographyAvailable:true,timelineExhibitBorderAvailable:true},{headers:readHeaders});
    } catch(error){
      console.error("Visit settings unavailable",error?.code??error?.name);
      return Response.json({error:"公開用の設定を利用できませんでした。"},{status:503,headers:readHeaders});
    }
  }};
}

export async function saveVisitSettings(request, connect=neon, env=process.env) {
  const respond=(data,status=200)=>Response.json(data,{status,headers});
  try {
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
      return respond({error:"設定はJSONで送信してください。"},415);
    if(Number(request.headers.get("content-length"))>2048)return respond({error:"設定が大きすぎます。"},413);
    const raw=await request.text();
    if(raw.length>2048)return respond({error:"設定が大きすぎます。"},413);
    let data;
    try {data=JSON.parse(raw);} catch {return respond({error:"設定の形式を確認してください。"},400);}
    const settings=normalizeVisitSettings(data?.settings);
    const previous=data?.revision;
    if(data?.version!==1||!settings||!Number.isInteger(previous)||previous<0||previous>=2147483647)
      return respond({error:"設定内容か版番号を確認してください。"},400);
    const sql=connect(env.DATABASE_URL);
    const [row]=previous===0 ?
      await sql`INSERT INTO visit_public_settings (id, settings, revision)
        VALUES (1, ${JSON.stringify(settings)}::jsonb, 1)
        ON CONFLICT (id) DO NOTHING RETURNING revision` :
      await sql`UPDATE visit_public_settings SET settings = settings || ${JSON.stringify(settings)}::jsonb,
        revision = revision + 1 WHERE id = 1 AND revision = ${previous} RETURNING settings, revision`;
    if(!row)return respond({error:"別の設定が先に保存されました。再読み込みして内容をご確認ください。"},409);
    return respond({version:1,settings:normalizeVisitSettings(row.settings) ?? settings,revision:row.revision});
  } catch(error){
    console.error("Visit settings unavailable",error?.code??error?.name);
    return respond({error:"公開用の設定を利用できませんでした。"},503);
  }
}

export default {fetch(request){return visitSettingsAPI().fetch(request);}};
