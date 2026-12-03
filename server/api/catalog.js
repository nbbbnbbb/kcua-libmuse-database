import {neon} from "@neondatabase/serverless";

function reply(value, status = 200, cache = "no-store") {
  return Response.json(value, {status, headers: {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
  }});
}

export default {
  async fetch(request) {
    if (request.method !== "GET") {
      const response = reply({error: "目録の取得には GET を使ってください。"}, 405);
      response.headers.set("Allow", "GET");
      return response;
    }
    const query = new URL(request.url).searchParams;
    const section = query.get("section") ?? "";
    const part = query.get("part") ?? "";
    const revision = query.get("revision") ?? "";
    const manifest = query.size === 0;
    if (!manifest && (query.size !== 3 || !["catalog", "quarantine"].includes(section)
        || !/^(0|[1-9][0-9]{0,3})$/.test(part) || !/^[a-f0-9]{64}$/.test(revision))) {
      return reply({error: "目録の指定を確認してください。"}, 400);
    }
    try {
      const sql = neon(process.env.DATABASE_URL);
      if (manifest) {
        const [edition] = await sql`SELECT revision, document FROM catalog_manifest WHERE active`;
        if (edition) {
          return reply({revision: edition.revision, ...edition.document}, 200, "public, max-age=60, s-maxage=300");
        }
        return reply({error: "目録の公開準備中です。"}, 503);
      }
      const [chunk] = await sql`SELECT document FROM catalog_parts
        WHERE revision = ${revision} AND section = ${section} AND part = ${Number(part)}`;
      return chunk ? reply(chunk.document, 200, "public, max-age=86400, immutable")
        : reply({error: "目録が更新されました。再読み込みしてください。"}, 404);
    } catch (error) {
      console.error("Catalog database read failed", error.code ?? error.name);
      return reply({error: "目録を読み込めませんでした。少し時間をおいて再読み込みしてください。"}, 503);
    }
  },
};
