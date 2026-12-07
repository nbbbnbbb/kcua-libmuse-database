import {neon} from "@neondatabase/serverless";

const museumImage = /^https:\/\/libmuse\.kcua\.ac\.jp\/muse\/cgi-bin\/opac\/([0-9]+\.(?:jpe?g|png|gif|webp))$/i;

function reply(value, status = 200, cache = "no-store") {
  return Response.json(value, {status, headers: {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
  }});
}

async function downloadImage(work) {
  const match = museumImage.exec(work?.image ?? "");
  if (!match || work.image !== work.image_url || match[1].split(".")[0] !== work.id) {
    return reply({error: "保存できる公開画像が見つかりません。"}, 404);
  }
  try {
    const upstream = await fetch(work.image, {redirect: "error", signal: AbortSignal.timeout(30_000)});
    const type = upstream.headers.get("Content-Type")?.split(";", 1)[0];
    if (!upstream.ok || !upstream.body || !/^image\/(jpeg|png|gif|webp)$/i.test(type ?? "")) {
      await upstream.body?.cancel();
      return reply({error: "資料館の画像を取得できませんでした。"}, 502);
    }
    return new Response(upstream.body, {headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${match[1]}"`,
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
    }});
  } catch {
    return reply({error: "資料館の画像を取得できませんでした。"}, 502);
  }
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
    const download = query.get("download");
    const manifest = query.size === 0;
    if (!manifest && (query.size !== (download === null ? 3 : 4) || !["catalog", "quarantine"].includes(section)
        || !/^(0|[1-9][0-9]{0,3})$/.test(part) || !/^[a-f0-9]{64}$/.test(revision)
        || (download !== null && !/^[0-9]{1,20}$/.test(download)))) {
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
        WHERE revision = ${revision} AND section = ${section} AND part = ${Number(part)}
          AND (${download === null} OR revision = (SELECT revision FROM catalog_manifest WHERE active))`;
      if (!chunk) return reply({error: "目録が更新されました。再読み込みしてください。"}, 404);
      if (download !== null) {
        const work = chunk.document.find((item) => item.id === download);
        if (work?.image?.startsWith("/api/image?file=")) {
          const target = new URL(work.image, request.url);
          target.searchParams.set("download", work.id);
          return new Response(null, {status: 302, headers: {Location: target.href, "Cache-Control": "no-store"}});
        }
        return downloadImage(work);
      }
      const works = chunk.document.map((work) => work.image?.startsWith("/api/image?file=")
        ? {...work, image: new URL(work.image, request.url).href}
        : work);
      return reply(works, 200, "public, max-age=86400, immutable");
    } catch (error) {
      console.error("Catalog database read failed", error.code ?? error.name);
      return reply({error: "目録を読み込めませんでした。少し時間をおいて再読み込みしてください。"}, 503);
    }
  },
};
