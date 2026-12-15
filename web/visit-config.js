"use strict";

// Temporary exhibition redirect. Set to "" to restore the visitor pages.
const visitRedirectURL = "https://keichoen-relations.pesusu.chatgpt.site/#home";
if (visitRedirectURL && typeof window !== "undefined" &&
    /\/visit(?:-timeline|-exhibition)?\.html?$/.test(window.location?.pathname) &&
    new URLSearchParams(window.location.search).get("preview") !== "1") {
  window.location.replace(visitRedirectURL);
}

const visitDefaultSettings = Object.freeze({
  motion:true, speed:18, variation:35, direction:"mixed", hover:true, zoom:112, gap:5, density:100, trim:true,
  timelineStep:5,
  timelineEvents:defaultChronologySettings,
  timelineExhibitBorderColor:"#e7bc84", timelineExhibitBorderWidth:2,
  headerTextScale:115, timelineTitleScale:120, timelineInfoScale:120, timelineYearScale:90,
});
const visitTypography = {
  headerTextScale: "--visit-header-text-scale",
  timelineTitleScale: "--visit-timeline-title-scale",
  timelineInfoScale: "--visit-timeline-info-scale",
  timelineYearScale: "--visit-timeline-year-scale",
};
const visitTimelineSteps = [1, 5, 10, 50];
const visitSettingsPreviewKey = "kcua-visit-preview-v1";
const visitSettingsEndpoint = "https://kcua-libmuse-catalog.vercel.app/api/visit-settings";

function normalizeVisitSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {motion,speed,variation,direction="mixed",hover,zoom,gap,density,trim,timelineStep=visitDefaultSettings.timelineStep}=value;
  const ints=[[speed,4,36],[variation,0,70],[zoom,100,135],[gap,2,16],[density,60,150]];
  if ([motion,hover,trim].some(x=>typeof x!=="boolean") ||
      !ints.every(([x,min,max])=>Number.isInteger(x)&&x>=min&&x<=max) ||
      !["mixed","alternating","left","right"].includes(direction) || !visitTimelineSteps.includes(timelineStep)) return null;
  const timelineEvents=value.timelineEvents===undefined ? defaultChronologySettings : normalizeChronologySettings(value.timelineEvents);
  if (!timelineEvents) return null;
  const {timelineExhibitBorderColor=visitDefaultSettings.timelineExhibitBorderColor,
    timelineExhibitBorderWidth=visitDefaultSettings.timelineExhibitBorderWidth} = value;
  if (typeof timelineExhibitBorderColor !== "string" || !/^#[0-9a-f]{6}$/i.test(timelineExhibitBorderColor) ||
      !Number.isInteger(timelineExhibitBorderWidth) || timelineExhibitBorderWidth < 1 || timelineExhibitBorderWidth > 10) return null;
  const textSizes = {};
  for (const key of Object.keys(visitTypography)) {
    const scale = value[key] === undefined ? visitDefaultSettings[key] : value[key];
    if (!Number.isInteger(scale) || scale < 75 || scale > 150) return null;
    textSizes[key] = scale;
  }
  return {motion,speed,variation,direction,hover,zoom,gap,density,trim,timelineStep,timelineEvents,
    timelineExhibitBorderColor:timelineExhibitBorderColor.toLowerCase(),timelineExhibitBorderWidth,...textSizes};
}

function applyVisitTypography(settings) {
  for (const [key, property] of Object.entries(visitTypography)) {
    document.documentElement.style.setProperty(property, String(settings[key] / 100));
  }
}

async function visitSettingsFetch(url, init = {}, ms = 3500) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(url, {...init, signal:controller.signal, credentials:init.credentials??"omit", redirect:"error"});
    const data = await response.json().catch(()=>null);
    if (!response.ok || !data) {
      const error = new Error(typeof data?.error === "string" ? data.error : "設定サービスに接続できませんでした。");
      error.status = response.status;
      throw error;
    }
    return data;
  } finally { clearTimeout(timeout); }
}

async function bundledVisitSettings(url="./visit-config.json?v=4") {
  try {
    const data=await visitSettingsFetch(url, {}, 2200);
    if (data.version===1) return normalizeVisitSettings(data.settings) || {...visitDefaultSettings};
  } catch { /* Offline/default path still works. */ }
  return {...visitDefaultSettings};
}

async function liveVisitSettings() {
  try {
    const data=await visitSettingsFetch(visitSettingsEndpoint,{cache:"no-store"},2000);
    const valid=data.settings===null || Boolean(normalizeVisitSettings(data.settings));
    if (data.version===1 && valid && Number.isInteger(data.revision) && data.revision>=0 &&
        typeof data.adminAvailable==="boolean") return data;
  } catch { /* Pages can be published before the production API supports this endpoint. */ }
  return null;
}

async function loadVisitSettings({preview=false}={}) {
  if(preview) {
    try {
      const linked=JSON.parse(new URLSearchParams(window.location.hash.slice(1)).get("settings"));
      const settings=normalizeVisitSettings(linked);
      if(settings)return settings;
    } catch { /* Existing browser previews remain available. */ }
    try {
      const local=JSON.parse(localStorage.getItem(visitSettingsPreviewKey)||"null");
      if(local?.version===1) {
        const settings=normalizeVisitSettings(local.settings);
        if(settings) return settings;
      }
    } catch { /* Preview only applies to the explicit URL and is optional. */ }
  }
  const [bundled,live]=await Promise.all([bundledVisitSettings(),liveVisitSettings()]);
  return normalizeVisitSettings(live?.settings)||bundled;
}
