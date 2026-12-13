"use strict";

const adminVisit = id => document.getElementById(id);
const visitForm = adminVisit("visit-settings");
const publishVisitForm = adminVisit("publish-visit");
const visitorPages = "https://nbbbnbbb.github.io/kcua-libmuse-database/";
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
const field = key => visitForm.elements.namedItem(key);
const setVisitStatus = text => {adminVisit("visit-admin-status").textContent=text;};
let expectedVisitRevision=0;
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

async function initializeAdminVisit() {
  refreshOutputs();
  const [bundled,live]=await Promise.all([bundledVisitSettings(visitorPages+"visit-config.json?v=4"),liveVisitSettings()]);
  if(!visitFormTouched)fillVisitForm(normalizeVisitSettings(live?.settings)||bundled);
  expectedVisitRevision=live?.revision??0;
  visitCanPublish=Boolean(live?.adminAvailable);
  adminVisit("publish-settings").disabled=!visitCanPublish;
  adminVisit("publish-hint").textContent=visitCanPublish ?
    "「公開版に反映」を押すと、利用者全員に適用されます。" :
    "公開設定の保存先を利用できません。プレビューとJSONの書き出しは使えます。";
  publishVisitForm.hidden=false;
}

visitForm.addEventListener("input",()=>{visitFormTouched=true;refreshOutputs();});
visitForm.addEventListener("submit",event=>{
  event.preventDefault();
  const settings=readVisitForm();
  if(!settings)return;
  const page=event.submitter?.value==="timeline" ? "visit-timeline.html" : "visit.html";
  const url=new URL(page+"?preview=1",visitorPages);
  url.hash=new URLSearchParams({settings:JSON.stringify(settings)}).toString();
  window.open(url.href,"_blank","noopener");
  setVisitStatus("プレビューを開きました。公開設定は変えていません。");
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

publishVisitForm.addEventListener("submit",async event=>{
  event.preventDefault();
  const publish=adminVisit("publish-settings");
  if(!visitCanPublish||publish.disabled)return;
  const settings=readVisitForm();
  if(!settings)return;
  publish.disabled=true;
  setVisitStatus("公開設定を保存しています…");
  try {
    const result=await visitSettingsFetch("/visit-admin?view=settings",{
      method:"PUT",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",
      body:JSON.stringify({version:1,settings,revision:expectedVisitRevision}),
    },6500);
    if(result.version!==1||!Number.isInteger(result.revision)||result.settings?.timelineStep!==settings.timelineStep||
       result.settings?.timelineExhibitBorderColor!==settings.timelineExhibitBorderColor||
       result.settings?.timelineExhibitBorderWidth!==settings.timelineExhibitBorderWidth||
       !Object.keys(visitTypography).every(key=>result.settings?.[key]===settings[key])||
       !normalizeVisitSettings(result.settings))
      throw new Error("公開設定の保存結果を確認できませんでした。");
    expectedVisitRevision=result.revision;
    setVisitStatus("ギャラリーと年表の公開設定を保存しました。");
  } catch(error){
    if(error.status===401)window.location.assign("/visit-admin");
    else setVisitStatus(error.message||"公開設定を保存できませんでした。");
  } finally {
    publish.disabled=false;
  }
});

initializeAdminVisit();
