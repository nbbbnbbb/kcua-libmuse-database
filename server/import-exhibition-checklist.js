import {deepStrictEqual} from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import {neon} from "@neondatabase/serverless";

const [checklistPath, option, sqlitePath] = process.argv.slice(2);
if (!checklistPath || (option !== undefined && (option !== "--sqlite" || !sqlitePath)) || process.argv.length > 5) {
  throw new Error("Usage: node import-exhibition-checklist.js CHECKLIST.json [--sqlite CATALOG.sqlite3]");
}

const checklist = JSON.parse(readFileSync(checklistPath, "utf8"));
const {id, title, phase, date, end, source, works} = checklist;
const hasText = (value) => typeof value === "string" && Boolean(value.trim());
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
    ![title, phase, source].every(hasText) ||
    !isDate(date) || !isDate(end) || end < date || !Array.isArray(works) || !works.length ||
    !works.every((work) => [work.wall, work.title].every(hasText) &&
      typeof work.id === "string" && /^\d{1,20}$/.test(work.id) &&
      [work.artist, work.year, work.form].every((value) => typeof value === "string"))) {
  throw new Error("Invalid exhibition checklist metadata or artwork row.");
}
const accessions = [...new Set(works.map((work) => work.id))];
const document = JSON.stringify(checklist);

function checkAccessions(rows) {
  const found = new Set(rows.map((row) => row.id));
  const missing = accessions.filter((accession) => !found.has(accession));
  if (missing.length) throw new Error("Accessions absent from the catalog: " + missing.join(", "));
}

if (sqlitePath) {
  if (!existsSync(sqlitePath)) throw new Error("The requested SQLite catalog does not exist.");
  const {DatabaseSync} = await import("node:sqlite");
  const db = new DatabaseSync(sqlitePath);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    db.exec("BEGIN IMMEDIATE");
    checkAccessions(db.prepare("SELECT id FROM works WHERE id IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(accessions)));
    db.exec("CREATE TABLE IF NOT EXISTS exhibition_checklists (id TEXT PRIMARY KEY, document TEXT NOT NULL)");
    db.prepare(`INSERT INTO exhibition_checklists (id, document) VALUES (?, ?)
      ON CONFLICT (id) DO UPDATE SET document = excluded.document`).run(id, document);
    const stored = db.prepare("SELECT document FROM exhibition_checklists WHERE id = ?").get(id);
    deepStrictEqual(JSON.parse(stored.document), checklist);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
} else {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const sql = neon(process.env.DATABASE_URL);
  checkAccessions(await sql`SELECT DISTINCT work->>'id' AS id
    FROM catalog_parts AS part CROSS JOIN LATERAL jsonb_array_elements(part.document) AS work
    WHERE part.revision = (SELECT revision FROM catalog_manifest WHERE active)
      AND part.section = 'catalog' AND work->>'id' = ANY(${accessions}::text[])`);
  const [, [stored]] = await sql.transaction([
    sql`CREATE TABLE IF NOT EXISTS exhibition_checklists (id text PRIMARY KEY, document jsonb NOT NULL)`,
    sql`INSERT INTO exhibition_checklists (id, document) VALUES (${id}, ${document}::jsonb)
      ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document RETURNING document`,
  ]);
  deepStrictEqual(stored.document, checklist);
}
console.log(`${id}: ${works.length} checklist rows, ${accessions.length} catalog works`);
