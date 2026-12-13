import {createHmac, timingSafeEqual} from "node:crypto";
import {readFileSync} from "node:fs";
import {neon} from "@neondatabase/serverless";
import {saveVisitSettings} from "./visit-settings.js";
import {normalizeVisitReport, readVisitReport, visitStationLinks} from "../visit-analytics.js";

const adminPath = "/visit-admin";
const analyticsPath = `${adminPath}?view=analytics`;
const cookieName = "__Host-kcua-visit-admin";
const sessionSeconds = 8 * 60 * 60;
const loginWindowSeconds = 15 * 60;
const loginAttempts = 8;

const securityHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self' https://nbbbnbbb.github.io; style-src 'unsafe-inline'; connect-src 'self' https://nbbbnbbb.github.io; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noimageindex",
};

function textResponse(text, contentType, status=200, extraHeaders={}) {
  return new Response(text,{status,headers:{...securityHeaders,"Content-Type":`${contentType}; charset=utf-8`,...extraHeaders}});
}

function loginPage(message="", status=401, headers={}, destination=adminPath) {
  return textResponse(`<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ビジター管理画面へのログイン</title>
<style>
  :root{color-scheme:dark;font-family:system-ui,sans-serif;background:#171714;color:#f2eee4}
  main{width:min(calc(100% - 3rem),24rem);margin:15vh auto 0}
  h1{font-size:1.45rem}form{display:grid;gap:.7rem}
  input,button{font:inherit;padding:.65rem;border:1px solid #645e54;border-radius:.2rem}
  input{background:#22221e;color:inherit}button{background:#e7bc84;color:#251d15;font-weight:650;cursor:pointer}
  [role=alert]{color:#e7bc84}
</style>
<main>
  <h1>ビジター管理画面</h1>
  ${message ? `<p role="alert">${message}</p>` : ""}
  <form method="post" action="${destination}">
    <label for="password">パスワード</label>
    <input id="password" name="password" type="password" inputmode="numeric" autocomplete="current-password" maxlength="128" required>
    <button type="submit">ログイン</button>
  </form>
</main>
</html>`,"text/html",status,headers);
}

function readDashboardFile(name) {
  return readFileSync(new URL(`../visit-admin/${name}`, import.meta.url),"utf8");
}

function redirectToAdmin(cookie, destination=adminPath) {
  return new Response(null,{status:303,headers:{...securityHeaders,Location:destination,
    "Set-Cookie":`${cookieName}=${cookie}; Path=/; Secure; HttpOnly; SameSite=Lax${cookie ? "" : "; Max-Age=0"}`}});
}

