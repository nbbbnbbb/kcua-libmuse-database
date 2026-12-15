"""Copy the public catalogue and its published images into the local study database."""

from artist_repairs import restore_artist
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
import hashlib
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
import re
import sqlite3
import threading
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import quote_plus, urljoin, urlsplit
from urllib.request import Request, urlopen

from PIL import Image, ImageChops


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
HOST = "https://libmuse.kcua.ac.jp"
SEARCH = HOST + "/muse/cgi-bin/database/moopac.cgi"
SCOPES = {
    "A": ("卒業制作", "卒業作品（美工図案科）", "keys45=A"),
    "B": ("卒業制作", "卒業作品（美工絵画科）", "keys45=B"),
    "C": ("卒業制作", "卒業作品（絵専美専）", "keys45=C"),
    "D": ("卒業制作", "卒業修了作品（美大芸大）", "keys45=D"),
    "E": ("絵手本", "絵手本（運筆用）", "keys45=E"),
    "F": ("絵手本", "絵手本（応用画用）", "keys45=F"),
    "H": ("模本", "模写手本（実習用）", "keys45=H"),
    "copy": ("模本", "属性「模本」", "keys3=" + quote_plus("模本")),
}
SUPPLEMENTS = {
    "G": ("参考資料", "教育用参考資料（日本・東洋画）", "keys45=G&keys46=A1"),
    "I": ("参考資料", "田能村直入旧蔵資料", "keys45=I"),
    "J": ("参考資料", "田村宗立旧蔵仏画粉本", "keys45=J"),
    "K": ("参考資料", "土佐派絵画資料", "keys45=K"),
    "N": ("参考資料", "望月家絵画資料", "keys45=N"),
    "east": ("日本・東洋画", "カテゴリ「日本・東洋画」", "keys46=A1"),
}
LABELS = {
    "作者": "artist", "名称": "title", "備考": "remark", "材質": "material",
    "技法": "technique", "形態(員数)": "form", "制作年": "date_label",
    "資料番号": "number", "受入": "acquisition", "法量(cm)": "size_label",
}
IMAGE_NAME = re.compile(r"/muse/cgi-bin/opac/[\w-]+\.(?:jpg|jpeg|png|gif|webp)", re.I)
FORMATS = {"JPEG": "jpg", "PNG": "png", "GIF": "gif", "WEBP": "webp"}
MARGIN_INDEX_VERSION = "2"
# Source files nophoto.jpg and nocopyright.jpg, even if returned under another filename.
PLACEHOLDER_DIGESTS = {
    "001b4572765664d79e789f22665f8b7f196f9d258f26f998f77935ed66c562bd",
    "954b5e18ff025a3b20080380901a6df39610698e6bedc919544948fbe0845725",
}
REQUEST_LOCK = threading.Lock()
NEXT_REQUEST = 0.0


def museum_request(url):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "libmuse.kcua.ac.jp":
        raise ValueError(f"Unexpected source URL: {url}")
    global NEXT_REQUEST
    for attempt in range(3):
        with REQUEST_LOCK:
            delay = NEXT_REQUEST - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            NEXT_REQUEST = time.monotonic() + 0.24
        try:
            request = Request(url, headers={"User-Agent": "KCUA Collection Study (local research catalog)"})
            with urlopen(request, timeout=16) as response:
                if urlsplit(response.geturl()).netloc != parsed.netloc:
                    raise ValueError(f"Unexpected redirect: {response.geturl()}")
                return response.read(32 * 1024 * 1024 + 1)
        except HTTPError as error:
            if error.code in (403, 404, 410) or attempt == 2:
                raise
            retry_after = error.headers.get("Retry-After", "")
            if error.code in (429, 503):
                with REQUEST_LOCK:
                    NEXT_REQUEST = max(NEXT_REQUEST, time.monotonic() + (
                        int(retry_after) if retry_after.isdigit() else 4 * (attempt + 1)
                    ))
        except (URLError, OSError):
            if attempt == 2:
                raise
        time.sleep(1.5 * (attempt + 1))


