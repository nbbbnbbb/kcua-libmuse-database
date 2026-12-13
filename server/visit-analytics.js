import {createHmac, timingSafeEqual} from "node:crypto";
import {BlockList, isIP} from "node:net";

export const pages = ["timeline", "gallery", "exhibition"];
export const stations = [1, 2, 3];
export const kinds = ["view", "work", "close", "nav", "kind", "tag", "search", "images", "reset", "year", "history", "control", "scroll", "tap", "detect", "dwell"];
const controls = ["finder", "tags", "more", "motion", "fullscreen", "retry", "carousel-prev", "carousel-next",
  "imageless", "range", "history-more", "museum", "exhibit-info", "history-source"];
const categories = ["すべて", "卒業制作", "絵手本・模本", "第1期の絵手本・模本", "その他"];
const layouts = ["portrait", "landscape"];
const layers = ["page", "detail"];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const networkPattern = /^[0-9a-f]{16}$/;
const accession = /^\d{1,20}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86400000;
export const retentionDays = 90;
export const batchLimit = 40;
export const maxPayload = 32768;
export const visitSiteOrigin = "https://nbbbnbbb.github.io";
// APNIC RDAP: KCUANET-CIDR-BLK-JP, Kyoto City University of Arts.
export const defaultCampusCIDRs = "202.252.197.0/24";

export function visitCampusAccess(ranges = defaultCampusCIDRs) {
  const allow = new BlockList();
  const valid = ranges.split(",").every(range => {
    const match = /^([^/%\s]+)\/(\d{1,3})$/.exec(range.trim());
    const version = match && isIP(match[1]);
    const bits = match && Number(match[2]);
    if (!version || bits < 1 || bits > (version === 4 ? 32 : 128)) return false;
    allow.addSubnet(match[1], bits, version === 4 ? "ipv4" : "ipv6");
    return true;
  });
  return address => {
    if (!valid || !address || address.includes("%")) return false;
    const ip = address.trim();
    const version = isIP(ip);
    return Boolean(version) && allow.check(ip, version === 4 ? "ipv4" : "ipv6");
  };
}

export function validVisitDevice(value) {
  return typeof value === "string" && uuid.test(value);
}

export function visitNetworkHint(address, secret) {
  if (typeof address !== "string" || !secret || address.includes("%")) return null;
  const ip = address.trim().toLowerCase();
  const mapped = /^::ffff:([\d.]+)$/.exec(ip)?.[1];
  let prefix;
  if (isIP(ip) === 4) prefix = ip;
  else if (mapped && isIP(mapped) === 4) prefix = mapped;
  else if (isIP(ip) === 6) {
    const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    const [head, tail] = canonical.split("::");
    const leading = head ? head.split(":") : [];
    const trailing = tail ? tail.split(":") : [];
    const expanded = [...leading, ...Array(8 - leading.length - trailing.length).fill("0"), ...trailing];
    if (expanded.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
      const pair = expanded.slice(6).map(part => parseInt(part, 16));
      prefix = pair.flatMap(part => [part >> 8, part & 255]).join(".");
    } else prefix = `${expanded.slice(0, 4).join(":")}/64`;
  }
  return prefix ? createHmac("sha256", secret).update(`visit-network-v1:${prefix}`).digest("hex").slice(0, 16) : null;
}

function stationToken(station, secret) {
  return `${station}.${createHmac("sha256", secret).update(`visit-analytics-station-v1:${station}`).digest("base64url")}`;
}

export function visitStationLinks(secret) {
  const entry = `${visitSiteOrigin}/kcua-libmuse-database/visit-timeline.html`;
  return {stations: stations.map(id => ({id, url: `${entry}#year=1915&images=0&station=${stationToken(id, secret)}`})),
    removeURL: `${entry}#station=off`};
}

