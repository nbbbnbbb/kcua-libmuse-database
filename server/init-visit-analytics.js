import {neon} from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
const sql = neon(process.env.DATABASE_URL);
await sql.transaction([
  sql`CREATE TABLE IF NOT EXISTS visit_analytics_events (
    id uuid PRIMARY KEY,
    session_id uuid NOT NULL,
    station smallint NOT NULL CHECK (station BETWEEN 1 AND 3),
    occurred_at timestamptz NOT NULL,
    page text NOT NULL,
    kind text NOT NULL,
    details jsonb NOT NULL,
    cell jsonb
  )`,
  sql`CREATE INDEX IF NOT EXISTS visit_analytics_time_idx ON visit_analytics_events (occurred_at DESC, id DESC)`,
]);
console.log("visit_analytics_events is ready.");
