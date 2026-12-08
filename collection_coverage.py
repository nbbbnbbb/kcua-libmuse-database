"""Reconcile the museum's full public inventory with the study catalog."""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlencode, urljoin

from app import GRADUATION_SCOPES
from import_catalog import DATA, SCOPES, SEARCH, SUPPLEMENTS, SearchPage, connect, museum_request, normalize


SNAPSHOT = DATA / "museum-inventory.json"
REPORT = DATA / "collection-coverage-review.json"
DECISIONS = Path(__file__).with_name("collection_coverage_decisions.tsv")
RECOVERED = "recovered"
FULL_QUERY = {"IDv001": "000000000000", "IDn001": "not"}
SCOPE_QUERIES = {
    "east": SUPPLEMENTS["east"][2], "G": "keys45=G",
    "L": "keys45=L", "M": "keys45=M", "O": "keys45=O",
}
CATEGORIES = {
    "A2": "西洋画", "A3": "素描", "B": "版画", "C": "写真", "D": "映像", "E": "彫塑",
    "F1": "陶磁", "F2": "漆工・木竹工", "F3": "染織", "F4": "人形", "F5": "諸工芸",
    "G": "意匠", "H": "墨跡", "I": "拓本", "J": "典籍", "K": "文書", "Z": "自然科学",
}
EAST_TECHNIQUE = re.compile(r"墨[画畫彩絵繪]|水墨|膠彩|岩彩|墨色画|日本画")
EAST_SUBJECT = re.compile(
    r"十牛[図圖]|山水[図圖画畫]|花鳥[図圖画畫]|花卉[図圖画畫]|草虫[図圖画畫]|風俗[図圖]|"
    r"[仏佛]画|絵因果経|大和[絵繪]|やまと絵|南[画畫]|文人[画畫]|漢[画畫]|唐[画畫]|中国[画畫]|"
    r"朝鮮[画畫]|民画|浮世[絵繪]|錦[絵繪]|肉筆浮世|狩野派|琳派|円山四条派|"
    r"絵巻|繪巻|[絵繪]馬|[絵繪]師|[絵繪]入|[絵繪]尽|画譜|畫譜|[絵繪]手本|"
    r"粉本|骨描|仏伝[図圖]|縁起絵|浄土[図圖]|浄土変|曼[荼陀]羅|来迎[図圖]|涅槃[図圖]|"
    r"法隆寺.{0,10}(?:金堂|壁画)|高松塚.{0,10}壁画|敦煌.{0,10}壁画|"
    r"[屏屛]風[絵繪]|襖[絵繪]|障壁[画畫]|[紙絹]本[著着]彩|絹本淡彩|日本[画畫](?!家|壇|科|研究室)"
)
WORK_ON_ART = re.compile(
    r"模本|摸本|模写|摸写|臨模|臨写|複製|レプリカ|縮図|縮圖|原図|原圖|摺[物刷]|"
    r"素描|写生|寫生|スケッチ|下[絵繪図圖]|習作|手控|図稿|図様|図[案譜]|画[稿帖冊]"
)
PAINTING_FORMAT = re.compile(r"^[軸幅]|掛[軸幅]|画[冊帖集]|巻子|屏風|まくり|扇面|団扇面|色紙|襖")
PAINTING_MEDIUM = re.compile(r"和紙|画仙紙|奉書|絹本|[紙絹].{0,4}墨|岩絵具|顔料|墨[･・/ ]")
LATIN_OR_UNKNOWN = re.compile(r"不詳|不明|[A-Za-z]|^[-ー―?· ・]*$")
STRONG_OTHER_MEDIUM = re.compile(
    r"油彩|油絵|油画|彫刻|塑造|書跡|拓本|墨拓|蒔絵|螺鈿|乾漆|染織|陶器|磁器|陶磁|焼成|"
    r"型染|蝋染|刺[繍繡]|彩織|染色|ラムダプリント|ゼラチンシルバー"
)
DOCUMENT_TITLE = re.compile(
    r"書状|手紙|手帖|便箋|日記|履歴|譲状|切符|領収|領收|領証|証明書|新聞|展覧会.{0,5}(?:案内|チラシ|ポスター)|"
    r"卒業証書|目録|カタログ|作品集|年譜|資料集|履修|時間割|出席簿|名簿|賞状|免状|辞令|"
    r"辞典|教科書|図書館|展覧会開催|案内状|招待状|入場券|文字|帖仕立|表具裂"
)
OTHER_TITLE = re.compile(
    r"^書[「(]|^書$|碑銘|墨跡|墨蹟|写経|古文書|^塗[盆箱]|茶[碗壺杓釜]|"
    r"花瓶|火鉢|瓦[当當]|金具|印[章鑑]|硯箱|陶印|面型|石膏型|参考品|断片|玩具"
)
PAINTING_RECORD = re.compile(
    r"名古屋城.{0,4}障壁画|法隆寺金堂.{0,6}壁画|名作(?:障壁画|襖絵)|"
    r"永徳筆大覚寺襖絵|山楽筆天球院襖絵|青蓮院[藏蔵]襖絵|守屋家蔵李唐筆四季山水|"
    r"ヒンズー教(?:ラマ教)?壁画美術|ラマ教壁画美術|敦煌.{0,10}壁画|"
    r"美術工芸学校毛筆画コロタイプ手本|栖鳳習画帖"
)
OTHER_COURSE_OR_COLLECTION = re.compile(
    r"図案科|デザイン(?:専攻|資料|科)|版画(?:専攻|研究室)|PRINTLAB|Experimental\s+Printmaking|"
    r"染色制作資料|ニューギニア民族資料|京都市立芸術大学旧学舎写真",
    re.I,
)
OTHER_OBJECT = re.compile(r"^立体|^人形|^標本")
SUPPORT_DRAWING = re.compile(r"建築図|建築平面|図面|配置図|技術図|実測図|古城跡図|陶磁器|玩具図案")
OTHER_PAINTING_ARTISTS = frozenset({
    "足立源一郎", "川端彌之助", "川端弥之助", "高林和作", "今井憲一", "猪飼俊一", "鹿子木孟郎", "真野岩夫",
    "来野月乙", "小合友之助", "富本憲吉", "安田謙", "市川正三", "吉原英雄", "西村進", "加藤正二郎",
    "上野リチ", "堀口豊太", "伊砂利彦", "ドイツベルリン市美術工芸学校",
})
# Corroborated by the museum's exhibitions and artists' profiles, independent of A1 counts.
EAST_STUDY_ARTISTS = frozenset({
    "猪田青以", "清水朱敬", "増田慶子", "西山英雄", "伊藤柏台", "奥村厚一", "猪原大華", "千種掃雲",
    "石崎光瑤", "岡本神草", "榊原紫峰", "田中苔石", "廣本進", "森守明", "神坂雪佳",
})
SOURCE_REPAIRS = {
    "129240723000": {
        "fragment": "ザクロ実・露草・綿・フキノ台・芦",
        "scope": "category:A3",
        "fields": {
            "title": "タンポポ・花ザクロ・ガンピ／ザクロ実・露草・綿・フキノ台・芦",
            "remark": "石崎光瑤絵画資料", "material": "和紙/鉛筆･顔料", "technique": "鉛筆描･膠彩",
            "form": "冊子(1冊)", "date_label": "大正－昭和時代(20th century)",
            "acquisition": "寄付:1987/08/05", "size_label": "H 30.2cm × W 22.5cm",
        },
    },
    "145780001000": {
        "fragment": "厳島平家納経表装模写 第1号",
        "scope": "east",
        "fields": {
            "title": "厳島平家納経表装模写 第1号", "artist": "作者不詳",
            "material": "和紙/墨・顔料", "technique": "膠彩", "form": "台紙貼表紙付(1枚)",
            "date_label": "昭和時代", "size_label": "H 48.1cm × W 33cm",
        },
    },
}


