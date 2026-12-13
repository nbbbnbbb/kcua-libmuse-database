const assert = require("node:assert/strict");
const {createHmac, timingSafeEqual} = require("node:crypto");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname,"..");
const origin = "https://example.test";
const admin = origin+"/visit-admin";
const password = "test-password";
const secret = "s".repeat(48);
const settings = JSON.parse(readFileSync(path.join(root,"web","visit-config.json"),"utf8")).settings;

function loadAPI(name, exported, globals) {
  const source=readFileSync(path.join(root,"server","api",name+".js"),"utf8")
    .replace(/^import .*;\r?\n/gm,"").replace(/^export (?=(?:async )?function )/gm,"")
    .replace(/^export default .*$/gm,"").replace("import.meta.url",JSON.stringify("file:///unused.js"));
  return vm.runInNewContext(source+"\n"+exported+";",{createHmac,timingSafeEqual,Buffer,Response,URL,URLSearchParams,...globals});
}

function fixture(configuredPassword=password) {
  let now=Date.UTC(2026,11,13);
  let saved;
  let limit;
  const connect=()=>async (parts,...params)=>{
    const statement=parts.join("?");
    if(statement.includes("visit_admin_login_limit")){
      const [windowId,maxAttempts]=params;
      if(!limit||windowId>limit.windowId)limit={windowId,attempts:0};
      if(limit.attempts>=maxAttempts)return [];
      limit.attempts++;
      return [{id:1}];
    }
    if(statement.includes("SELECT"))return saved ? [saved] : [];
    if(saved&&params[1]!==saved.revision)return [];
    saved={settings:JSON.parse(params[0]),revision:(saved?.revision??0)+1};
    return [saved];
  };
  const env={VISIT_ADMIN_PASSWORD:configuredPassword,VISIT_SETTINGS_ADMIN_TOKEN:secret};
  const {visitSettingsAPI,saveVisitSettings}=loadAPI("visit-settings","({visitSettingsAPI,saveVisitSettings})",{neon:connect});
  const visitAdminAPI=loadAPI("visit-admin","visitAdminAPI",{neon:connect,Date:{now:()=>now},saveVisitSettings,
    normalizeVisitReport:params=>params.get("start")==="invalid" ? null : {},
    readVisitReport:async()=>({totals:{works:2}}), visitStationLinks:()=>({stations:[{id:1}]})});
  const read=name=>readFileSync(path.join(root,"server","visit-admin",name),"utf8");
  return {api:visitAdminAPI(connect,env,read),publicAPI:visitSettingsAPI(connect,env),
    withPassword:next=>visitAdminAPI(connect,{...env,VISIT_ADMIN_PASSWORD:next},read),
    advance:ms=>{now+=ms;}};
}

function login(api, value, requestOrigin=origin) {
  return api.fetch(new Request(admin,{method:"POST",headers:{Origin:requestOrigin},body:new URLSearchParams({password:value})}));
}

function publish(url, cookie, revision, requestOrigin=origin, extraHeaders={}) {
  return new Request(url,{method:"PUT",headers:{Origin:requestOrigin,Cookie:cookie,"Content-Type":"application/json",...extraHeaders},
    body:JSON.stringify({version:1,settings,revision})});
}

test("visitor administration serves the dashboard and accepts publishing only with a current password session",async()=>{
  const {api, publicAPI, withPassword, advance}=fixture();
  const dashboard=await api.fetch(new Request(admin));
  assert.equal(dashboard.status,401);
  assert.match(await dashboard.text(),/type="password"/);
  assert.equal((await api.fetch(new Request(admin+"?view=script"))).status,401);
  assert.equal((await api.fetch(publish(admin+"?view=settings","",0))).status,401);
  assert.equal((await publicAPI.fetch(publish(origin+"/api/visit-settings","",0,origin,{Authorization:`Bearer ${secret}`}))).status,405);
  assert.equal((await login(api,password,"https://elsewhere.test")).status,403);
  assert.equal((await login(api,"wrong")).headers.has("set-cookie"),false);

  const authenticated=await login(api,password);
  assert.equal(authenticated.status,303);
  assert.equal(authenticated.headers.get("location"),"/visit-admin");
  const cookieHeader=authenticated.headers.get("set-cookie");
  assert.match(cookieHeader,/__Host-kcua-visit-admin=/);
  assert.match(cookieHeader,/Path=\/; Secure; HttpOnly; SameSite=Lax/);
  assert.ok(!cookieHeader.includes(password));
  const cookie=cookieHeader.split(";")[0];
  const headers={Cookie:cookie};
  assert.match(await (await api.fetch(new Request(admin,{headers}))).text(),/id="visit-settings"/);
  assert.equal((await api.fetch(new Request(admin+"?view=script",{headers}))).status,200);
  const forgedCookie=cookie.replace(/.$/,char=>char==="A" ? "B" : "A");
  assert.equal((await api.fetch(new Request(admin,{headers:{Cookie:forgedCookie}}))).status,401);
  assert.equal((await api.fetch(publish(admin+"?view=settings",cookie,0,"https://elsewhere.test"))).status,403);
  assert.equal((await api.fetch(publish(admin+"?view=settings",cookie,0))).status,200);
  assert.equal((await api.fetch(publish(admin+"?view=settings",cookie,0))).status,409);
  const result=await (await publicAPI.fetch(new Request(origin+"/api/visit-settings"))).json();
  assert.deepEqual(result.settings,settings);
  assert.equal(result.revision,1);
  const logout=await api.fetch(new Request(admin+"?view=logout",{method:"POST",headers:{Origin:origin,...headers}}));
  assert.match(logout.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await withPassword("replacement").fetch(new Request(admin,{headers}))).status,401);
  advance(8*60*60*1000);
  assert.equal((await api.fetch(new Request(admin,{headers}))).status,401);
});

test("password attempts are limited across callers and recover after the login window",async()=>{
  const {api,advance}=fixture();
  for(let attempt=0;attempt<8;attempt++) assert.equal((await login(api,"wrong")).status,401);
  const blocked=await login(api,password);
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.has("set-cookie"),false);
  assert.ok(Number(blocked.headers.get("retry-after"))>0);
  advance(15*60*1000);
  assert.equal((await login(api,password)).status,303);
  assert.equal((await fixture("").api.fetch(new Request(admin))).status,503);
});

test("analytics reports, assets and registration links require the existing admin session", async () => {
  const {api}=fixture();
  const analytics=`${admin}?view=analytics`;
  const prompt=await api.fetch(new Request(analytics));
  assert.match(await prompt.text(), /action="\/visit-admin\?view=analytics"/);
  const signedIn=await api.fetch(new Request(analytics,{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password})}));
  assert.equal(signedIn.status,303);
  assert.equal(signedIn.headers.get("location"),"/visit-admin?view=analytics");
  const cookie=signedIn.headers.get("set-cookie").split(";")[0];
  for (const view of ["analytics", "analytics-script", "stations", "report"]) {
    const url=`${admin}?view=${view}`;
    assert.equal((await api.fetch(new Request(url))).status,401);
    const response=await api.fetch(new Request(url,{headers:{Cookie:cookie}}));
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"no-store");
    assert.equal(response.headers.has("access-control-allow-origin"),false);
  }
  assert.equal((await api.fetch(new Request(`${admin}?view=report&start=invalid`,{headers:{Cookie:cookie}}))).status,400);
});
