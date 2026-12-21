"""Serve the KCUA study database on this computer."""

from artist_repairs import restore_artist
import argparse
from collections import Counter
from contextlib import contextmanager
from functools import partial
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import threading
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen
from uuid import uuid4
import webbrowser

from catalog_tags import catalog_tags


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
CATALOG = DATA / "catalog.sqlite3"
REVIEW = DATA / "research.sqlite3"
STATIC = {
    "/": ROOT / "web" / "index.html",
    "/index.html": ROOT / "web" / "index.html",
    "/favicon.png": ROOT / "web" / "favicon.png",
    "/style.css": ROOT / "web" / "style.css",
    "/app.js": ROOT / "web" / "app.js",
    "/artwork-crop.js": ROOT / "web" / "artwork-crop.js",
    "/artwork-crop.css": ROOT / "web" / "artwork-crop.css",
    "/gallery-display.js": ROOT / "web" / "gallery-display.js",
    "/gallery-defaults-cloud.js": ROOT / "web" / "gallery-defaults-cloud.js",
    "/network.js": ROOT / "web" / "network.js",
    "/chronology.js": ROOT / "web" / "chronology.js",
    "/chronology-settings.js": ROOT / "web" / "chronology-settings.js",
    "/timeline.js": ROOT / "web" / "timeline.js",
    "/lists.js": ROOT / "web" / "lists.js",
    "/list-likes.js": ROOT / "web" / "list-likes.js",
    "/list-export.js": ROOT / "web" / "list-export.js",
    "/exhibition.css": ROOT / "web" / "exhibition.css",
    "/exhibition.js": ROOT / "web" / "exhibition.js",
    "/wall-elevation-export.js": ROOT / "web" / "wall-elevation-export.js",
    "/exhibition-history.js": ROOT / "web" / "exhibition-history.js",
    "/exhibition-history.json": ROOT / "web" / "exhibition-history.json",
    "/exhibition-2026-keichouen-phase-1.json": ROOT / "web" / "exhibition-2026-keichouen-phase-1.json",
    "/visit.html": ROOT / "web" / "visit.html",
    "/visit.htm": ROOT / "web" / "visit.htm",
    "/visit.css": ROOT / "web" / "visit.css",
    "/visit.js": ROOT / "web" / "visit.js",
    "/visit-shared.js": ROOT / "web" / "visit-shared.js",
    "/visit-filters.js": ROOT / "web" / "visit-filters.js",
    "/visit-idle-reload.js": ROOT / "web" / "visit-idle-reload.js",
    "/visit-config.js": ROOT / "web" / "visit-config.js",
    "/visit-admin.html": ROOT / "web" / "visit-admin.html",
    "/visit-config.json": ROOT / "web" / "visit-config.json",
    "/visit-timeline.html": ROOT / "web" / "visit-timeline.html",
    "/visit-timeline.css": ROOT / "web" / "visit-timeline.css",
    "/visit-timeline.js": ROOT / "web" / "visit-timeline.js",
    "/visit-exhibition.html": ROOT / "web" / "visit-exhibition.html",
    "/visit-exhibition.js": ROOT / "web" / "visit-exhibition.js",
    "/view-history.js": ROOT / "web" / "view-history.js",
}
IMAGE_PATH = re.compile(r"/images/([a-f0-9]{64}\.(?:jpg|png|gif|webp))")
MUSEUM_IMAGE = re.compile(r"https://libmuse\.kcua\.ac\.jp/muse/cgi-bin/opac/(\d+)\.(?:jpe?g|png|gif|webp)", re.I)
NOTE_PATH = re.compile(r"/api/notes/(\d+)")
RELATION_PATH = re.compile(r"/api/relations/(\d+)")
LIST_PATH = re.compile(r"/api/lists/([0-9a-f-]{36})(?:/works/([0-9]+))?")
RELATION_TYPES = ("模写・原本", "師弟・指導", "構図・モチーフ", "技法・画材", "同時代・同課程", "その他")
RELATION_STATUS = ("仮説", "資料で確認")
GRADUATION_SCOPES = frozenset({"A", "B", "C", "D"})


@contextmanager
def open_db(*args, **kwargs):
    db = sqlite3.connect(*args, **kwargs)
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


@contextmanager
def research_db():
    with open_db(REVIEW, timeout=20) as db:
        db.execute("PRAGMA foreign_keys=ON")
        yield db


def catalog_db():
    return open_db(CATALOG.as_uri() + "?mode=ro", uri=True, timeout=20)


