import {neon} from "@neondatabase/serverless";
try {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL missing");
  const sql = neon(process.env.DATABASE_URL);
  await sql`CREATE TABLE IF NOT EXISTS public_exhibition_designs (
    id uuid PRIMARY KEY, document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
    edit_key_hash text NOT NULL CHECK (length(edit_key_hash) = 64), updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  console.log("展示案の共有テーブルを確認しました。");
} catch (error) {
  console.error("展示案の共有テーブルを準備できませんでした。", error.code ?? error.name);
  process.exitCode = 1;
}