class SearchPage(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.items = []
        self.counts = []
        self.links = {}
        self.capture = None
        self.text = []
        self.item = None
        self.label = None
        self.div_depth = 0
        self.href = ""
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "div":
            if self.item is not None:
                self.div_depth += 1
            elif "collection-item" in classes:
                self.item = {}
                self.div_depth = 1
        if self.item is not None and tag == "img":
            self.item["published_image"] = attrs.get("src", "")
        if tag in ("th", "td") and self.item is not None or tag == "span" and "look-red" in classes:
            self.capture, self.text = tag, []
        if tag == "a" and "data=" in attrs.get("href", ""):
            self.capture, self.text = tag, []
            self.href = attrs["href"]
        if tag == "br" and self.capture:
            self.text.append(" ")

    def handle_endtag(self, tag):
        if tag == self.capture:
            value = " ".join("".join(self.text).split())
            if tag == "th":
                self.label = LABELS.get(value)
            elif tag == "td":
                if self.label and self.item is not None:
                    self.item[self.label] = value
                self.label = None
            elif tag == "span" and value.replace(",", "").isdigit():
                self.counts.append(int(value.replace(",", "")))
            elif tag == "a":
                self.links[value] = self.href
            self.capture = None
        if tag == "div" and self.item is not None:
            self.div_depth -= 1
            if self.div_depth == 0:
                self.items.append(self.item)
                self.item = None
                self.label = None

    def handle_data(self, value):
        if self.capture:
            self.text.append(value)


ERA_OFFSETS = {"明治": 1867, "大正": 1911, "昭和": 1925, "平成": 1988, "令和": 2018}
ERA_LIMITS = {"明治": 1912, "大正": 1926, "昭和": 1989, "平成": 2019}
ERA_PATTERN = "|".join(ERA_OFFSETS)
YEAR_PATTERN = r"(?:1[0-9]{3}|20[0-9]{2})"


def year_fields(label):
    label = unicodedata.normalize("NFKC", label).translate(str.maketrans("〜~―‐−–—", "-------"))
    explicit_range = re.search(rf"(?<!\d)({YEAR_PATTERN})\s*-\s*(\d{{1,4}})(?!\d)", label)
    if explicit_range:
        start, suffix = explicit_range.groups()
        start = int(start)
        magnitude = 10 ** len(suffix)
        end = int(suffix) + (start // magnitude) * magnitude
        if len(suffix) < 4 and end < start:
            end += magnitude
        if start < end <= 2099:
            return start, end, "範囲"
    years = [int(year) for year in re.findall(rf"(?<!\d){YEAR_PATTERN}(?!\d)", label)]
    if not years and (era_range := re.search(
            rf"({ERA_PATTERN})\s*(元|\d{{1,2}})\s*年?\s*-\s*({ERA_PATTERN})?\s*(元|\d{{1,2}})\s*年", label)):
        era, start, end_era, end = era_range.groups()
        years = [ERA_OFFSETS[era] + (1 if start == "元" else int(start)),
                 ERA_OFFSETS[end_era or era] + (1 if end == "元" else int(end))]
    if not years:
        eras = re.findall(rf"({ERA_PATTERN})\s*(元|\d{{1,2}})\s*年", label)
        years = [ERA_OFFSETS[era] + (1 if year == "元" else int(year)) for era, year in eras]
    if years:
        return min(years), max(years), (
            "範囲" if min(years) != max(years) else
            "頃" if re.search(r"頃|ごろ|[?]|[cC]\.\s*\d|推定|か", label) else "年"
        )
    century = re.search(r"(?<!\d)(?:(\d{1,2})\s*-\s*)?(\d{1,2})\s*(?:世紀|(?:st|nd|rd|th)?\s+century)", label, re.I)
    era = re.match(rf"^({ERA_PATTERN})時代", label)
    era_bounds = (ERA_OFFSETS[era[1]] + 1, ERA_LIMITS[era[1]]) if era and era[1] in ERA_LIMITS else None
    if century:
        first = int(century[1] or century[2])
        last = int(century[2])
        if 1 <= first <= last <= 21:
            start, end = (first - 1) * 100 + 1, last * 100
            if era_bounds and max(start, era_bounds[0]) < min(end, era_bounds[1]):
                start, end = max(start, era_bounds[0]), min(end, era_bounds[1])
            return start, end, "世紀"
    if era_bounds:
        return *era_bounds, "時代"
    return None, None, "年代未特定"


def dimensions(label):
    label = unicodedata.normalize("NFKC", label)
    values = {}
    for axis in ("H", "W"):
        tokens = re.findall(rf"\b{axis}\s*[:：]?\s*(\d+(?:\.\d+)?)\s*cm\b", label, re.I)
        if len(tokens) != 1 or float(tokens[0]) <= 0:
            return None, None
        values[axis] = float(tokens[0])
    return values["H"], values["W"]


def verify_image_reference(record):
    url = record["image_url"]
    if url and Path(urlsplit(url).path).stem != record["id"]:
        record.update(image_url="", other_image_url=url, image_status="別資料・代表画像の参照")
    return record


def normalize(item, scope, source_url):
    missing = [key for key in ("number", "title", "published_image") if key not in item]
    if missing:
        raise ValueError(f"Unrecognized item at {source_url}: {missing}")
    match = re.fullmatch(r"(\d+)(?:\s*\[\s*(.*?)\s*\])?", item.pop("number"))
    if not match:
        raise ValueError(f"Unrecognized accession number at {source_url}")
    number, attribute = match.groups()
    original = urljoin(HOST, item.pop("published_image"))
    parsed = urlsplit(original)
    placeholder = Path(parsed.path).stem.lower()
    image_status = {"nophoto": "画像未公開", "nocopyright": "画像非表示", ".jpg": "画像未公開"}.get(placeholder)
    if image_status:
        original = ""
    elif parsed.netloc != "libmuse.kcua.ac.jp" or not IMAGE_NAME.fullmatch(parsed.path):
        raise ValueError(f"Unrecognized image path: {original}")
    first_year, last_year, year_kind = year_fields(item.get("date_label", ""))
    height, width = dimensions(item.get("size_label", ""))
    return verify_image_reference({
        **item, "id": number, "attribute": attribute or "", "scopes": [scope],
        "source_url": source_url, "image_url": original,
        "image_status": image_status or "公開画像あり", "first_year": first_year,
        "last_year": last_year, "year_kind": year_kind, "height": height, "width": width,
    })


def collect(selection, records, counts):
    for scope, (_, label, query) in selection.items():
        url = f"{SEARCH}?{query}&word=0&print=100"
        seen_pages = set()
        accession = set()
        expected = None
        while url:
            if url in seen_pages:
                raise RuntimeError(f"Repeated results page: {url}")
            seen_pages.add(url)
            html = museum_request(url)
            try:
                decoded = html.decode("utf-8")
            except UnicodeDecodeError:
                decoded = html.decode("utf-8", errors="replace")
                print(f"公開ページの文字コードに不整合: {decoded.count(chr(0xfffd))} 文字を置換 ({url})", flush=True)
            page = SearchPage(decoded)
            if len(page.counts) < 2:
                raise RuntimeError(f"Missing result count: {url}")
            if expected is None:
                expected = page.counts[1]
            if expected != page.counts[1]:
                raise RuntimeError(f"Result count changed: {url}")
            for item in page.items:
                record = normalize(item, scope, url)
                accession_id = record["id"]
                if accession_id in accession:
                    raise RuntimeError(f"Repeated number in {scope}: {accession_id}")
                accession.add(accession_id)
                if accession_id in records:
                    current = records[accession_id]
                    if scope not in current["scopes"]:
                        current["scopes"].append(scope)
                    if record["image_url"] and not current["image_url"]:
                        current.update(image_url=record["image_url"], image_status=record["image_status"])
                        current.pop("other_image_url", None)
                else:
                    records[accession_id] = record
            next_page = page.links.get("次のページを見る")
            url = urljoin(url, next_page) if next_page else ""
        if len(accession) != expected:
            raise RuntimeError(f"{label}: expected {expected}, got {len(accession)}")
        counts[scope] = expected
        print(f"{label}: {expected:,} 件（{len(seen_pages)}ページ）", flush=True)
    return records, counts


def connect():
    return sqlite3.connect(DATA / "catalog.sqlite3", timeout=20)


def store_catalog(records, counts):
    with closing(connect()) as db, db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS works (
                id TEXT PRIMARY KEY, document TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS images (
                url TEXT PRIMARY KEY, file TEXT NOT NULL, width INTEGER NOT NULL,
                height INTEGER NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS metadata (
                key TEXT PRIMARY KEY, value TEXT NOT NULL
            );
        """)
        db.execute("DELETE FROM works")
        db.executemany("INSERT INTO works VALUES (?, ?)", (
            (key, json.dumps(restore_artist(value), ensure_ascii=False)) for key, value in records.items()
        ))
        db.executemany("INSERT OR REPLACE INTO metadata VALUES (?, ?)", (
            ("updated", datetime.now().astimezone().isoformat(timespec="seconds")),
            ("scope_counts", json.dumps(counts)),
        ))


def save_file(content):
    checksum = hashlib.sha256(content).hexdigest()
    if checksum in PLACEHOLDER_DIGESTS:
        raise ValueError("公開元の代替画像")
    with Image.open(BytesIO(content)) as image:
        width, height = image.size
        extension = FORMATS[image.format]
        image.verify()
    file = f"{checksum}.{extension}"
    path = DATA / "images" / file
    if not path.is_file():
        part = path.with_suffix(path.suffix + f".{threading.get_ident()}.part")
        part.write_bytes(content)
        part.replace(path)
    return file, width, height, len(content), checksum


def download_one(url):
    content = museum_request(url)
    if len(content) > 32 * 1024 * 1024:
        raise ValueError("Image exceeds 32 MiB")
    return (url, *save_file(content))


def load_image(url):
    try:
        return download_one(url), None
    except (OSError, ValueError, KeyError) as error:
        return None, f"{url}: {error}"


def download_images(skip_prior_missing=False, only_ids=None):
    (DATA / "images").mkdir(exist_ok=True)
    failure_file = DATA / "image-errors.txt"
    with closing(connect()) as db, db:
        records = [json.loads(row[0]) for row in db.execute("SELECT document FROM works")]
        known = {url for url, file, size in db.execute("SELECT url, file, bytes FROM images")
                 if (DATA / "images" / file).is_file() and (DATA / "images" / file).stat().st_size == size}
        urls = list(dict.fromkeys(
            r["image_url"] for r in records if r["image_url"] and r["image_url"] not in known
            and (only_ids is None or r["id"] in only_ids)
        ))
        failures = []
        if failure_file.is_file():
            previous = {line.partition(": ")[0]: line for line in failure_file.read_text(encoding="utf-8").splitlines()}
            if only_ids is not None:
                selected_urls = set(urls)
                failures.extend(line for url, line in previous.items() if url not in selected_urls)
            if skip_prior_missing:
                missing = {url for url, line in previous.items() if "HTTP Error 404" in line}
                failures.extend(previous[url] for url in urls if url in missing)
                urls = [url for url in urls if url not in missing]
        retained = len(failures)
        print(f"公開画像の保存: {len(urls):,} ファイル、既存 {len(known):,}", flush=True)
        with ThreadPoolExecutor(max_workers=4) as pool:
            for index, (row, error) in enumerate(pool.map(load_image, urls), 1):
                if row:
                    db.execute("INSERT OR REPLACE INTO images VALUES (?, ?, ?, ?, ?, ?)", row)
                if error:
                    failures.append(error)
                    print(error, flush=True)
                if index % 20 == 0 or index == len(urls):
                    db.commit()
                if index % 100 == 0 or index == len(urls):
                    print(f"{index:,} / {len(urls):,} 処理済み、失敗 {len(failures):,}", flush=True)
        failure_file.write_text("\n".join(failures), encoding="utf-8")
        return len(failures) - retained


def content_extent(projection):
    density = list(projection.getdata())
    length = len(density)
    # Require two adjacent lines with visible content so isolated dust does not set the crop.
    edges = [index for index in range(length - 1) if min(density[index:index + 2]) >= 2]
    if not edges or edges[-1] + 2 - edges[0] < max(5, length * 0.03):
        return None
    start, end = edges[0], edges[-1] + 2
    minimum_band = max(4, round(length * 0.01))
    return (start - 2 if start >= minimum_band else 0,
            end + 2 if length - end >= minimum_band else length)


def margins(path):
    with Image.open(path) as image:
        if getattr(image, "is_animated", False) or image.getexif().get(274, 1) != 1:
            return None
        width, height = image.size
        if "A" in image.getbands() or "transparency" in image.info:
            rgba = image.convert("RGBA")
            sample = Image.new("RGB", image.size, "white")
            sample.paste(rgba, mask=rgba.getchannel("A"))
        else:
            sample = image.convert("RGB")
        sample.thumbnail((800, 800), Image.Resampling.BOX)

    red, green, blue = sample.split()
    darkest = ImageChops.darker(ImageChops.darker(red, green), blue)
    mask = darkest.point(lambda value: 255 if value < 246 else 0)
    sample_width, sample_height = sample.size
    horizontal = content_extent(mask.resize((sample_width, 1), Image.Resampling.BOX))
    vertical = content_extent(mask.resize((1, sample_height), Image.Resampling.BOX))
    if not horizontal or not vertical:
        return None
    left, right = horizontal
    top, bottom = vertical
    if (left, top, right, bottom) == (0, 0, sample_width, sample_height):
        return None
    return [round(left * width / sample_width), round(top * height / sample_height),
            round(right * width / sample_width), round(bottom * height / sample_height)]


def add_local_images(directory, credit):
    directory = directory.resolve(strict=True)
    images = [path for path in sorted(directory.iterdir())
              if path.is_file() and path.suffix.lower().lstrip(".") in {*FORMATS.values(), "jpeg"}]
    if not images:
        raise ValueError("資料番号をファイル名にしたJPEG、PNG、WebP、GIFを指定してください。")
    (DATA / "images").mkdir(exist_ok=True)
    with closing(connect()) as db, db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS local_images (
                id TEXT PRIMARY KEY, file TEXT NOT NULL, width INTEGER NOT NULL,
                height INTEGER NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, credit TEXT NOT NULL
            )
        """)
        works = {row[0] for row in db.execute("SELECT id FROM works")}
        ids = [path.stem for path in images]
        if len(ids) != len(set(ids)):
            raise ValueError("同じ資料番号のファイルが複数あります。")
        if unknown := set(ids) - works:
            raise ValueError(f"目録に該当する資料番号がありません: {', '.join(sorted(unknown))}")
        rows = [(path.stem, *save_file(path.read_bytes()), credit.strip() or "ローカルから追加") for path in images]
        db.executemany("INSERT OR REPLACE INTO local_images VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
    print(f"ローカル画像を登録: {len(images):,} ファイル", flush=True)


def index_margins():
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS image_bounds (file TEXT PRIMARY KEY, bounds TEXT NOT NULL)")
        version = db.execute("SELECT value FROM metadata WHERE key = 'margin_index_version'").fetchone()
        refresh = version != (MARGIN_INDEX_VERSION,)
        table_names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        query = "SELECT file FROM images"
        if "local_images" in table_names:
            query += " UNION SELECT file FROM local_images"
        indexed = set() if refresh else {row[0] for row in db.execute("SELECT file FROM image_bounds")}
        files = [row[0] for row in db.execute(query)
                 if row[0] not in indexed and (DATA / "images" / row[0]).is_file()]
        with ThreadPoolExecutor(max_workers=4) as pool:
            paths = [DATA / "images" / file for file in files]
            rows = [(file, json.dumps(bounds)) for file, bounds in zip(files, pool.map(margins, paths))]
        if refresh:
            db.execute("DELETE FROM image_bounds")
            db.execute("INSERT OR REPLACE INTO metadata VALUES ('margin_index_version', ?)", (MARGIN_INDEX_VERSION,))
        db.executemany("INSERT INTO image_bounds VALUES (?, ?)", rows)
    print(f"表示用の余白を調査: {len(files):,} ファイル", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--images-only", action="store_true", help="保存済みの目録から画像だけを追加・再試行")
    modes.add_argument("--catalog-only", action="store_true", help="画像を取得せず目録だけを更新")
    modes.add_argument("--supplements", action="store_true", help="既存の目録に日本・東洋画と関連資料を追加")
    modes.add_argument("--index-margins", action="store_true", help="保存済み画像の余白だけを調査")
    modes.add_argument("--local-images", type=Path, help="資料番号をファイル名にした画像が入ったフォルダ")
    parser.add_argument("--image-accessions", type=Path, help="--images-only の対象資料番号（1行1件）")
    parser.add_argument("--credit", default="ローカルから追加", help="追加画像の出典")
    args = parser.parse_args()
    accessions = None
    if args.image_accessions:
        if not args.images_only:
            parser.error("--image-accessions には --images-only を指定してください。")
        lines = args.image_accessions.read_text(encoding="utf-8-sig").splitlines()
        accessions = {line.split("#", 1)[0].strip() for line in lines} - {""}
        if not accessions or any(not re.fullmatch(r"[0-9]+", key) for key in accessions):
            parser.error("資料番号を1行に1件記入してください。")
    DATA.mkdir(exist_ok=True)
    if args.index_margins or args.local_images:
        if args.local_images:
            add_local_images(args.local_images, args.credit)
        index_margins()
        return 0
    if not args.images_only:
        records, counts = {}, {}
        if args.supplements:
            with closing(connect()) as db:
                records = {key: verify_image_reference(json.loads(document)) for key, document in
                           db.execute("SELECT id, document FROM works")}
                counts = json.loads(db.execute("SELECT value FROM metadata WHERE key='scope_counts'").fetchone()[0])
        before = len(records)
        selection = SUPPLEMENTS if args.supplements else SCOPES | SUPPLEMENTS
        records, counts = collect(selection, records, counts)
        if not args.supplements and (DATA / "catalog.sqlite3").is_file():
            with closing(connect()) as db:
                for key, document in db.execute("""
                    SELECT id, document FROM works WHERE json_type(document, '$.coverage_reason') IS NOT NULL
                """):
                    prior = json.loads(document)
                    if key in records:
                        prior["scopes"] = list(dict.fromkeys(records[key]["scopes"] + prior["scopes"]))
                    records[key] = prior
        store_catalog(records, counts)
        print(f"資料番号で統合: {len(records):,} 件（追加 {len(records) - before:,} 件）", flush=True)
    if not args.catalog_only:
        failures = download_images(skip_prior_missing=args.supplements, only_ids=accessions)
        index_margins()
        return 1 if failures else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
