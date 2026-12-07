import {neon} from "@neondatabase/serverless";
import {imageFilename, readImageRange} from "../image-range.js";

const contentTypes = {jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp"};

function error(status, message) {
  return Response.json({error: message}, {status, headers: {"Cache-Control": "no-store"}});
}

export default {
  async fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      const response = error(405, "画像の取得には GET または HEAD を使ってください。");
      response.headers.set("Allow", "GET, HEAD");
      return response;
    }
    const query = new URL(request.url).searchParams;
    const filename = query.get("file") ?? "";
    const extension = filename.match(imageFilename)?.[1];
    const download = query.get("download");
    if (!extension || query.size !== (download === null ? 1 : 2)
        || (download !== null && !/^[0-9]{1,20}$/.test(download))) {
      return error(400, "画像の指定を確認してください。");
    }
    try {
      const sql = neon(process.env.DATABASE_URL);
      const [image] = await sql`SELECT image.archive_url, image.byte_offset, image.byte_length
        FROM catalog_images image
        CROSS JOIN catalog_manifest manifest
        WHERE image.filename = ${filename} AND manifest.active
        ORDER BY (image.revision = manifest.revision) DESC LIMIT 1`;
      if (!image) return error(404, "画像が見つかりません。");
      const headers = {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=86400, s-maxage=604800",
        "Content-Type": contentTypes[extension],
        "Content-Length": String(image.byte_length),
        "X-Content-Type-Options": "nosniff",
      };
      if (download !== null) headers["Content-Disposition"] = `attachment; filename="${download}.${extension}"`;
      if (request.method === "HEAD") return new Response(null, {headers});
      const upstream = await readImageRange(image, process.env.BLOB_READ_WRITE_TOKEN);
      return new Response(upstream.body, {headers});
    } catch (failure) {
      console.error("Catalog image unavailable", failure.code ?? failure.name);
      return error(503, "画像を取得できませんでした。少し時間をおいて再読み込みしてください。");
    }
  },
};