def search_url(**fields):
    return f"{SEARCH}?{urlencode(fields)}&word=0&print=100"


def fetch_rows(query, *, full=False):
    url = f"{SEARCH}?{query}&word=0&print=100"
    visited = set()
    rows = []
    counts = None
    while url:
        if url in visited:
            raise ValueError(f"同じ検索ページが繰り返されました。{url}")
        visited.add(url)
        page = SearchPage(museum_request(url).decode("utf-8", errors="replace"))
        if len(page.counts) < 2 or (counts and page.counts[:2] != counts):
            raise ValueError(f"検索件数を照合できません。{url}")
        counts = page.counts[:2]
        if full and counts[0] != counts[1]:
            raise ValueError(f"全件検索の件数が一致しません。{counts}")
        rows.extend(page.items)
        link = page.links.get("次のページを見る")
        url = urljoin(url, link) if link else ""
        if len(visited) % 50 == 0:
            print(f"{query}: {len(rows):,} / {counts[1]:,} 件", flush=True)
    if len(rows) != counts[1]:
        raise ValueError(f"件数が一致しません。{query}: {len(rows):,} / {counts[1]:,}")
    print(f"{query}: {len(rows):,} 件確認", flush=True)
    return counts[0], rows


def accession(row):
    number = row.get("number", "").split(" [", 1)[0].strip()
    return number if number.isascii() and number.isdecimal() else None


