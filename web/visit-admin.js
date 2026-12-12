"use strict";

const adminVisit = (id) => document.getElementById(id);
const visitForm = adminVisit("visit-settings");
const publishVisitForm = adminVisit("publish-visit");
const visitBrowserSessionKey = "kcua-visit-admin-session-v1";
const visitLaunchParams = new URLSearchParams(window.location.hash.slice(1));
const visitLaunchToken = visitLaunchParams.get("launch");
if(visitLaunchParams.has("launch"))window.history.replaceState(null,"",window.location.pathname+window.location.search);
const {timelineEvents: defaultVisitTimeline, ...galleryVisitDefaults} = visitDefaultSettings;
const settingNames = Object.keys(galleryVisitDefaults);
const timelineFields = adminVisit("visit-timeline-fields");
timelineFields.innerHTML = chronologyFields();
fillChronologyFields(timelineFields, defaultVisitTimeline);
const settingsUnits = {
  speed:" px/秒", variation:"%", density:"%", gap:" px", zoom:"%",
  timelineExhibitBorderWidth:" px",
  ...Object.fromEntries(Object.keys(visitTypography).map(key=>[key,"%"])),
};
const field = (key) => visitForm.elements.namedItem(key);
const setVisitStatus = (text) => {adminVisit("visit-admin-status").textContent=text;};
let expectedVisitRevision=0;
let visitPageSession=null;
let visitAdminBusy=false;
let visitFormTouched=false;
let visitCanPublish=false;
let visitInitialized=false;

function isRegisteredVisitBrowser(session) {
  return typeof session?.token==="string" && /^visit-browser-v1\.[A-Za-z0-9_-]{43}$/.test(session.token);
}

function validVisitSession(session) {
  return isRegisteredVisitBrowser(session) || (typeof session?.token==="string" && session.token.startsWith("visit-v1.") &&
    Number.isSafeInteger(session.expiresAt) && session.expiresAt>Date.now());
}

function readVisitBrowserSession() {
  try {
    const session=JSON.parse(localStorage.getItem(visitBrowserSessionKey));
    if(validVisitSession(session))return session;
  } catch { /* Publishing without browser storage is supported. */ }
  return null;
}

function currentVisitSession() {
  return validVisitSession(visitPageSession) ? visitPageSession : readVisitBrowserSession();
}

function storeVisitSession(session) {
  visitPageSession=session;
  try {
    localStorage.setItem(visitBrowserSessionKey,JSON.stringify(session));
    visitPageSession=null;
    return true;
  } catch { /* Keep this tab authorized when browser storage is blocked. */ }
  return false;
}

function clearVisitSession() {
  visitPageSession=null;
  try {localStorage.removeItem(visitBrowserSessionKey);} catch { /* Storage can be unavailable. */ }
}

async function startVisitSession(launchToken) {
  if(!/^visit-launch-v1\.\d{1,12}\.[A-Za-z0-9_-]{43}$/.test(launchToken))throw new Error("起動用の認証情報を確認できませんでした。");
  const result=await requestVisitAdmin("POST",launchToken);
  if(!validVisitSession(result.session))throw new Error("管理権限を確認できませんでした。");
  storeVisitSession(result.session);
}

async function registerVisitBrowser(session) {
  const result=await requestVisitAdmin("POST",session.token,{rememberBrowser:true});
  if(!isRegisteredVisitBrowser(result.session))throw new Error("ブラウザーの登録を確認できませんでした。");
  if(storeVisitSession(result.session))setVisitStatus("このブラウザーを登録しました。次回からURLを直接開いて公開できます。");
  else setVisitStatus("このブラウザーに管理権限を保存できませんでした。このタブでは公開できます。");
}

function readVisitForm() {
  const gallery = Object.fromEntries(settingNames.map(key=>{
    const input=field(key);
    const value=input.type==="checkbox"?input.checked:input.type==="range"?input.valueAsNumber:input.value;
    return [key,key==="timelineStep"?Number(value):value];
  }));
  return normalizeVisitSettings({...gallery, timelineEvents: readChronologyFields(timelineFields)});
}

function refreshOutputs() {
  for(const [key,unit] of Object.entries(settingsUnits)) {
    const output=visitForm.querySelector(`output[for="${key}"]`);
    output.value=field(key).value+unit;
  }
}

function fillVisitForm(settings) {
  for(const key of settingNames) {
    const input=field(key);
    const value=settings[key];
    if(input.type==="checkbox")input.checked=value;
    else input.value=String(value);
  }
  fillChronologyFields(timelineFields, settings.timelineEvents ?? defaultVisitTimeline);
  refreshOutputs();
}

function visitAdminState() {
  if(!visitInitialized)return;
  const hasSession=Boolean(currentVisitSession());
  publishVisitForm.hidden=!visitCanPublish||!hasSession;
  const hint=adminVisit("publish-hint");
  if(!visitCanPublish)hint.textContent="公開設定の保存先を利用できません。プレビューとJSONの書き出しは使えます。";
  else if(!hasSession)hint.textContent="このブラウザーは管理用に登録されていません。";
  else hint.textContent="「公開版に反映」を押すと、利用者全員に適用されます。";
  for(const control of publishVisitForm.elements)control.disabled=visitAdminBusy;
}