export function visitAdminAPI(connect=neon, env=process.env, readAsset=readDashboardFile) {
  const password = env.VISIT_ADMIN_PASSWORD;
  const secret = env.VISIT_SETTINGS_ADMIN_TOKEN;
  const configured = typeof password==="string" && password.length>0 && password.length<=128 &&
    typeof secret==="string" && /^[\x21-\x7e]{32,256}$/.test(secret);
  const sign = (scope, value) => createHmac("sha256",secret).update(JSON.stringify([scope,value])).digest();
  const signSession = expires => sign("visit-admin-session-v1",[password,expires]);
  const nowSeconds = () => Math.floor(Date.now()/1000);

  function validSession(request) {
    if(!configured)return false;
    const value=request.headers.get("cookie")?.split(";").map(item=>item.trim())
      .find(item=>item.startsWith(cookieName+"="))?.slice(cookieName.length+1);
    const match=value?.match(/^(\d{1,12})\.([A-Za-z0-9_-]{43})$/);
    if(!match||Number(match[1])<=nowSeconds())return false;
    return timingSafeEqual(Buffer.from(match[2]),Buffer.from(signSession(match[1]).toString("base64url")));
  }

  return {async fetch(request) {
    const url=new URL(request.url);
    const view=url.searchParams.get("view");
    const destination=view==="analytics" ? analyticsPath : adminPath;
    const login=(message, status, headers)=>loginPage(message, status, headers, destination);
    const fail=(status,error)=>Response.json({error},{status,headers:securityHeaders});
    const signedIn=validSession(request);
    if(request.method==="GET"){
      if(!view||view==="analytics"){
        if(!configured)return login("管理画面を利用できません。",503);
        return signedIn ? textResponse(readAsset(view==="analytics" ? "analytics.html" : "dashboard.html"),"text/html") : login();
      }
      if(view==="script"&&signedIn)return textResponse(readAsset("dashboard.js"),"text/javascript");
      if(signedIn&&view==="analytics-script")return textResponse(readAsset("analytics.js"),"text/javascript");
      if(signedIn&&view==="stations")return Response.json(visitStationLinks(secret),{headers:securityHeaders});
      if(signedIn&&view==="report"){
        const filter=normalizeVisitReport(url.searchParams);
        if(!filter)return fail(400,"日付や絞り込み条件を確認してください。");
        try {
          const result=await readVisitReport(connect(env.DATABASE_URL),filter);
          return Response.json(result,{headers:securityHeaders});
        } catch(error){
          console.error("Visit analytics unavailable",error?.code??error?.name);
          return fail(503,"アクセスログを読み込めませんでした。");
        }
      }
      return fail(signedIn ? 404 : 401,"管理画面へのログインが必要です。");
    }
    if(request.headers.get("origin")!==url.origin)return fail(403,"管理画面から操作してください。");
    if(request.method==="PUT"&&view==="settings"){
      return signedIn ? saveVisitSettings(request,connect,env) : fail(401,"管理画面へのログインが必要です。");
    }
    if(request.method!=="POST")return fail(405,"未対応の操作です。");
    if(view==="logout")return redirectToAdmin("");
    if(view&&view!=="analytics")return fail(404,"未対応の操作です。");
    if(!configured)return login("管理画面を利用できません。",503);
    if(request.headers.get("content-type")?.split(";")[0]!=="application/x-www-form-urlencoded")return login("入力形式を確認してください。",415);
    if(Number(request.headers.get("content-length"))>1024)return login("入力内容が長すぎます。",413);
    const body=await request.text();
    if(body.length>1024)return login("入力内容が長すぎます。",413);
    const supplied=new URLSearchParams(body).get("password")??"";
    const windowId=Math.floor(nowSeconds()/loginWindowSeconds);
    try {
      const sql=connect(env.DATABASE_URL);
      const [attempt]=await sql`INSERT INTO visit_admin_login_limit (id, window_id, attempts) VALUES (1, ${windowId}, 1)
        ON CONFLICT (id) DO UPDATE SET
          window_id = GREATEST(visit_admin_login_limit.window_id, EXCLUDED.window_id),
          attempts = CASE WHEN visit_admin_login_limit.window_id < EXCLUDED.window_id THEN 1 ELSE visit_admin_login_limit.attempts + 1 END
        WHERE visit_admin_login_limit.window_id < EXCLUDED.window_id OR visit_admin_login_limit.attempts < ${loginAttempts}
        RETURNING id`;
      if(!attempt)return login("ログインの試行回数が上限に達しました。時間をおいて再度お試しください。",429,
        {"Retry-After":String(Math.max(1,(windowId+1)*loginWindowSeconds-nowSeconds()))});
    } catch(error){
      console.error("Visit admin login unavailable",error?.code??error?.name);
      return login("管理画面を利用できません。",503);
    }
    if(!timingSafeEqual(sign("visit-admin-password-v1",supplied),sign("visit-admin-password-v1",password)))
      return login("パスワードが違います。");
    const expires=String(nowSeconds()+sessionSeconds);
    return redirectToAdmin(`${expires}.${signSession(expires).toString("base64url")}`,destination);
  }};
}

export default {fetch(request){return visitAdminAPI().fetch(request);}};
