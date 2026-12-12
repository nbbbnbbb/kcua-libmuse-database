import {createHmac, randomBytes, timingSafeEqual} from "node:crypto";
import {neon} from "@neondatabase/serverless";
import {authorizeGalleryAdmin} from "./gallery-defaults.js";

const publicOrigin = "https://nbbbnbbb.github.io";
const timelineEventCategories = ["university", "kyotoArt", "nihonga", "art", "society"];
const visitSession = {prefix:"visit-v1", purpose:"visit-settings/v1", seconds:30 * 24 * 60 * 60};
const visitLaunch = {prefix:"visit-launch-v1", purpose:"visit-settings/launch-v1", seconds:120};

function visitBrowserCredentialHash(signer, origin, token) {
  return createHmac("sha256", signer).update(`visit-settings/browser-v1\n${origin}\n${token}`).digest("hex");
}

function signVisitCredential(token, origin, type, expires) {
  return createHmac("sha256", token).update(`${type.purpose}\n${origin}\n${expires}`).digest("base64url");
}

function createVisitCredential(token, origin, type) {
  const expires = Math.floor(Date.now()/1000) + type.seconds;
  return {
    token: `${type.prefix}.${expires}.${signVisitCredential(token, origin, type, expires)}`,
    expiresAt: expires * 1000,
  };
}

function authorizeVisitCredential(request, token, origin, type) {
  const match = request.headers.get("authorization")?.match(/^Bearer ([a-z0-9-]+)\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/);
  if (match?.[1]!==type.prefix || Number(match[2])*1000 <= Date.now()) return false;
  const [, , expires, signature] = match;
  return timingSafeEqual(Buffer.from(signature), Buffer.from(signVisitCredential(token, origin, type, expires)));
}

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

