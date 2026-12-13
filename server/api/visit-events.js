import {neon} from "@neondatabase/serverless";
import {maxPayload, normalizeVisitEvents, storeVisitEvents, validVisitDevice, verifyStation, visitCampusAccess, visitNetworkHint, visitSiteOrigin} from "../visit-analytics.js";

export function visitEventsAPI(connect = neon, env = process.env) {
  const inCampus = visitCampusAccess(env.VISIT_CAMPUS_CIDRS);
  return {async fetch(request) {
    const headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Vary": "Origin"};
    if (request.headers.get("origin") !== visitSiteOrigin) return new Response(null, {status: 403, headers});
    headers["Access-Control-Allow-Origin"] = visitSiteOrigin;
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: {...headers,
      "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600"}});
    const respond = (status, error) => Response.json({error}, {status, headers});
    if (!["GET", "POST"].includes(request.method)) return respond(405, "未対応の操作です。");
    const address = request.headers.get("x-vercel-forwarded-for");
    if (!inCampus(address)) return respond(403, "このネットワークは閲覧記録の対象外です。");
    if (request.method === "GET") return new Response(null, {status: 204, headers});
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
    const secret = env.VISIT_SETTINGS_ADMIN_TOKEN;
    if (typeof secret !== "string" || !/^[\x21-\x7e]{32,256}$/.test(secret)) return respond(503, "閲覧記録を保存できませんでした。");
    const station = verifyStation(data?.token, secret);
    const device = data?.version === 2 && !data.token && validVisitDevice(data.device) ? data.device : null;
    if (!station && !device) return respond(401, "端末の識別情報を確認できませんでした。");
    const events = [1, 2].includes(data.version) ? normalizeVisitEvents(data.events) : null;
    if (!events) return respond(400, "記録を確認してください。");
    try {
      const network = visitNetworkHint(address, secret);
      const allowed = await storeVisitEvents(connect(env.DATABASE_URL), {station, device, network}, events);
      if (!allowed) return new Response(null, {status: 429, headers: {...headers, "Retry-After": "60"}});
      return new Response(null, {status: 204, headers});
    } catch (error) {
      console.error("Visit events unavailable", error?.code ?? error?.name);
      return respond(503, "閲覧記録を保存できませんでした。");
    }
  }};
}

export default {fetch(request) { return visitEventsAPI().fetch(request); }};
