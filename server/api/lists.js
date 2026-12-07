import {createHash} from "node:crypto";
import {neon} from "@neondatabase/serverless";

const listId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const accession = /^[0-9]{1,20}$/;
const methods = "GET, POST, PUT, DELETE, OPTIONS";

function reply(data, status, origin) {
  return Response.json(data, {status, headers: {
    "Access-Control-Allow-Origin": origin,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }});
}

async function readBody(request) {
  if (request.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    throw new Error("JSON を送信してください。");
  }
  const text = await request.text();
  if (text.length > 4096) throw new Error("送信されたデータが長すぎます。");
  let body;
  try { body = JSON.parse(text); }
  catch { throw new Error("送信されたデータの形式を確認してください。"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("送信データを確認してください。");
  return body;
}

function readLists(sql) {
  return sql`SELECT lists.id, lists.name,
    coalesce(jsonb_agg(items.work ORDER BY items.position) FILTER (WHERE items.work IS NOT NULL), '[]'::jsonb) AS works
    FROM shared_lists lists LEFT JOIN shared_list_works items ON items.list_id = lists.id
    GROUP BY lists.id
    ORDER BY lists.created_at, lists.id`;
}

function catalogHasWork(sql, work) {
  return sql`EXISTS (
    SELECT 1 FROM catalog_manifest manifest
    JOIN catalog_parts part ON part.revision = manifest.revision
    WHERE manifest.active AND part.document @> jsonb_build_array(jsonb_build_object('id', ${work}::text))
  )`;
}

function createList(sql, {id, name, work, hash}) {
  return sql`WITH available AS (SELECT ${work}::text IS NULL OR ${catalogHasWork(sql, work)} AS found),
    created AS (
      INSERT INTO shared_lists (id, name, edit_key_hash)
      SELECT ${id}, ${name}, ${hash} FROM available WHERE found
      ON CONFLICT (id) DO UPDATE SET name = shared_lists.name
      WHERE shared_lists.edit_key_hash = EXCLUDED.edit_key_hash
      RETURNING id
    ), added AS (
      INSERT INTO shared_list_works (list_id, work)
      SELECT id, ${work} FROM created WHERE ${work}::text IS NOT NULL
      ON CONFLICT (list_id, work) DO NOTHING
    )
    SELECT CASE WHEN NOT found THEN 'missing-work'
      WHEN EXISTS (SELECT 1 FROM created) THEN 'ok' ELSE 'forbidden' END AS result FROM available`;
}

function changeWork(sql, {method, id, work, hash}) {
  const owned = sql`SELECT id FROM shared_lists WHERE id = ${id} AND edit_key_hash = ${hash} FOR UPDATE`;
  if (method === "DELETE") {
    return sql`WITH owned AS (${owned}), removed AS (
        DELETE FROM shared_list_works WHERE list_id IN (SELECT id FROM owned) AND work = ${work}
      )
      SELECT CASE WHEN EXISTS (SELECT 1 FROM owned) THEN 'ok' ELSE 'forbidden' END AS result`;
  }
  return sql`WITH owned AS (${owned}),
    available AS (SELECT ${catalogHasWork(sql, work)} AS found), added AS (
      INSERT INTO shared_list_works (list_id, work)
      SELECT id, ${work} FROM owned CROSS JOIN available WHERE found
      ON CONFLICT (list_id, work) DO NOTHING
    )
    SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM owned) THEN 'forbidden'
      WHEN NOT found THEN 'missing-work' ELSE 'ok' END AS result FROM available`;
}

function changeList(sql, {method, id, name, hash}) {
  const changed = method === "PUT"
    ? sql`UPDATE shared_lists SET name = ${name} WHERE id = ${id} AND edit_key_hash = ${hash} RETURNING id`
    : sql`DELETE FROM shared_lists WHERE id = ${id} AND edit_key_hash = ${hash} RETURNING id`;
  return sql`WITH changed AS (${changed})
    SELECT CASE WHEN EXISTS (SELECT 1 FROM changed) THEN 'ok' ELSE 'forbidden' END AS result`;
}

async function readMutation(request, query, hash) {
  const method = request.method;
  const id = query.get("id"), workParam = query.get("work");
  if (!listId.test(id ?? "") || query.size !== (workParam === null ? 1 : 2) ||
      (workParam !== null && (method === "POST" || !accession.test(workParam)))) {
    throw new Error("共有リストまたは資料の指定を確認してください。");
  }
  const hasName = method === "POST" || (method === "PUT" && workParam === null);
  const body = hasName ? await readBody(request) : {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const work = method === "POST" ? body.work ?? null : workParam;
  if (hasName && (!name || [...name].length > 100 || name.includes("\0"))) {
    throw new Error("リスト名を1〜100文字で入力してください。");
  }
  if (work !== null && (typeof work !== "string" || !accession.test(work))) {
    throw new Error("資料番号を確認してください。");
  }
  return {method, id, name, work, hash};
}

export default {
  async fetch(request) {
    const origin = process.env.SHARED_LIST_ORIGIN || "https://nbbbnbbb.github.io";
    const method = request.method;
    const requestOrigin = request.headers.get("Origin");
    const writeOrigin = requestOrigin === origin;
    if (method === "OPTIONS") {
      if (!writeOrigin) return reply({error: "共有リストの公開画面から操作してください。"}, 403, origin);
      return new Response(null, {status: 204, headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": methods,
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
      }});
    }
    if (!["GET", "POST", "PUT", "DELETE"].includes(method)) {
      const response = reply({error: "共有リストの操作方法を確認してください。"}, 405, "*");
      response.headers.set("Allow", methods);
      return response;
    }
    const query = new URL(request.url).searchParams;
    const cors = method === "GET" ? "*" : origin;
    let mutation;
    if (method === "GET") {
      if (query.size) return reply({error: "共有リストの指定を確認してください。"}, 400, cors);
    } else {
      if (!writeOrigin) return reply({error: "共有リストの公開画面から操作してください。"}, 403, cors);
      const key = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!key) return reply({error: "共有リストを編集する権限がありません。"}, 403, cors);
      try {
        mutation = await readMutation(request, query, createHash("sha256").update(key).digest("hex"));
      } catch (error) {
        return reply({error: error.message}, 400, cors);
      }
    }
    try {
      const sql = neon(process.env.DATABASE_URL);
      if (!mutation) return reply({lists: await readLists(sql)}, 200, cors);
      const operation = method === "POST" ? createList(sql, mutation) :
        mutation.work ? changeWork(sql, mutation) : changeList(sql, mutation);
      const [[{result}], lists] = await sql.transaction([operation, readLists(sql)]);
      if (result === "missing-work") return reply({error: "公開目録に資料が見つかりません。"}, 400, cors);
      if (result === "forbidden") return reply({error: "共有リストを編集する権限がありません。"}, 403, cors);
      return reply({id: mutation.id, lists}, 200, cors);
    } catch (error) {
      console.error("Shared lists unavailable", error.code ?? error.name);
      return reply({error: "共有リストを利用できませんでした。時間をおいてお試しください。"}, 503, cors);
    }
  },
};
