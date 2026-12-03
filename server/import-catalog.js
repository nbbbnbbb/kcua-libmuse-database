import {readFile} from "node:fs/promises";
import {neon} from "@neondatabase/serverless";

async function importCatalog(file) {
  if (!file || !process.env.DATABASE_URL) {
    throw new Error("公開データのファイルと DATABASE_URL を指定してください。");
  }
  const {revision, manifest, sections} = JSON.parse(await readFile(file, "utf8"));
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
    ...Object.entries(sections).flatMap(([section, chunks]) => chunks.map((works, part) =>
      sql`INSERT INTO catalog_parts VALUES (${revision}, ${section}, ${part}, ${JSON.stringify(works)}::jsonb)
        ON CONFLICT (revision, section, part) DO NOTHING`
    )),
    sql`DELETE FROM catalog_parts
      WHERE revision <> ${revision} AND revision <> (SELECT revision FROM catalog_manifest WHERE active)`,
    sql`INSERT INTO catalog_manifest (revision, document) VALUES (${revision}, ${JSON.stringify(manifest)}::jsonb)
      ON CONFLICT (active) DO UPDATE SET revision = excluded.revision, document = excluded.document`,
  ]);
  console.log(`Neon に ${manifest.catalog.count + manifest.quarantine.count} 件を反映しました。`);
}

importCatalog(process.argv[2]).catch((error) => {
  console.error(`目録を取り込めませんでした。${error.code ? ` (${error.code})` : ""}`);
  process.exitCode = 1;
});