def snapshot(destination):
    queries = {
        "all": urlencode(FULL_QUERY),
        **SCOPE_QUERIES,
        **{key: fields[2] for key, fields in SCOPES.items()},
        **{key: fields[2] for key, fields in SUPPLEMENTS.items() if key not in {"east", "G"}},
        **{f"category:{key}": f"keys46={key}" for key in CATEGORIES},
    }
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {key: pool.submit(fetch_rows, query, full=key == "all") for key, query in queries.items()}
        total, rows = jobs.pop("all").result()
        memberships = {}
        for key, job in jobs.items():
            source_total, results = job.result()
            if source_total != total:
                raise ValueError(f"取得中に資料館の全件数が変わりました。{key}: {source_total} / {total}")
            memberships[key] = sorted({number for row in results if (number := accession(row))})
    temporary = destination.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        json.dump({"count": total, "rows": rows, "memberships": memberships}, stream, ensure_ascii=False)
    temporary.replace(destination)


def text_field(work, key):
    return unicodedata.normalize("NFKC", work.get(key, ""))


def author_key(work):
    artist = text_field(work, "artist")
    return re.sub(r"[\s・･,，、]", "", artist)


def classify(work, memberships, east_authors, other_authors, parent_title):
    title, remark, technique, material, form = (
        text_field(work, key) for key in ("title", "remark", "technique", "material", "form")
    )
    if "east" in memberships:
        return "include", "資料館カテゴリ「日本・東洋画」"
    if memberships.intersection({"E", "F", "H", "I", "J", "K", "N"}):
        return "include", "資料館の絵画・絵画教育コレクション"
    if record := PAINTING_RECORD.search(" ".join((title, remark, parent_title))):
        return "include", f"絵画を記録した資料「{record[0]}」"
    if re.search(r"日本画(?:専攻|科).{0,10}(?:卒業|修了)|(?:卒業|修了).{0,12}日本画", remark):
        return "include", "備考に日本画課程の卒業・修了作品と明記"
    east_term = EAST_SUBJECT.search(title) or EAST_SUBJECT.search(remark)
    east_technique = EAST_TECHNIQUE.search(technique)
    secondary = WORK_ON_ART.search(title) or work["attribute"] in {"模本", "複製"}
    is_study = "category:A3" in memberships or secondary
    conventional_support = PAINTING_FORMAT.search(form) or PAINTING_MEDIUM.search(material)
    painting_source = bool(east_term or east_technique)
    other_technique = STRONG_OTHER_MEDIUM.search(technique)
    artist = author_key(work)
    known_east_artist = artist in EAST_STUDY_ARTISTS or (
        east_authors[artist] >= 2 and east_authors[artist] > 3 * other_authors[artist]
    )
    conflicting_category = memberships.intersection(
        {"category:A2", "category:C", "category:E", "category:G", "category:H", "category:I", "category:J", "category:K", "L"}
    )
    if OTHER_OBJECT.search(form):
        return "outside", "形態が立体・人形等"
    if SUPPORT_DRAWING.search(title) and not east_term:
        return "outside", "絵画を主対象にしない図面"
    if OTHER_COURSE_OR_COLLECTION.search(" ".join((remark, parent_title))) and not east_term:
        return "outside", "備考・親資料からデザイン・版画・染織等と判断"
    if artist in OTHER_PAINTING_ARTISTS and not east_term and not (east_technique and "category:A3" in memberships):
        return "outside", "作者・技法と資料群から他分野の制作資料と判断"
    if artist == "富本憲吉" and "O" in memberships and not east_term:
        return "outside", "陶芸・意匠の制作資料"
    if (DOCUMENT_TITLE.search(title) or OTHER_TITLE.search(title)) and not (painting_source or is_study):
        return "outside", "題名から文書・工芸等と判断"
    if "category:B" in memberships and not (east_term or east_technique):
        if re.search(r"版画|図版|図譜|複製|画集|コロタイプ|多色木版|木版", f"{title} {technique}") and (
                work["attribute"] == "複製" or known_east_artist or re.search(r"国宝写真|絵画資料|旧蔵", f"{title} {remark}")):
            return "review", "絵画の複製・図版の可能性がある版画・印刷資料"
        return "outside", "版画の記録に日本・東洋絵画との直接の関係が見当たらない"
    if "category:J" in memberships and (east_technique or east_term) and re.search(
            r"粉本|摸本|模本|模写|本邦風俗図|天井装飾図|日月図", f"{title} {remark} {parent_title}"):
        return "include", "絵画教育用の粉本・図様・模写"
    if "category:G" in memberships and not east_term and not re.search(r"絵[手画]本|絵画|運筆", parent_title):
        return "outside", "意匠・図案の資料"
    if other_technique or (conflicting_category and not is_study):
        if painting_source:
            return "review", "絵画を示す記述と別分野のカテゴリ・技法が併存"
        return "outside", "絵画関連を示さない別分野のカテゴリ・技法"
    if painting_source and not (DOCUMENT_TITLE.search(title) or OTHER_TITLE.search(title)):
        return "include", f"題名・備考または技法「{(east_term or east_technique)[0]}」"
    if known_east_artist and "category:A3" in memberships:
        return "include", "日本・東洋画の制作につながる作者の素描・習作"
    if painting_source or is_study or conventional_support or (known_east_artist and not conflicting_category):
        return "review", "素描・模写・複製・形態・作者等の手掛かり"
    return "outside", "日本・東洋絵画を示す手掛かりなし"