export function verifyStation(token, secret) {
  if (typeof secret !== "string" || !/^[\x21-\x7e]{32,256}$/.test(secret) ||
      typeof token !== "string" || !/^[1-3]\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const station = Number(token[0]);
  return timingSafeEqual(Buffer.from(token), Buffer.from(stationToken(station, secret))) ? station : null;
}

function plainText(value, length) {
  return typeof value === "string" && value.length <= length && !/[\p{Cc}\p{Cs}]/u.test(value) ? value : null;
}

function yearValue(year) {
  return year === "undated" || (Number.isInteger(year) && year >= 1 && year <= 9999);
}

function normalizeDetails(kind, details) {
  const {work, title, period, value, selected, direction, distance, seconds, area, ms, visible} = details ?? {};
  switch (kind) {
    case "work": {
      const name = plainText(title, 160);
      return typeof work === "string" && accession.test(work) && name ? {work, title: name, ...(yearValue(period) ? {period} : {})} : null;
    }
    case "close":
      return typeof work === "string" && accession.test(work) && Number.isInteger(seconds) && seconds >= 0 && seconds <= (visible === true ? 86400 : 300) ?
        {work, seconds, ...(visible === true && {visible})} : null;
    case "dwell":
      if (!Number.isInteger(ms) || ms < 1 || ms > 30000) return null;
      if (work === undefined) return {ms};
      return typeof work === "string" && accession.test(work) ? {ms, work} : null;
    case "nav": return pages.includes(value) ? {value} : null;
    case "kind": return categories.includes(value) ? {value} : null;
    case "tag": return plainText(value, 64) && typeof selected === "boolean" ? {value, selected} : null;
    case "images": return typeof selected === "boolean" ? {selected} : null;
    case "year": return yearValue(value) ? {value} : null;
    case "history": {
      const name = plainText(title, 160);
      return name && typeof selected === "boolean" ? {title: name, selected, ...(yearValue(period) ? {period} : {})} : null;
    }
    case "control":
      return controls.includes(value) ? {value, ...(typeof selected === "boolean" ? {selected} : {}), ...(yearValue(period) ? {period} : {})} : null;
    case "scroll":
      return ["up", "down", "left", "right"].includes(direction) && ["screen", "strip", "detail"].includes(area) &&
        Number.isInteger(distance) && distance >= 1 && distance <= 1000000 ?
        {direction, distance, area, ...(yearValue(period) ? {period} : {})} : null;
    default: return {};
  }
}

function normalizeCell(cell) {
  const {x, y, layer, layout, input} = cell ?? {};
  if (!Number.isInteger(x) || x < 0 || x > 11 || !Number.isInteger(y) || y < 0 || y > 7 ||
      !layers.includes(layer) || !layouts.includes(layout) || !["mouse", "touch", "pen", "pointer"].includes(input)) return null;
  return {x, y, layer, layout, input};
}

export function normalizeVisitEvents(value, now = Date.now()) {
  if (!Array.isArray(value) || !value.length || value.length > batchLimit) return null;
  return value.flatMap(event => {
    if (!event || ![event.id, event.session].every(id => typeof id === "string" && uuid.test(id)) ||
        !pages.includes(event.page) || !kinds.includes(event.kind) || !Number.isSafeInteger(event.at) ||
        event.at < now - retentionDays * dayMs || event.at > now + 10 * 60000) return [];
    const details = normalizeDetails(event.kind, event.details);
    const cell = event.kind === "dwell" ? null : normalizeCell(event.cell);
    if (!details || (event.kind === "tap" && !cell)) return [];
    return [{id: event.id, session: event.session, at: new Date(event.at).toISOString(), page: event.page, kind: event.kind, details, cell}];
  });
}

export async function storeVisitEvents(sql, {station, device, network}, events, now = Date.now()) {
  if (!events.length) return true;
  const minute = Math.floor(now / 60000);
  const limit = 600;
  const [result] = await sql`WITH expired AS (
    DELETE FROM visit_analytics_events WHERE occurred_at < now() - (${retentionDays}::int * interval '1 day')
  ), old_limits AS (
    DELETE FROM visit_analytics_ingest_limit WHERE minute < ${minute - 10}
  ), permit AS (
    INSERT INTO visit_analytics_ingest_limit (network_id, minute, events) VALUES (${network ?? "unknown"}, ${minute}, ${events.length})
    ON CONFLICT (minute, network_id) DO UPDATE SET events = visit_analytics_ingest_limit.events + EXCLUDED.events
    WHERE visit_analytics_ingest_limit.events + EXCLUDED.events <= ${limit}
    RETURNING minute
  ), saved AS (
    INSERT INTO visit_analytics_events (id, session_id, station, device_id, network_id, occurred_at, page, kind, details, cell)
    SELECT id, session, ${station}, ${device}, ${network}, at, page, kind, details, NULLIF(cell, 'null'::jsonb)
    FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb)
      AS item(id uuid, session uuid, at timestamptz, page text, kind text, details jsonb, cell jsonb)
    WHERE EXISTS (SELECT FROM permit)
    ON CONFLICT (id) DO NOTHING
  )
  SELECT EXISTS (SELECT FROM permit) AS allowed`;
  return result.allowed;
}

function utcDate(value) {
  if (!value || !datePattern.test(value)) return NaN;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export function normalizeVisitReport(params, now = Date.now()) {
  const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  const end = params.get("end") ?? today;
  const start = params.get("start") ?? new Date(utcDate(today) - 6 * dayMs).toISOString().slice(0, 10);
  const [first, last, current] = [start, end, today].map(utcDate);
  const station = params.get("station"), page = params.get("page"), kind = params.get("kind");
  const device = params.get("device"), network = params.get("network");
  const work = params.get("work"), session = params.get("session"), slot = params.get("slot"), cursor = params.get("cursor");
  const wholeSession = Boolean(session) && params.get("full") === "1";
  const sessionPage = Number(params.get("sessionPage") ?? 1);
  const layout = params.get("layout") ?? "landscape", layer = params.get("layer") ?? "page";
  const screenPage = page || params.get("screen") || "timeline", position = params.get("position");
  const [cursorAt, cursorId] = (cursor ?? "").split(",");
  const cursorTime = Date.parse(cursorAt);
  if (!Number.isFinite(first) || !Number.isFinite(last) || first > last || last > current ||
      last - first >= 31 * dayMs || current - first > retentionDays * dayMs ||
      (station && station !== "auto" && !/^[1-3]$/.test(station)) || (page && !pages.includes(page)) || (kind && !kinds.includes(kind)) ||
      (device && !validVisitDevice(device)) || (network && !networkPattern.test(network)) ||
      (work && !accession.test(work)) || (session && !uuid.test(session)) || (slot && !/^[1-7]:(?:[01]?\d|2[0-3])$/.test(slot)) ||
      !layouts.includes(layout) || !layers.includes(layer) || !pages.includes(screenPage) ||
      (position && !/^(?:[0-9]|1[01]):[0-7]$/.test(position)) ||
      !Number.isInteger(sessionPage) || sessionPage < 1 || sessionPage > 5000 ||
      (cursor && (!cursorId || !uuid.test(cursorId) || !Number.isFinite(cursorTime) || new Date(cursorTime).toISOString() !== cursorAt || cursor !== `${cursorAt},${cursorId}`))) return null;
  const [weekday, hour] = slot ? slot.split(":").map(Number) : [null, null];
  const [x, y] = position ? position.split(":").map(Number) : [null, null];
  return {start, end, station: station && station !== "auto" ? Number(station) : null, automaticOnly: station === "auto",
    device: device || null, network: network || null, page: page || null, kind: kind || null, work: work || null,
    session: session || null, wholeSession, sessionPage, weekday, hour, layout, layer, screenPage, x, y,
    cursorAt: cursor ? cursorAt : null, cursorId: cursor ? cursorId : null};
}

export async function readVisitReport(sql, filter) {
  const {start, end, station, automaticOnly, device, network, page, kind, work, session, wholeSession, sessionPage,
    weekday, hour, layout, layer, screenPage, x, y, cursorAt, cursorId} = filter;
  const chronological = Boolean(session);
  const [result] = await sql`WITH scoped AS (
    SELECT id, session_id, station, device_id, network_id, occurred_at, page, kind, details, cell,
      occurred_at AT TIME ZONE 'Asia/Tokyo' AS local_time
    FROM visit_analytics_events
    WHERE (${wholeSession}::bool OR (occurred_at >= (${start}::date::timestamp AT TIME ZONE 'Asia/Tokyo')
      AND occurred_at < ((${end}::date + 1)::timestamp AT TIME ZONE 'Asia/Tokyo')))
      AND occurred_at >= now() - (${retentionDays}::int * interval '1 day')
      AND (${station}::smallint IS NULL OR station = ${station})
      AND (NOT ${automaticOnly}::bool OR station IS NULL)
      AND (${device}::uuid IS NULL OR device_id = ${device}::uuid)
      AND (${network}::text IS NULL OR network_id = ${network})
      AND (${page}::text IS NULL OR page = ${page})
      AND (${kind}::text IS NULL OR kind = ${kind})
      AND (${work}::text IS NULL OR details->>'work' = ${work})
      AND (${session}::uuid IS NULL OR session_id = ${session})
      AND (${x}::int IS NULL OR (page = ${screenPage} AND cell->>'layout' = ${layout} AND cell->>'layer' = ${layer}
        AND (cell->>'x')::int = ${x}::int AND (cell->>'y')::int = ${y}::int))
  ), filtered AS MATERIALIZED (
    SELECT *, extract(isodow FROM local_time)::int AS weekday, extract(hour FROM local_time)::int AS hour
    FROM scoped
    WHERE (${weekday}::int IS NULL OR (extract(isodow FROM local_time) = ${weekday} AND extract(hour FROM local_time) = ${hour}::int))
  ), histogram AS (
    SELECT weekday, hour, count(*)::int AS count FROM filtered WHERE kind NOT IN ('tap', 'detect', 'dwell') GROUP BY weekday, hour
  ), station_summary AS (
    SELECT station, device_id AS device, count(DISTINCT session_id) FILTER (WHERE kind <> 'detect')::int AS sessions,
      count(*) FILTER (WHERE kind NOT IN ('tap', 'detect', 'dwell'))::int AS operations,
      min(occurred_at) AS first, max(occurred_at) AS latest FROM filtered GROUP BY station, device_id
    ORDER BY station NULLS LAST, latest DESC, device_id LIMIT 15
  ), networks AS (
    SELECT network_id AS network, count(DISTINCT COALESCE('s:' || station, device_id::text))::int AS devices,
      max(occurred_at) AS latest FROM filtered WHERE network_id IS NOT NULL GROUP BY network_id
    ORDER BY devices DESC, latest DESC, network LIMIT 8
  ), action_summary AS (
    SELECT kind, count(*)::int AS count FROM filtered WHERE kind <> 'dwell' GROUP BY kind
  ), screen AS (
    SELECT (cell->>'x')::int AS x, (cell->>'y')::int AS y, count(*)::int AS count
    FROM filtered WHERE page = ${screenPage} AND cell->>'layout' = ${layout} AND cell->>'layer' = ${layer} GROUP BY 1, 2
  ), ranked AS (
    SELECT details->>'work' AS work, (array_agg(details->>'title' ORDER BY occurred_at DESC))[1] AS title,
      count(*)::int AS count FROM filtered WHERE kind = 'work' GROUP BY 1 ORDER BY count DESC, work LIMIT 12
  ), session_matches AS (
    SELECT DISTINCT session_id FROM filtered WHERE kind <> 'detect'
  ), session_events AS MATERIALIZED (
    SELECT events.session_id, station, device_id, occurred_at, kind, page, details->>'work' AS work, details->>'title' AS title,
      CASE WHEN kind = 'dwell' THEN (details->>'ms')::int END AS ms,
      CASE WHEN kind = 'close' THEN (details->>'seconds')::int * 1000 END AS legacy_ms
    FROM visit_analytics_events events JOIN session_matches USING (session_id)
    WHERE occurred_at >= now() - (${retentionDays}::int * interval '1 day') AND kind <> 'detect'
  ), session_rollup AS MATERIALIZED (
    SELECT session_id AS session, max(station) AS station, max(device_id::text) AS device,
      min(occurred_at - COALESCE(ms, 0) * interval '1 millisecond') AS started, max(occurred_at) AS latest,
      count(*) FILTER (WHERE kind = 'work')::int AS opened,
      count(DISTINCT work) FILTER (WHERE kind = 'work' OR ms IS NOT NULL)::int AS distinct_works,
      sum(ms) AS total_ms,
      COALESCE(sum(ms) FILTER (WHERE work IS NOT NULL), 0) AS detail_ms,
      COALESCE(sum(ms) FILTER (WHERE work IS NULL AND page = 'timeline'), 0) AS timeline_ms,
      COALESCE(sum(ms) FILTER (WHERE work IS NULL AND page = 'gallery'), 0) AS gallery_ms,
      COALESCE(sum(ms) FILTER (WHERE work IS NULL AND page = 'exhibition'), 0) AS exhibition_ms,
      sum(legacy_ms) AS legacy_ms
    FROM session_events GROUP BY session_id
  ), session_rows AS (
    SELECT * FROM session_rollup ORDER BY started DESC, session DESC LIMIT 12 OFFSET ${(sessionPage - 1) * 12}
  ), session_works AS (
    SELECT work, max(title) AS title, count(*) FILTER (WHERE kind = 'work')::int AS opened,
      sum(ms) AS total_ms, sum(legacy_ms) AS legacy_ms
    FROM session_events WHERE session_id = ${session}::uuid AND work IS NOT NULL
    GROUP BY work HAVING count(*) FILTER (WHERE kind = 'work' OR ms IS NOT NULL OR legacy_ms IS NOT NULL) > 0
  ), log AS (
    SELECT id, session_id AS session, station, device_id AS device, network_id AS network, occurred_at AS at, page, kind, details, cell FROM filtered
    WHERE kind <> 'dwell' AND (${cursorAt}::timestamptz IS NULL OR CASE WHEN ${chronological}::bool
      THEN (occurred_at, id) > (${cursorAt}::timestamptz, ${cursorId}::uuid)
      ELSE (occurred_at, id) < (${cursorAt}::timestamptz, ${cursorId}::uuid) END)
    ORDER BY CASE WHEN ${chronological}::bool THEN occurred_at END, CASE WHEN ${chronological}::bool THEN id END,
      occurred_at DESC, id DESC LIMIT 101
  )
  SELECT jsonb_build_object('events', count(*) FILTER (WHERE kind <> 'dwell')::int, 'sessions', count(DISTINCT session_id) FILTER (WHERE kind <> 'detect')::int,
      'devices', count(DISTINCT COALESCE('s:' || station, device_id::text))::int,
      'views', count(*) FILTER (WHERE kind = 'view')::int,
      'works', count(*) FILTER (WHERE kind = 'work')::int,
      'operations', count(*) FILTER (WHERE kind NOT IN ('tap', 'detect', 'dwell'))::int,
      'positions', count(*) FILTER (WHERE cell IS NOT NULL)::int) AS totals,
    COALESCE((SELECT jsonb_agg(histogram) FROM histogram), '[]') AS hours,
    COALESCE((SELECT jsonb_agg(station_summary ORDER BY station NULLS LAST, latest DESC, device) FROM station_summary), '[]') AS devices,
    COALESCE((SELECT jsonb_agg(networks ORDER BY devices DESC, latest DESC, network) FROM networks), '[]') AS networks,
    COALESCE((SELECT jsonb_agg(action_summary ORDER BY count DESC, kind) FROM action_summary), '[]') AS actions,
    COALESCE((SELECT jsonb_agg(screen) FROM screen), '[]') AS grid,
    COALESCE((SELECT jsonb_agg(ranked ORDER BY count DESC, work) FROM ranked), '[]') AS works,
    (SELECT jsonb_build_object('count', count(*)::int, 'measured', count(total_ms)::int, 'average_ms', avg(total_ms),
      'detail_ms', sum(detail_ms) FILTER (WHERE total_ms IS NOT NULL), 'timeline_ms', sum(timeline_ms) FILTER (WHERE total_ms IS NOT NULL),
      'opened', COALESCE(sum(opened), 0)) FROM session_rollup) AS "sessionTotals",
    COALESCE((SELECT jsonb_agg(session_rows ORDER BY started DESC, session DESC) FROM session_rows), '[]') AS sessions,
    COALESCE((SELECT jsonb_agg(session_works ORDER BY total_ms DESC NULLS LAST, legacy_ms DESC NULLS LAST, opened DESC, work)
      FROM session_works), '[]') AS "sessionWorks",
    COALESCE((SELECT jsonb_agg(log ORDER BY CASE WHEN ${chronological}::bool THEN at END,
      CASE WHEN ${chronological}::bool THEN id END, at DESC, id DESC) FROM log), '[]') AS events FROM filtered`;
  const more = result.events.length > 100;
  const events = result.events.slice(0, 100);
  const last = events.at(-1);
  return {...result, events, next: more ? `${new Date(last.at).toISOString()},${last.id}` : null};
}