export function visitSettingsAPI(connect=neon, env=process.env) {
  const allowedOrigin=env.VISIT_SETTINGS_ORIGIN||env.GALLERY_DEFAULTS_ORIGIN||env.SHARED_LIST_ORIGIN||publicOrigin;
  const adminTokens=[env.VISIT_SETTINGS_ADMIN_TOKEN,env.GALLERY_DEFAULTS_ADMIN_TOKEN]
    .filter(token=>typeof token==="string" && /^[\x21-\x7e]{32,256}$/.test(token));
  const adminAvailable=adminTokens.length>0;
  return {async fetch(request) {
    const method=request.method;
    const headers={
      "Access-Control-Allow-Origin":method==="GET"?"*":allowedOrigin,
      "Cache-Control":"no-store",
      "X-Content-Type-Options":"nosniff",
      "X-Robots-Tag":"noindex, nofollow",
    };
    const respond=(data,status=200)=>Response.json(data,{status,headers});
    const forbidden=()=>respond({error:"公開設定を変更する権限がありません。"},403);
    const writeOrigin=request.headers.get("origin")===allowedOrigin;
    if(method==="OPTIONS") {
      if(!writeOrigin)return respond({error:"公開版の管理画面から操作してください。"},403);
      return new Response(null,{status:204,headers:{...headers,
        "Access-Control-Allow-Methods":"GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":"Authorization, Content-Type",
        "Access-Control-Max-Age":"600"}});
    }
    if(!["GET","POST","PUT","DELETE"].includes(method))return respond({error:"未対応の操作です。"},405);
    if(new URL(request.url).search)return respond({error:"URLの形式を確認してください。"},400);
    let adminToken;
    let browserHash;
    let sessionAuthorized=false;
    if(method!=="GET"){
      if(!writeOrigin)return forbidden();
      adminToken=adminTokens.find(token=>authorizeGalleryAdmin(request,token));
      if(method==="POST"){
        if(adminToken)return respond({authorized:true,launchToken:createVisitCredential(adminToken,allowedOrigin,visitLaunch).token});
        const launchSigner=adminTokens.find(token=>authorizeVisitCredential(request,token,allowedOrigin,visitLaunch));
        if(launchSigner)return respond({authorized:true,session:createVisitCredential(launchSigner,allowedOrigin,visitSession)});
      }
      sessionAuthorized=adminTokens.some(token=>authorizeVisitCredential(request,token,allowedOrigin,visitSession));
      const browserToken=request.headers.get("authorization")?.match(/^Bearer (visit-browser-v1\.[A-Za-z0-9_-]{43})$/)?.[1];
      if(adminAvailable&&browserToken)browserHash=visitBrowserCredentialHash(adminTokens[0],allowedOrigin,browserToken);
      if(method==="POST"&&(!sessionAuthorized||!request.body))return forbidden();
      if(method==="PUT"&&!adminToken&&!sessionAuthorized&&!browserHash)return forbidden();
      if(method==="DELETE"&&!browserHash)return forbidden();
    }
    try {
      const sql=connect(env.DATABASE_URL);
      if(method==="GET"){
        const [row]=await sql`SELECT settings, revision FROM visit_public_settings WHERE id = 1`;
        const settings=normalizeVisitSettings(row?.settings);
        if(row&&!settings)return respond({error:"保存された設定の形式を確認できませんでした。"},503);
        return respond({version:1,settings,revision:row?.revision??0,adminAvailable,timelineEventsAvailable:true,
          timelineStepAvailable:true,typographyAvailable:true,browserSessionAvailable:true,browserRegistrationAvailable:true,
          timelineExhibitBorderAvailable:true});
      }
      if(method==="DELETE"){
        await sql`DELETE FROM visit_browser_credentials WHERE token_hash = ${browserHash}`;
        return respond({revoked:true});
      }
      if(method==="PUT"&&!adminToken&&!sessionAuthorized){
        const [browser]=await sql`SELECT 1 FROM visit_browser_credentials WHERE token_hash = ${browserHash}`;
        if(!browser)return forbidden();
      }
      if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
        return respond({error:"設定はJSONで送信してください。"},415);
      if(Number(request.headers.get("content-length"))>2048)return respond({error:"設定が大きすぎます。"},413);
      const raw=await request.text();
      if(raw.length>2048)return respond({error:"設定が大きすぎます。"},413);
      let data;
      try {data=JSON.parse(raw);} catch {return respond({error:"設定の形式を確認してください。"},400);}
      if(method==="POST"){
        if(data?.rememberBrowser!==true)return respond({error:"ブラウザーの登録内容を確認してください。"},400);
        const token=`visit-browser-v1.${randomBytes(32).toString("base64url")}`;
        const hash=visitBrowserCredentialHash(adminTokens[0],allowedOrigin,token);
        await sql`INSERT INTO visit_browser_credentials (token_hash) VALUES (${hash})`;
        return respond({session:{token}});
      }
      const settings=normalizeVisitSettings(data?.settings);
      const previous=data?.revision;
      if(data?.version!==1||!settings||!Number.isInteger(previous)||previous<0||previous>=2147483647)
        return respond({error:"設定内容か版番号を確認してください。"},400);
      const [row]=previous===0 ?
        await sql`INSERT INTO visit_public_settings (id, settings, revision)
          VALUES (1, ${JSON.stringify(settings)}::jsonb, 1)
          ON CONFLICT (id) DO NOTHING RETURNING revision` :
        await sql`UPDATE visit_public_settings SET settings = settings || ${JSON.stringify(settings)}::jsonb,
          revision = revision + 1 WHERE id = 1 AND revision = ${previous} RETURNING settings, revision`;
      if(!row)return respond({error:"別の設定が先に保存されました。再読み込みして内容をご確認ください。"},409);
      const result={version:1,settings:normalizeVisitSettings(row.settings) ?? settings,revision:row.revision};
      if(adminToken && data.requestSession===true)result.session=createVisitCredential(adminToken,allowedOrigin,visitSession);
      return respond(result);
    } catch(error){
      console.error("Visit settings unavailable",error?.code??error?.name);
      return respond({error:"公開用の設定を利用できませんでした。"},503);
    }
  }};
}

export default {fetch(request){return visitSettingsAPI().fetch(request);}};