def load_decisions(path):
    decisions = {}
    if path.is_file():
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line or line.startswith("#"):
                continue
            accession_id, status, reason = line.split("\t")
            if accession_id in decisions or not accession_id.isdecimal() or status not in {"include", "outside", "review"} or not reason:
                raise ValueError(f"判定ファイル {number} 行目を確認してください。")
            decisions[accession_id] = status, reason
    return decisions


def inventory(snapshot_data):
    if snapshot_data["count"] != len(snapshot_data["rows"]):
        raise ValueError("全件スナップショットの件数が一致しません。")
    records = {}
    malformed = []
    for row in snapshot_data["rows"]:
        accession_id = accession(row)
        if not accession_id:
            malformed.append(row)
            continue
        if accession_id in records:
            raise ValueError(f"公開元で資料番号が重複しています。{accession_id}")
        records[accession_id] = normalize(
            row.copy(), RECOVERED, search_url(IDv001=accession_id, IDn001="AND")
        )
    memberships = defaultdict(set)
    for scope, ids in snapshot_data["memberships"].items():
        if missing := set(ids) - records.keys():
            raise ValueError(f"全件検索で取得できなかった資料番号: {scope} {sorted(missing)[:10]}")
        for accession_id in ids:
            memberships[accession_id].add(scope)
    repaired = set()
    for accession_id, repair in SOURCE_REPAIRS.items():
        source = next((row for row in snapshot_data["rows"] if accession(row) == accession_id), None)
        if source and (not source["title"] or "\ufffd" in source["title"]) and any(
                repair["fragment"] in row.get("number", "") for row in malformed):
            records[accession_id] = normalize(
                {**source, **repair["fields"]}, RECOVERED, records[accession_id]["source_url"]
            )
            memberships[accession_id].add(repair["scope"])
            repaired.add(accession_id)
    return records, memberships, malformed, repaired


