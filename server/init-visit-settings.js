import {neon} from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
const sql=neon(process.env.DATABASE_URL);
await sql`CREATE TABLE IF NOT EXISTS visit_public_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  settings jsonb NOT NULL,
  revision integer NOT NULL CHECK (revision > 0)
)`;
console.log("visit_public_settings is ready.");
await sql`CREATE TABLE IF NOT EXISTS visit_admin_login_limit (
  id integer PRIMARY KEY CHECK (id = 1),
  window_id integer NOT NULL,
  attempts integer NOT NULL
)`;
console.log("visit_admin_login_limit is ready.");
