import {neon} from "@neondatabase/serverless";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const methods = "GET, PUT, OPTIONS";

// This endpoint can roll out independently of the existing lists and wall viewer.
// Create on first use only. Concurrent cold starts share a transaction lock.
async function initialize(sql) {
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(27452321)`,
    sql`CREATE TABLE IF NOT EXISTS shared_list_voters (
      nickname text PRIMARY KEY CHECK (char_length(nickname) BETWEEN 1 AND 24),
      color_no bigint GENERATED ALWAYS AS IDENTITY
    )`,
    sql`CREATE TABLE IF NOT EXISTS shared_list_likes (
      list_id uuid NOT NULL,
      work text NOT NULL,
      nickname text NOT NULL REFERENCES shared_list_voters(nickname),
      browser_id uuid NOT NULL,
      PRIMARY KEY (list_id, work, nickname),
      UNIQUE (list_id, work, browser_id),
      FOREIGN KEY (list_id, work) REFERENCES shared_list_works(list_id, work) ON DELETE CASCADE
    )`,
  ]);
}

function readLikes(sql) {
  // The random browser identifier never leaves the database in a response.
  return sql`SELECT l.list_id AS "list", l.work, l.nickname AS name, v.color_no::text AS color
    FROM shared_list_likes l JOIN shared_list_voters v USING (nickname)
    ORDER BY l.list_id, l.work, v.color_no`;
}

async function change(sql, {list, work, name, browser, liked}) {
  // Set the requested state, never toggle a potentially stale server value.
  const [target, , , likes] = await sql.transaction([
    sql`SELECT 1 FROM shared_list_works WHERE list_id = ${list} AND work = ${work} FOR KEY SHARE`,
    sql`INSERT INTO shared_list_voters (nickname)
      SELECT ${name} WHERE ${liked}::boolean
        AND EXISTS (SELECT 1 FROM shared_list_works WHERE list_id = ${list} AND work = ${work})
        AND NOT EXISTS (SELECT 1 FROM shared_list_voters WHERE nickname = ${name})
        AND NOT EXISTS (SELECT 1 FROM shared_list_likes
          WHERE list_id = ${list} AND work = ${work} AND browser_id = ${browser})
      ON CONFLICT DO NOTHING`,
    liked ? sql`INSERT INTO shared_list_likes (list_id, work, nickname, browser_id)
      SELECT list_id, work, ${name}, ${browser} FROM shared_list_works
      WHERE list_id = ${list} AND work = ${work}
        AND EXISTS (SELECT 1 FROM shared_list_voters WHERE nickname = ${name})
      ON CONFLICT DO NOTHING` :
      sql`DELETE FROM shared_list_likes
        WHERE list_id = ${list} AND work = ${work} AND nickname = ${name}`,
    readLikes(sql),
  ]);
  if (!target.length) return {status: 404, error: "この作品はリストにありません。リストを更新してください。"};
  if (liked && !likes.some(row => row.list === list && row.work === work && row.name === name)) {
    return {status: 409, error: "このブラウザーでは別の名前でいいね済みです。元の名前で取り消してからお試しください。"};
  }
  return {likes};
}

async function parseVote(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  const raw = await request.text();
  if (raw.length > 1024) return null;
  const {list, work, name, browser, liked} = JSON.parse(raw);
  if (typeof list !== "string" || !uuid.test(list) || typeof browser !== "string" || !uuid.test(browser) ||
      typeof work !== "string" || !/^\d{1,20}$/.test(work) || typeof liked !== "boolean" || typeof name !== "string") return null;
  const nickname = name.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!nickname || [...nickname].length > 24 || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(nickname) ||
      !/[^\p{Cf}\p{Z}\p{M}]/u.test(nickname)) return null;
  return {list, work, name: nickname, browser, liked};
}

export function listLikesAPI(connect = neon, env = process.env) {
  const origin = env.SHARED_LIST_ORIGIN || "https://nbbbnbbb.github.io";
  return {async fetch(request) {
    const {method} = request;
    const headers = {
      "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": methods,
      "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
    };
    const send = (data, status = 200) => Response.json(data, {status, headers});
    if (method !== "GET" && request.headers.get("origin") !== origin) {
      return send({error: "共有リストの公開画面から操作してください。"}, 403);
    }
    if (method === "OPTIONS") return new Response(null, {status: 204, headers});
    if (method !== "GET" && method !== "PUT") return send({error: "未対応の操作です。"}, 405);
    if (new URL(request.url).search) return send({error: "URLを確認してください。"}, 400);
    const vote = method === "PUT" ? await parseVote(request).catch(() => null) : null;
    if (method === "PUT" && !vote) return send({error: "ニックネームと作品の指定を確認してください。"}, 400);
    try {
      const sql = connect(env.DATABASE_URL);
      const run = async () => vote ? change(sql, vote) : {likes: await readLikes(sql)};
      const result = await run().catch(async error => {
        if (error.code !== "42P01") throw error;
        await initialize(sql);
        return run();
      });
      return result.error ? send({error: result.error}, result.status) : send(result);
    } catch (error) {
      console.error("Shared list likes unavailable", error.code ?? error.name);
      return send({error: "いいねを取得・保存できませんでした。時間をおいて更新してください。"}, 503);
    }
  }};
}

export default listLikesAPI();
