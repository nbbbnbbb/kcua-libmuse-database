"use strict";

const adminVisit = (id) => document.getElementById(id);
const visitForm = adminVisit("visit-settings");
const publishVisitForm = adminVisit("publish-visit");
const visitKeyInput = adminVisit("visit-key");
const rememberVisitInput = adminVisit("visit-remember");
const visitBrowserSessionKey = "kcua-visit-admin-session-v1";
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

function validVisitSession(session) {
  return typeof session?.token==="string" && session.token.startsWith("visit-v1.") &&
    Number.isSafeInteger(session.expiresAt) && session.expiresAt>Date.now();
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

function clearVisitSession() {
  visitPageSession=null;
  try {localStorage.removeItem(visitBrowserSessionKey);} catch { /* Storage can be unavailable. */ }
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
  const hasSession=Boolean(currentVisitSession());
  publishVisitForm.hidden=!visitCanPublish;
  adminVisit("visit-key-fields").hidden=hasSession;
  adminVisit("lock-settings").hidden=!hasSession;
  for(const control of publishVisitForm.elements)control.disabled=visitAdminBusy;
}

function saveVisitSettings(key, body) {
  return visitSettingsFetch(visitSettingsEndpoint,{
    method:"PUT",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
    cache:"no-store",body:JSON.stringify(body),
  },6500);
}

async function initializeAdminVisit() {
  refreshOutputs();
  const [bundled,live]=await Promise.all([bundledVisitSettings(),liveVisitSettings()]);
  if(!visitFormTouched)fillVisitForm(normalizeVisitSettings(live?.settings)||bundled);
  expectedVisitRevision=live?.revision??0;
  visitCanPublish=live?.adminAvailable===true && live.timelineEventsAvailable===true &&
    live.timelineStepAvailable===true && live.typographyAvailable===true && live.timelineExhibitBorderAvailable===true;
  adminVisit("remember-visit-browser").hidden=live?.browserSessionAvailable!==true;
  adminVisit("publish-hint").textContent=visitCanPublish?
    "「公開版に反映」を押すと、利用者全員に適用されます。" :
    "公開設定の保存先を利用できません。プレビューとJSONの書き出しは使えます。";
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

adminVisit("lock-settings").addEventListener("click",()=>{
  clearVisitSession();
  rememberVisitInput.checked=false;
  visitAdminState();
  setVisitStatus("管理操作を終了しました。");
  visitKeyInput.focus();
});

publishVisitForm.addEventListener("submit",async event=>{
  event.preventDefault();
  if(visitAdminBusy||!visitCanPublish)return;
  const session=currentVisitSession();
  const key=session?.token||visitKeyInput.value.trim();
  if(!key){
    visitAdminState();
    setVisitStatus("管理キーを入力してください。");
    visitKeyInput.focus();
    return;
  }
  const settings=readVisitForm();
  if(!settings)return;
  const rememberBrowser=!session&&rememberVisitInput.checked;
  let focusKey=false;
  visitAdminBusy=true;visitAdminState();
  setVisitStatus("公開設定を保存しています…");
  try {
    const result=await saveVisitSettings(key,{version:1,settings,revision:expectedVisitRevision,requestSession:!session});
    if(result.version!==1||!Number.isInteger(result.revision)||result.settings?.timelineStep!==settings.timelineStep||
       result.settings?.timelineExhibitBorderColor!==settings.timelineExhibitBorderColor||
       result.settings?.timelineExhibitBorderWidth!==settings.timelineExhibitBorderWidth||
       !Object.keys(visitTypography).every(key=>result.settings?.[key]===settings[key])||
       !normalizeVisitSettings(result.settings))
      throw new Error("公開設定の保存結果を確認できませんでした。");
    expectedVisitRevision=result.revision;
    visitKeyInput.value="";
    if(validVisitSession(result.session))visitPageSession=result.session;
    let remembered=false;
    if(rememberBrowser&&visitPageSession){
      try {
        localStorage.setItem(visitBrowserSessionKey,JSON.stringify(visitPageSession));
        visitPageSession=null;
        remembered=true;
      } catch { /* Keep this page authorized when storage is blocked. */ }
    }
    const saved="ギャラリーと年表の公開設定を保存しました。";
    setVisitStatus(rememberBrowser&&!remembered ? saved+"このブラウザーに管理権限を記憶できませんでした。" : saved);
  } catch(error){
    if(error.status===403){
      if(session)clearVisitSession();
      visitKeyInput.value="";
      focusKey=true;
      setVisitStatus(session ? "管理権限を更新するため、管理キーを入力して公開してください。" : "管理キーを確認してください。");
    } else setVisitStatus(error.message||"公開設定を保存できませんでした。");
  } finally {
    visitAdminBusy=false;
    visitAdminState();
    if(focusKey)visitKeyInput.focus();
    else if(!session&&currentVisitSession())adminVisit("publish-settings").focus();
  }
});

initializeAdminVisit();
