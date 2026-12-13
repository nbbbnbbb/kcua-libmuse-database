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
  sql`CREATE INDEX IF NOT EXISTS visit_analytics_session_idx ON visit_analytics_events (session_id, occurred_at)`,
  sql`ALTER TABLE visit_analytics_events
    ALTER COLUMN station DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS device_id uuid,
    ADD COLUMN IF NOT EXISTS network_id text`,
  sql`CREATE TABLE IF NOT EXISTS visit_analytics_ingest_limit (
    network_id text NOT NULL,
    minute bigint NOT NULL,
    events integer NOT NULL,
    PRIMARY KEY (minute, network_id)
  )`,
]);
console.log("visit_analytics_events is ready.");
