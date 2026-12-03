import {createHash} from "node:crypto";
import {openAsBlob} from "node:fs";
import {readFile} from "node:fs/promises";
import {neon} from "@neondatabase/serverless";
import {list, put} from "@vercel/blob";
import {imageFilename, readImageRange} from "./image-range.js";

async function uploadArchive(file, archive, sections) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!file || !token || !/^[a-f0-9]{64}$/.test(archive.sha256)) {
    throw new Error("画像ZIPと保存先の設定を確認してください。");
  }
  const assets = new Set(Object.values(sections).flat(2)
    .map((work) => work.image?.match(/^\/api\/image\?file=(.+)$/)?.[1]).filter(Boolean));
  const blob = await openAsBlob(file, {type: "application/zip"});
  if (!archive.files.length || assets.size !== archive.files.length || archive.files.some(({filename, byte_offset, byte_length}) =>
    !assets.delete(filename) || !imageFilename.test(filename) || !Number.isSafeInteger(byte_offset) || byte_offset < 0 ||
    !Number.isSafeInteger(byte_length) || byte_length <= 0 || byte_offset + byte_length > blob.size)) {
    throw new Error("目録と画像ZIPの索引が一致しません。");
  }
  const hash = createHash("sha256");
  for await (const block of blob.stream()) hash.update(block);
  if (hash.digest("hex") !== archive.sha256) throw new Error("目録と画像ZIPの照合値が一致しません。");

  const pathname = `catalog-images/${archive.sha256}.zip`;
  const {blobs} = await list({prefix: pathname, limit: 1, token});
  const stored = blobs.find((item) => item.pathname === pathname);
  if (stored && stored.size !== blob.size) throw new Error("保存先の画像ZIPの容量が一致しません。");
  const saved = stored ?? await put(pathname, blob, {access: "private", token, multipart: true, addRandomSuffix: false});
  for (const entry of [archive.files[0], archive.files.at(-1)]) {
    const response = await readImageRange({...entry, archive_url: saved.url}, token);
    if (createHash("sha256").update(Buffer.from(await response.arrayBuffer())).digest("hex") !== entry.filename.split(".")[0]) {
      throw new Error("保存先の画像の照合値が一致しません。");
    }
  }
  console.log(`Vercel Blob の画像ZIPを確認しました（${archive.files.length} 件）。`);
  return saved.url;
}

async function importCatalog(file, archiveFile, mode) {
  if (!file || (mode && mode !== "--upload-only")) throw new Error("公開データのファイルを指定してください。");
  const {revision, manifest, sections, image_archive} = JSON.parse(await readFile(file, "utf8"));
  if (Boolean(image_archive) !== Boolean(archiveFile) || (mode && !archiveFile)) {
    throw new Error("画像ZIPは対応する目録JSONと一緒に指定してください。");
  }
  const archiveURL = image_archive ? await uploadArchive(archiveFile, image_archive, sections) : null;
  if (mode === "--upload-only") return;
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL を設定してください。");

  const sql = neon(process.env.DATABASE_URL);
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(27452319)`,
    sql`CREATE TABLE IF NOT EXISTS catalog_manifest (
      active boolean PRIMARY KEY DEFAULT true CHECK (active),
      revision text NOT NULL,
      document jsonb NOT NULL
    )`,
    sql`CREATE TABLE IF NOT EXISTS catalog_parts (
      revision text NOT NULL,
      section text NOT NULL,
      part integer NOT NULL,
      document jsonb NOT NULL,
      PRIMARY KEY (revision, section, part)
    )`,
    sql`CREATE TABLE IF NOT EXISTS catalog_images (
      revision text NOT NULL,
      filename text NOT NULL,
      archive_url text NOT NULL,
      byte_offset bigint NOT NULL,
      byte_length integer NOT NULL,
      PRIMARY KEY (revision, filename)
    )`,
    sql`CREATE INDEX IF NOT EXISTS catalog_images_filename_idx ON catalog_images (filename)`,
    ...Object.entries(sections).flatMap(([section, chunks]) => chunks.map((works, part) =>
      sql`INSERT INTO catalog_parts VALUES (${revision}, ${section}, ${part}, ${JSON.stringify(works)}::jsonb)
        ON CONFLICT (revision, section, part) DO NOTHING`
    )),
    ...(archiveURL ? [sql`INSERT INTO catalog_images
      SELECT ${revision}, file.filename, ${archiveURL}, file.byte_offset, file.byte_length
      FROM jsonb_to_recordset(${JSON.stringify(image_archive.files)}::jsonb)
        AS file(filename text, byte_offset bigint, byte_length integer)
      ON CONFLICT (revision, filename) DO NOTHING`] : []),
    sql`DELETE FROM catalog_parts
      WHERE revision <> ${revision} AND revision <> (SELECT revision FROM catalog_manifest WHERE active)
        AND ${revision} <> (SELECT revision FROM catalog_manifest WHERE active)`,
    sql`DELETE FROM catalog_images
      WHERE revision <> ${revision} AND revision <> (SELECT revision FROM catalog_manifest WHERE active)
        AND ${revision} <> (SELECT revision FROM catalog_manifest WHERE active)`,
    sql`INSERT INTO catalog_manifest (revision, document) VALUES (${revision}, ${JSON.stringify(manifest)}::jsonb)
      ON CONFLICT (active) DO UPDATE SET revision = excluded.revision, document = excluded.document`,
  ]);
  console.log(`Neon に ${manifest.catalog.count + manifest.quarantine.count} 件を反映しました。`);
}

importCatalog(...process.argv.slice(2)).catch((error) => {
  console.error(`目録を取り込めませんでした。 (${error.code ?? error.name})`);
  process.exitCode = 1;
});
