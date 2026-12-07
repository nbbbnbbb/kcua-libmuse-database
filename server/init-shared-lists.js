import {neon} from "@neondatabase/serverless";

async function initializeSharedLists() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL を設定してください。");
  const sql = neon(process.env.DATABASE_URL);
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(27452320)`,
    sql`CREATE TABLE IF NOT EXISTS shared_lists (
      id uuid PRIMARY KEY,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
      edit_key_hash text NOT NULL CHECK (length(edit_key_hash) = 64),
      created_at timestamptz NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS shared_list_works (
      list_id uuid NOT NULL REFERENCES shared_lists(id) ON DELETE CASCADE,
      work text NOT NULL CHECK (work ~ '^[0-9]{1,20}$'),
      position bigint GENERATED ALWAYS AS IDENTITY,
      PRIMARY KEY (list_id, work)
    )`,
  ]);
  console.log("Neon の共有リスト用テーブルを確認しました。");
}

initializeSharedLists().catch((error) => {
  console.error(`共有リスト用テーブルを準備できませんでした。 (${error.code ?? error.name})`);
  process.exitCode = 1;
});
