"use strict";

const adminVisit = (id) => document.getElementById(id);
const visitForm = adminVisit("visit-settings");
const {timelineEvents: defaultVisitTimeline, ...galleryVisitDefaults} = visitDefaultSettings;
const settingNames = Object.keys(galleryVisitDefaults);
const timelineFields = adminVisit("visit-timeline-fields");
timelineFields.innerHTML = chronologyFields();
fillChronologyFields(timelineFields, defaultVisitTimeline);
const settingsUnits = {
  speed:" px/秒", variation:"%", density:"%", gap:" px", zoom:"%",
  ...Object.fromEntries(Object.keys(visitTypography).map(key=>[key,"%"])),
};
const field = (key) => visitForm.elements.namedItem(key);
const setVisitStatus = (text) => {adminVisit("visit-admin-status").textContent=text;};
let expectedVisitRevision=0;
let visitAdminKey="";
let visitAdminBusy=false;
let visitFormTouched=false;
let visitCanPublish=false;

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
  const verified=Boolean(visitAdminKey);
  adminVisit("verify-visit").hidden=!visitCanPublish||verified;
  adminVisit("publish-visit").hidden=!visitCanPublish||!verified;
  for(const name of ["verify-key","publish-settings","lock-settings"])adminVisit(name).disabled=visitAdminBusy;
}

function verifyOrSaveVisit(method, key, body) {
  const headers={Authorization:"Bearer "+key};
  if(body)headers["Content-Type"]="application/json";
  return visitSettingsFetch(visitSettingsEndpoint,{method,headers,cache:"no-store",
    body:body?JSON.stringify(body):undefined},6500);
}

async function initializeAdminVisit() {
  refreshOutputs();
  const [bundled,live]=await Promise.all([bundledVisitSettings(),liveVisitSettings()]);
  if(!visitFormTouched)fillVisitForm(normalizeVisitSettings(live?.settings)||bundled);
  expectedVisitRevision=live?.revision??0;
  visitCanPublish=live?.adminAvailable===true && live.timelineEventsAvailable===true &&
    live.timelineStepAvailable===true && live.typographyAvailable===true;
  adminVisit("publish-hint").textContent=visitCanPublish?
    "管理キーで確認してから保存すると、利用者全員に適用されます。" :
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

adminVisit("verify-key").addEventListener("click",async()=>{
  if(visitAdminBusy||!visitCanPublish)return;
  const input=adminVisit("visit-key");
  const candidate=input.value.trim();
  input.value="";
  if(!candidate){setVisitStatus("管理キーを入力してください。");input.focus();return;}
  visitAdminBusy=true;visitAdminState();
  try {
    const result=await verifyOrSaveVisit("POST",candidate);
    if(result.authorized!==true)throw new Error("管理権限を確認できませんでした。");
    visitAdminKey=candidate;
    setVisitStatus("管理権限を確認しました。保存するまでは公開版に反映されません。");
  } catch(error){
    setVisitStatus(error.status===403?"管理キーか接続先を確認してください。":(error.message||"管理権限を確認できませんでした。"));
    input.focus();
  } finally {
    visitAdminBusy=false;visitAdminState();
    if(visitAdminKey)adminVisit("publish-settings").focus();
  }
});
adminVisit("visit-key").addEventListener("keydown",(event)=>{
  if(event.key==="Enter"){event.preventDefault();adminVisit("verify-key").click();}
});

adminVisit("lock-settings").addEventListener("click",()=>{
  visitAdminKey="";visitAdminState();
  setVisitStatus("管理操作を終了しました。");
  adminVisit("visit-key").focus();
});

adminVisit("publish-settings").addEventListener("click",async()=>{
  if(visitAdminBusy||!visitAdminKey)return;
  const settings=readVisitForm();
  if(!settings||!window.confirm("この設定をギャラリーと年表の既定値として全利用者に適用しますか？"))return;
  visitAdminBusy=true;visitAdminState();
  try {
    const result=await verifyOrSaveVisit("PUT",visitAdminKey,{version:1,settings,revision:expectedVisitRevision});
    if(result.version!==1||!Number.isInteger(result.revision)||result.settings?.timelineStep!==settings.timelineStep||
       !Object.keys(visitTypography).every(key=>result.settings?.[key]===settings[key])||
       !normalizeVisitSettings(result.settings))
      throw new Error("公開設定の保存結果を確認できませんでした。");
    expectedVisitRevision=result.revision;
    setVisitStatus("ギャラリーと年表の公開設定を保存しました。");
  } catch(error){
    if(error.status===403)visitAdminKey="";
    setVisitStatus(error.message||"公開設定を保存できませんでした。");
  } finally {visitAdminBusy=false;visitAdminState();}
});

initializeAdminVisit();
