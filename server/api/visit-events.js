import {neon} from "@neondatabase/serverless";
import {maxPayload, normalizeVisitEvents, storeVisitEvents, verifyStation, visitSiteOrigin} from "../visit-analytics.js";

export function visitEventsAPI(connect = neon, env = process.env) {
  return {async fetch(request) {
    const headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Vary": "Origin"};
    if (request.headers.get("origin") !== visitSiteOrigin) return new Response(null, {status: 403, headers});
    headers["Access-Control-Allow-Origin"] = visitSiteOrigin;
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: {...headers,
      "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600"}});
    const respond = (status, error) => Response.json({error}, {status, headers});
    if (request.method !== "POST") return respond(405, "未対応の操作です。");
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return respond(415, "記録はJSONで送信してください。");
    if (Number(request.headers.get("content-length")) > maxPayload) return respond(413, "送信量が上限を超えています。");
    const reader = request.body?.getReader();
    if (!reader) return respond(400, "記録を確認してください。");
    const decoder = new TextDecoder();
    let length = 0, raw = "";
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxPayload) {
        await reader.cancel();
        return respond(413, "送信量が上限を超えています。");
      }
      raw += decoder.decode(value, {stream: true});
    }
    let data;
    try { data = JSON.parse(raw + decoder.decode()); } catch { return respond(400, "記録を確認してください。"); }
    const station = verifyStation(data?.token, env.VISIT_SETTINGS_ADMIN_TOKEN);
    if (!station) return respond(401, "端末を登録してください。");
    const events = data?.version === 1 ? normalizeVisitEvents(data.events) : null;
    if (!events) return respond(400, "記録を確認してください。");
    try {
      await storeVisitEvents(connect(env.DATABASE_URL), station, events);
      return new Response(null, {status: 204, headers});
    } catch (error) {
      console.error("Visit events unavailable", error?.code ?? error?.name);
      return respond(503, "閲覧記録を保存できませんでした。");
    }
  }};
}

export default {fetch(request) { return visitEventsAPI().fetch(request); }};