function requestVisitAdmin(method, token, body) {
  const headers={Authorization:"Bearer "+token};
  if(body)headers["Content-Type"]="application/json";
  return visitSettingsFetch(visitSettingsEndpoint,{
    method,headers,cache:"no-store",body:body?JSON.stringify(body):undefined,
  },6500);
}

async function initializeAdminVisit() {
  refreshOutputs();
  const [bundled,live]=await Promise.all([bundledVisitSettings(),liveVisitSettings()]);
  if(!visitFormTouched)fillVisitForm(normalizeVisitSettings(live?.settings)||bundled);
  expectedVisitRevision=live?.revision??0;
  visitCanPublish=live?.adminAvailable===true && live.timelineEventsAvailable===true &&
    live.timelineStepAvailable===true && live.typographyAvailable===true && live.timelineExhibitBorderAvailable===true;
  if(visitLaunchToken&&visitCanPublish&&!currentVisitSession()){
    try {await startVisitSession(visitLaunchToken);}
    catch {
      if(!currentVisitSession())setVisitStatus("管理権限を確認できませんでした。");
    }
  }
  const session=currentVisitSession();
  if(visitCanPublish&&live.browserRegistrationAvailable===true&&session&&!isRegisteredVisitBrowser(session)){
    try {await registerVisitBrowser(session);}
    catch {
      setVisitStatus("ブラウザーの登録を更新できませんでした。管理画面を開き直すと再試行します。");
    }
  }
  visitInitialized=true;
  visitAdminState();
}

visitForm.addEventListener("input",()=>{visitFormTouched=true;refreshOutputs();});
visitForm.addEventListener("submit",(event)=>{
  event.preventDefault();
  const settings=readVisitForm();
  if(!settings)return;
  try {
    localStorage.setItem(visitSettingsPreviewKey,JSON.stringify({version:1,settings}));
  } catch {
    setVisitStatus("プレビュー設定をこのブラウザーに保存できませんでした。");return;
  }
  const link=document.createElement("a");
  link.href=event.submitter?.value==="timeline" ? "./visit-timeline.html?preview=1" : "./visit.html?preview=1";
  link.target="_blank";
  link.rel="noopener";
  document.body.append(link);link.click();link.remove();
  setVisitStatus("このブラウザーだけでプレビューしています。公開設定は変えていません。");
});

adminVisit("reset-settings").addEventListener("click",()=>{
  visitFormTouched=true;
  fillVisitForm(visitDefaultSettings);
  setVisitStatus("初期値をフォームにセットしました。公開設定は変えていません。");
});

adminVisit("download-settings").addEventListener("click",()=>{
  const settings=readVisitForm();
  if(!settings)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,settings},null,2)+"\n"],{type:"application/json"}));
  const link=document.createElement("a");
  link.download="visit-config.json";
  link.href=url;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  setVisitStatus("設定JSONを書き出しました。公開設定は変えていません。");
});

window.addEventListener("storage",event=>{
  if(event.key===visitBrowserSessionKey||event.key===null)visitAdminState();
});

adminVisit("lock-settings").addEventListener("click",async()=>{
  if(visitAdminBusy)return;
  const session=currentVisitSession();
  visitAdminBusy=true;visitAdminState();
  try {
    if(isRegisteredVisitBrowser(session))await requestVisitAdmin("DELETE",session.token);
    clearVisitSession();
    setVisitStatus("管理操作を終了しました。");
  } catch {
    setVisitStatus("このブラウザーの登録を解除できませんでした。もう一度お試しください。");
  } finally {
    visitAdminBusy=false;visitAdminState();
  }
});

publishVisitForm.addEventListener("submit",async event=>{
  event.preventDefault();
  if(visitAdminBusy||!visitCanPublish)return;
  const session=currentVisitSession();
  if(!session){
    visitAdminState();
    setVisitStatus("このブラウザーを管理用に登録してください。");
    return;
  }
  const settings=readVisitForm();
  if(!settings)return;
  visitAdminBusy=true;visitAdminState();
  setVisitStatus("公開設定を保存しています…");
  try {
    const result=await requestVisitAdmin("PUT",session.token,{version:1,settings,revision:expectedVisitRevision});
    if(result.version!==1||!Number.isInteger(result.revision)||result.settings?.timelineStep!==settings.timelineStep||
       result.settings?.timelineExhibitBorderColor!==settings.timelineExhibitBorderColor||
       result.settings?.timelineExhibitBorderWidth!==settings.timelineExhibitBorderWidth||
       !Object.keys(visitTypography).every(key=>result.settings?.[key]===settings[key])||
       !normalizeVisitSettings(result.settings))
      throw new Error("公開設定の保存結果を確認できませんでした。");
    expectedVisitRevision=result.revision;
    setVisitStatus("ギャラリーと年表の公開設定を保存しました。");
  } catch(error){
    if(error.status===403){
      clearVisitSession();
      setVisitStatus("管理権限を確認できませんでした。このブラウザーを登録し直してください。");
    } else setVisitStatus(error.message||"公開設定を保存できませんでした。");
  } finally {
    visitAdminBusy=false;
    visitAdminState();
  }
});

initializeAdminVisit();
