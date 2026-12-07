import {createHash, timingSafeEqual} from "node:crypto";
import {neon} from "@neondatabase/serverless";

const fields = [
  "groups", "date", "title", "artist", "catalogTags", "personalTags", "id", "collection", "attribute",
  "size", "measuredSize", "form", "technique", "material", "remark", "acquisition", "note",
];
const originDefault = "https://nbbbnbbb.github.io";
const jsonObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const boolean = (value) => typeof value === "boolean";
const integer = (value, lo, hi) => Number.isInteger(value) && value >= lo && value <= hi;
const color = (value) => typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value);
const digest = (secret) => createHash("sha256").update(secret).digest();
const adminLength = /^[\x21-\x7e]{32,256}$/;

export function authorizeGalleryAdmin(request, configured) {
  if (typeof configured !== "string" || !adminLength.test(configured)) return false;
  const supplied = request.headers.get("authorization")?.match(/^Bearer ([\x21-\x7e]{32,256})$/)?.[1];
  return Boolean(supplied && timingSafeEqual(digest(supplied), digest(configured)));
}

export function normalizeGalleryDefaults(settings) {
  if (!jsonObject(settings) || !["separate", "overlay"].includes(settings.placement) ||
      !boolean(settings.showActions) || !boolean(settings.groupAccessions) ||
      !["parent", "branch", "detail"].includes(settings.accessionGrouping)) return null;
  const bg = settings.infoBackground;
  if (!jsonObject(bg) || !boolean(bg.enabled) || !color(bg.color) || !integer(bg.opacity, 0, 100)) return null;
  const order = settings.fieldOrder;
  if (!Array.isArray(order) || order.length !== fields.length || new Set(order).size !== fields.length ||
      order.some((key) => !fields.includes(key)) || !jsonObject(settings.fields)) return null;
  const output = {};
  for (const key of fields) {
    const field = settings.fields[key];
    if (!jsonObject(field) || !boolean(field.enabled) || !integer(field.size, 8, 48) || !color(field.color)) return null;
    output[key] = {enabled: field.enabled, size: field.size, color: field.color.toLowerCase()};
  }
  return {
    placement: settings.placement, showActions: settings.showActions, groupAccessions: settings.groupAccessions,
    accessionGrouping: settings.accessionGrouping,
    infoBackground: {enabled: bg.enabled, color: bg.color.toLowerCase(), opacity: bg.opacity},
    fieldOrder: [...order], fields: output,
  };
}

export function galleryDefaultsAPI(connect = neon, env = process.env) {
  const origin = env.GALLERY_DEFAULTS_ORIGIN || env.SHARED_LIST_ORIGIN || originDefault;
  const configured = env.GALLERY_DEFAULTS_ADMIN_TOKEN;
  const adminAvailable = typeof configured === "string" && adminLength.test(configured);
  return {
    async fetch(request) {
      const method = request.method;
      const writeOrigin = request.headers.get("origin") === origin;
      const cors = method === "GET" ? "*" : origin;
      const headers = {
        "Access-Control-Allow-Origin": cors,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      };
      const send = (body, status = 200) => Response.json(body, {status, headers});
      if (method === "OPTIONS") {
        if (!writeOrigin) return send({error: "公開版から操作してください。"}, 403);
        return new Response(null, {status: 204, headers: {...headers,
          "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
        }});
      }
      if (!["GET", "POST", "PUT"].includes(method)) return send({error: "未対応の操作です。"}, 405);
      if (new URL(request.url).search) return send({error: "URLの形式を確認してください。"}, 400);
      if (method !== "GET") {
        if (!writeOrigin || !authorizeGalleryAdmin(request, configured)) {
          return send({error: "公開設定を変更する権限がありません。"}, 403);
        }
        if (method === "POST") return send({authorized: true});
      }
      try {
        const sql = connect(env.DATABASE_URL);
        if (method === "GET") {
          const [row] = await sql`SELECT settings, revision FROM gallery_public_defaults WHERE id = 1`;
          const normalized = row ? normalizeGalleryDefaults(row.settings) : null;
          if (row && !normalized) return send({error: "保存された設定の形式を確認できませんでした。"}, 503);
          return send({defaults: normalized, revision: row?.revision ?? 0, adminAvailable});
        }
        if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
          return send({error: "設定はJSONで送信してください。"}, 415);
        }
        const bodyLength = Number(request.headers.get("content-length"));
        if (bodyLength > 12000) return send({error: "設定が大きすぎます。"}, 413);
        const raw = await request.text();
        if (raw.length > 12000) return send({error: "設定が大きすぎます。"}, 413);
        let body;
        try { body = JSON.parse(raw); } catch { return send({error: "設定の形式を確認してください。"}, 400); }
        const normalized = normalizeGalleryDefaults(body?.defaults);
        const expected = body?.revision;
        if (!normalized || !integer(expected, 0, 2147483646)) {
          return send({error: "設定の形式か版番号を確認してください。"}, 400);
        }
        const [row] = expected === 0
          ? await sql`INSERT INTO gallery_public_defaults (id, settings, revision)
              VALUES (1, ${JSON.stringify(normalized)}::jsonb, 1)
              ON CONFLICT (id) DO NOTHING RETURNING revision`
          : await sql`UPDATE gallery_public_defaults SET settings = ${JSON.stringify(normalized)}::jsonb,
                revision = revision + 1, updated_at = now()
              WHERE id = 1 AND revision = ${expected} RETURNING revision`;
        if (!row) return send({error: "別の設定が先に保存されました。ページを再読み込みして内容をご確認ください。"}, 409);
        return send({defaults: normalized, revision: row.revision});
      } catch (error) {
        console.error("Public gallery defaults unavailable", error.code ?? error.name);
        return send({error: "公開用の設定を利用できませんでした。"}, 503);
      }
    },
  };
}

export default {fetch(request) { return galleryDefaultsAPI().fetch(request); }};