def reconcile(snapshot_data, decisions, report_path, *, apply=False):
    records, memberships, malformed, repaired = inventory(snapshot_data)
    if unknown := decisions.keys() - records.keys():
        raise ValueError(f"判定ファイルの資料番号が公開元に見つかりません。{sorted(unknown)[:10]}")
    east_authors, other_authors = Counter(), Counter()
    for accession_id, work in records.items():
        artist = author_key(work)
        if LATIN_OR_UNKNOWN.search(artist):
            continue
        if "east" in memberships[accession_id]:
            east_authors[artist] += 1
        elif memberships[accession_id].intersection({"category:A2", "category:E", "category:G"}):
            other_authors[artist] += 1
    with closing(connect()) as db, db:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        existing = {key: json.loads(document) for key, document in db.execute("SELECT id, document FROM works")}
        results = []
        additions = {}
        legacy_scopes = SCOPES.keys() | SUPPLEMENTS.keys()
        for accession_id, work in records.items():
            current = existing.get(accession_id)
            source_scopes = memberships[accession_id]
            if current and accession_id not in repaired and (
                    ("east" in current["scopes"] or GRADUATION_SCOPES.isdisjoint(current["scopes"]))
                    and RECOVERED not in current["scopes"]):
                continue
            parent = records.get(accession_id[:6] + "000000", {})
            status, reason = decisions.get(accession_id) or classify(
                work, source_scopes, east_authors, other_authors, text_field(parent, "title")
            )
            if status != "outside":
                results.append({"status": status, "reason": reason, "existing": bool(current),
                                "source_scopes": sorted(source_scopes), **work})
            if status == "include":
                scopes = set(current["scopes"] if current else ()) | (source_scopes & legacy_scopes)
                if "east" not in scopes:
                    scopes.add(RECOVERED)
                    scopes.discard("G")  # The established G filter is limited to the museum's A1 category.
                tags = []
                if "category:A3" in source_scopes:
                    tags.append("素描")
                if PAINTING_RECORD.search(f"{work['title']} {work.get('remark', '')} {parent.get('title', '')}"):
                    tags.append("絵画の複製・記録")
                if accession_id.startswith(("140280", "140290")):
                    tags.extend(("障壁画", "写真", "名古屋城"))
                if accession_id.startswith("135350"):
                    tags.extend(("仏画", "壁画", "法隆寺"))
                if accession_id in repaired:
                    reason += "（公開元の分断行から項目を復元）"
                merged = {**(work if accession_id in repaired else current or work),
                          "scopes": sorted(scopes), "source_url": work["source_url"],
                          "coverage_reason": reason, "coverage_tags": tags or ["日本・東洋絵画資料"],
                          "source_categories": (["日本・東洋画"] if "east" in source_scopes else []) +
                          [label for key, label in CATEGORIES.items() if f"category:{key}" in source_scopes]}
                additions[accession_id] = merged
        counts = Counter(r["status"] for r in results)
        report = {"source_count": snapshot_data["count"], "usable_count": len(records),
                  "malformed": malformed, "repaired": sorted(repaired),
                  "existing_outside_source": sorted(existing.keys() - records.keys()),
                  "counts": dict(counts), "candidates": results}
        report_path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
        if apply:
            db.executemany("INSERT INTO works VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET document=excluded.document",
                           ((key, json.dumps(work, ensure_ascii=False)) for key, work in additions.items()))
            db.executemany("INSERT OR REPLACE INTO metadata VALUES (?, ?)", (
                ("updated", datetime.now().astimezone().isoformat(timespec="seconds")),
                ("coverage_count", str(len(records))),
            ))
    print(f"全件 {snapshot_data['count']:,} 件、資料番号あり {len(records):,} 件、"
          f"採用 {counts['include']:,} 件、要確認 {counts['review']:,} 件", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, default=SNAPSHOT)
    parser.add_argument("--reuse-snapshot", action="store_true", help="取得済みの全件データを再利用")
    parser.add_argument("--apply", action="store_true", help="採用した資料を既存SQLite目録へ反映")
    parser.add_argument("--report", type=Path, default=REPORT)
    args = parser.parse_args()
    if not args.reuse_snapshot:
        args.snapshot.parent.mkdir(parents=True, exist_ok=True)
        snapshot(args.snapshot)
    reconcile(json.loads(args.snapshot.read_text(encoding="utf-8")), load_decisions(DECISIONS),
              args.report, apply=args.apply)


if __name__ == "__main__":
    main()