def initialize():
    with research_db() as db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS notes (
                work TEXT PRIMARY KEY, shortlisted INTEGER NOT NULL,
                tags TEXT NOT NULL, note TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY, value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS relations (
                id INTEGER PRIMARY KEY, origin TEXT NOT NULL, target TEXT NOT NULL,
                kind TEXT NOT NULL, status TEXT NOT NULL, evidence TEXT NOT NULL,
                UNIQUE (origin, target, kind)
            );
            CREATE TABLE IF NOT EXISTS saved_lists (
                id TEXT NOT NULL UNIQUE, name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS saved_list_works (
                list_id TEXT NOT NULL REFERENCES saved_lists(id) ON DELETE CASCADE,
                work TEXT NOT NULL, UNIQUE (list_id, work)
            );
        """)


def read_catalog(*, quarantined=False, public=False, embed_ids=frozenset()):
    failure_file = DATA / "image-errors.txt"
    failures = {}
    if failure_file.is_file():
        for line in failure_file.read_text(encoding="utf-8").splitlines():
            url, _, error = line.partition(": ")
            if "HTTP Error 404" in error:
                failures[url] = "公開元で画像が見つかりません（404）"
            elif "公開元の代替画像" in error:
                failures[url] = "公開元の代替画像"
            else:
                failures[url] = "公開画像の保存に失敗"
    with catalog_db() as db:
        metadata = dict(db.execute("SELECT key, value FROM metadata"))
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        local = ({row["id"]: row for row in db.execute("SELECT * FROM local_images")}
                 if not public and "local_images" in tables else {})
        margins = ({file: json.loads(bounds) for file, bounds in db.execute("SELECT file, bounds FROM image_bounds")}
                   if "image_bounds" in tables else {})
        join = """
            SELECT works.document, images.file, images.width, images.height
            FROM works LEFT JOIN images ON images.url = json_extract(works.document, '$.image_url')
            ORDER BY works.rowid
        """
        rows = []
        scope_counts = Counter()
        quarantine_count = 0
        for row in db.execute(join):
            work = restore_artist(json.loads(row["document"]))
            scopes = work["scopes"]
            is_quarantined = ("east" not in scopes and "recovered" not in scopes
                              and not GRADUATION_SCOPES.isdisjoint(scopes))
            quarantine_count += is_quarantined
            if is_quarantined != quarantined:
                continue
            scope_counts.update(scopes)
            work["catalog_tags"] = catalog_tags(work)
            reference = work["image_url"]
            if reference and Path(urlsplit(reference).path).stem != work["id"]:
                work.update(image_url="", other_image_url=reference, image_status="別資料・代表画像の参照")
            if public:
                reference = work.pop("image_url")
                match = MUSEUM_IMAGE.fullmatch(reference)
                if reference in failures:
                    work["image_status"] = failures[reference]
                if match and match[1] == work["id"] and row["file"]:
                    work["image_url"] = reference
                    work["pixels"] = [row["width"], row["height"]]
                    if work["id"] in embed_ids:
                        work["image"] = reference
                        if bounds := margins.get(row["file"]):
                            work["image_bounds"] = bounds
                rows.append(work)
                continue
            downloaded = row if work["image_url"] else None
            available = local.get(work["id"], downloaded)
            if available and available["file"] and not (DATA / "images" / available["file"]).is_file():
                available = downloaded
            if available and available["file"] and (DATA / "images" / available["file"]).is_file():
                work.update(image="/images/" + available["file"], pixels=[available["width"], available["height"]])
                if "credit" in available.keys():
                    work["image_credit"] = available["credit"]
                if bounds := margins.get(available["file"]):
                    work["image_bounds"] = bounds
            elif work["image_url"] in failures:
                work["image_status"] = failures[work["image_url"]]
            rows.append(work)
    return {
        "updated": metadata.get("updated"),
        "scopes": dict(scope_counts),
        "quarantine_count": quarantine_count,
        "works": rows,
    }


def read_review():
    with research_db() as db:
        notes = {row["work"]: {
            "shortlisted": bool(row["shortlisted"]), "tags": json.loads(row["tags"]), "note": row["note"]
        } for row in db.execute("SELECT * FROM notes")}
        compare = db.execute("SELECT value FROM settings WHERE key = 'compare'").fetchone()
        relations = [dict(row) for row in db.execute("SELECT * FROM relations ORDER BY id DESC")]
        lists = read_lists(db)
    return {"notes": notes, "compare": json.loads(compare[0]) if compare else [],
            "relations": relations, "lists": lists}


def read_lists(db):
    lists = {}
    for row in db.execute("""
        SELECT saved_lists.id, saved_lists.name, saved_list_works.work
        FROM saved_lists LEFT JOIN saved_list_works ON saved_list_works.list_id = saved_lists.id
        ORDER BY saved_lists.rowid, saved_list_works.rowid
    """):
        item = lists.setdefault(row["id"], {"id": row["id"], "name": row["name"], "works": []})
        if row["work"] is not None:
            item["works"].append(row["work"])
    return list(lists.values())


def list_name(body):
    name = body.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
        raise ValueError("リスト名を1〜100文字で入力してください。")
    return name.strip()


def add_list_work(db, list_id, work):
    db.execute("INSERT INTO saved_list_works VALUES (?, ?) ON CONFLICT (list_id, work) DO NOTHING",
               (list_id, work))


def create_list(body):
    name, work = list_name(body), body.get("work")
    if work is not None:
        validate_work(work)
    list_id = str(uuid4())
    with research_db() as db:
        db.execute("INSERT INTO saved_lists VALUES (?, ?)", (list_id, name))
        if work is not None:
            add_list_work(db, list_id, work)
        return {"id": list_id, "lists": read_lists(db)}


def change_list(method, list_id, work, body):
    name = list_name(body) if method == "PUT" and work is None else None
    if method == "PUT" and work is not None:
        validate_work(work)
    with research_db() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM saved_lists WHERE id = ?", (list_id,)).fetchone() is None:
            raise ValueError("リストが見つかりません。")
        if name is not None:
            db.execute("UPDATE saved_lists SET name = ? WHERE id = ?", (name, list_id))
        elif method == "PUT":
            add_list_work(db, list_id, work)
        elif work is not None:
            db.execute("DELETE FROM saved_list_works WHERE list_id = ? AND work = ?", (list_id, work))
        else:
            db.execute("DELETE FROM saved_lists WHERE id = ?", (list_id,))
        return {"id": list_id, "lists": read_lists(db)}


def validate_work(work):
    if not isinstance(work, str) or not work.isascii() or not work.isdecimal():
        raise ValueError("資料番号を確認してください。")
    with catalog_db() as db:
        if db.execute("SELECT 1 FROM works WHERE id = ?", (work,)).fetchone() is None:
            raise ValueError("資料が見つかりません。")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


class StudyHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        if len(args) > 1 and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)

    def local_host(self):
        return self.headers.get("Host", "").split(":", 1)[0] in ("127.0.0.1", "localhost")

    def reply(self, payload, status=200, content_type="application/json; charset=utf-8", compress=False):
        compressed = compress and "gzip" in self.headers.get("Accept-Encoding", "")
        if compressed:
            payload = gzip.compress(payload, compresslevel=4)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-KCUA-Catalog", "study")
        if compress:
            self.send_header("Vary", "Accept-Encoding")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        self.wfile.write(payload)

    def json_reply(self, value, status=200, compress=False):
        self.reply(encode(value), status=status, compress=compress)

    def send_image(self, file):
        path = DATA / "images" / file
        if not path.is_file():
            return self.send_error(404)
        etag = '"' + path.stem + '"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.end_headers()
            return
        with path.open("rb") as image:
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(file)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(path.stat().st_size))
            self.send_header("Cache-Control", "private, max-age=31536000, immutable")
            self.send_header("ETag", etag)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            shutil.copyfileobj(image, self.wfile)

    def do_GET(self):
        if not self.local_host():
            return self.send_error(403)
        path = urlsplit(self.path).path
        try:
            if path in STATIC:
                file = STATIC[path]
                content_type = mimetypes.guess_type(file)[0]
                if not content_type.startswith("image/"):
                    content_type += "; charset=utf-8"
                self.reply(file.read_bytes(), content_type=content_type, compress=True)
            elif image := IMAGE_PATH.fullmatch(path):
                self.send_image(image[1])
            elif path == "/api/catalog":
                self.json_reply(read_catalog(), compress=True)
            elif path == "/api/quarantine":
                self.json_reply(read_catalog(quarantined=True), compress=True)
            elif path == "/api/review":
                self.json_reply(read_review(), compress=True)
            elif path == "/api/lists":
                with research_db() as db:
                    self.json_reply({"lists": read_lists(db)}, compress=True)
            elif path == "/api/review/export":
                payload = json.dumps(read_review(), ensure_ascii=False, indent=2).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="kcua-research.json"')
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            else:
                self.send_error(404)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except (OSError, sqlite3.Error) as error:
            self.log_error("%s", error)
            self.json_reply({"error": "ローカルデータを読み込めませんでした。"}, 503)

    def read_body(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("JSON を送信してください。")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 65536:
            raise ValueError("送信されたデータの長さを確認してください。")
        body = json.loads(self.rfile.read(length))
        if not isinstance(body, dict):
            raise ValueError("送信されたデータの形式を確認してください。")
        return body

    def mutate(self):
        origin = self.headers.get("Origin")
        if not self.local_host() or (origin and origin != f"http://{self.headers['Host']}"):
            return self.send_error(403)
        path = urlsplit(self.path).path
        try:
            if self.command == "PUT" and (match := NOTE_PATH.fullmatch(path)):
                work = match[1]
                validate_work(work)
                data = self.read_body()
                tags = data.get("tags", [])
                note = data.get("note", "")
                flag = data.get("shortlisted", False)
                if (not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags)
                        or not isinstance(note, str) or not isinstance(flag, bool)):
                    raise ValueError("メモの形式を確認してください。")
                tags = list(dict.fromkeys(tag.strip() for tag in tags if tag.strip()))
                with research_db() as db:
                    if flag or note or tags:
                        db.execute("INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?)",
                                   (work, flag, json.dumps(tags, ensure_ascii=False), note))
                    else:
                        db.execute("DELETE FROM notes WHERE work = ?", (work,))
                self.json_reply({"shortlisted": flag, "tags": tags, "note": note})
            elif self.command == "PUT" and path == "/api/compare":
                order = self.read_body().get("order")
                if not isinstance(order, list):
                    raise ValueError("比較順を確認してください。")
                for work in order:
                    validate_work(work)
                order = list(dict.fromkeys(order))
                with research_db() as db:
                    db.execute("INSERT OR REPLACE INTO settings VALUES ('compare', ?)", (json.dumps(order),))
                self.json_reply({"order": order})
            elif self.command == "POST" and path == "/api/relations":
                data = self.read_body()
                work, target, kind, status, evidence = (data.get(key) for key in
                                                        ("origin", "target", "kind", "status", "evidence"))
                validate_work(work)
                validate_work(target)
                if work == target:
                    raise ValueError("異なる2件の資料を選んでください。")
                if kind not in RELATION_TYPES or status not in RELATION_STATUS or not isinstance(evidence, str):
                    raise ValueError("関係の種類と根拠を確認してください。")
                if status == "資料で確認" and not evidence.strip():
                    raise ValueError("確認に使った資料や記述を入力してください。")
                with research_db() as db:
                    db.execute("""
                        INSERT INTO relations (origin, target, kind, status, evidence) VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT (origin, target, kind) DO UPDATE SET status = excluded.status,
                            evidence = excluded.evidence
                    """, (work, target, kind, status, evidence))
                    relation = db.execute("SELECT * FROM relations WHERE origin=? AND target=? AND kind=?",
                                          (work, target, kind)).fetchone()
                self.json_reply(dict(relation))
            elif self.command == "DELETE" and (match := RELATION_PATH.fullmatch(path)):
                with research_db() as db:
                    db.execute("DELETE FROM relations WHERE id = ?", (match[1],))
                self.json_reply({"deleted": int(match[1])})
            elif self.command == "POST" and path == "/api/lists":
                self.json_reply(create_list(self.read_body()), compress=True)
            elif self.command in ("PUT", "DELETE") and (match := LIST_PATH.fullmatch(path)):
                body = self.read_body() if self.command == "PUT" and match[2] is None else None
                self.json_reply(change_list(self.command, match[1], match[2], body), compress=True)
            else:
                self.send_error(404)
        except ValueError as error:
            self.json_reply({"error": str(error)}, 400)
        except sqlite3.Error as error:
            self.log_error("%s", error)
            self.json_reply({"error": "保存できませんでした。"}, 503)

    do_PUT = mutate
    do_POST = mutate
    do_DELETE = mutate


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = not hasattr(socket, "SO_EXCLUSIVEADDRUSE")

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    if not CATALOG.is_file():
        parser.exit(1, "Run python import_catalog.py first.\n")
    initialize()
    try:
        server = LocalServer(("127.0.0.1", args.port), StudyHandler)
    except OSError:
        # Reopen this app if the launcher is clicked while it is already running.
        existing = f"http://127.0.0.1:{args.port}/"
        if args.open:
            try:
                with urlopen(existing, timeout=2) as response:
                    if response.headers.get("X-KCUA-Catalog") == "study":
                        webbrowser.open(existing)
                        return
            except (URLError, OSError):
                pass
        raise
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Local: {url}", flush=True)
        if args.open:
            threading.Thread(target=partial(webbrowser.open, url), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
