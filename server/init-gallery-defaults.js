import {neon} from "@neondatabase/serverless";

try {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL を設定してください。");
  const sql = neon(process.env.DATABASE_URL);
  await sql`CREATE TABLE IF NOT EXISTS gallery_public_defaults (
    id smallint PRIMARY KEY CHECK (id = 1),
    settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
    revision integer NOT NULL CHECK (revision >= 1),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  console.log("公開版の既定設定用テーブルを確認しました。");
} catch (error) {
  console.error("公開版の既定設定用テーブルを準備できませんでした。", error.code ?? error.name);
  process.exitCode = 1;
}
