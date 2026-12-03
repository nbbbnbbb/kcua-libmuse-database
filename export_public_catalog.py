"""Export public catalog records and original image links for the hosted edition."""

import argparse
import hashlib
from pathlib import Path
import re

from app import CATALOG, encode, read_catalog


CHUNK_LIMIT = 900_000
PUBLIC_FIELDS = (
    "id", "title", "artist", "remark", "material", "technique", "form",
    "date_label", "acquisition", "size_label", "attribute", "scopes", "source_url",
    "image_url", "image_status", "other_image_url", "image", "pixels", "image_bounds",
    "first_year", "last_year", "year_kind", "height", "width",
)


def make_chunks(works):
    chunks = []
    chunk = []
    size = 2
    for work in works:
        document = {key: work[key] for key in PUBLIC_FIELDS if key in work}
        length = len(encode(document))
        if length + 2 > CHUNK_LIMIT:
            raise ValueError(f"資料 {work['id']} のサイズが上限を超えています。")
        if chunk and size + 1 + length > CHUNK_LIMIT:
            chunks.append(chunk)
            chunk = []
            size = 2
        size += length + bool(chunk)
        chunk.append(document)
    if chunk:
        chunks.append(chunk)
    return chunks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--embed-list", type=Path, help="掲載条件を確認済みの資料番号を1行に1件")
    args = parser.parse_args()
    if not CATALOG.is_file():
        parser.error("公開目録のSQLiteファイルが見つかりません。")

    embed_ids = frozenset()
    if args.embed_list:
        embed_ids = frozenset(args.embed_list.read_text(encoding="utf-8-sig").split())
        if any(not re.fullmatch(r"[0-9]+", accession) for accession in embed_ids):
            parser.error("画像の掲載リストには資料番号を記入してください。")

    manifest = {}
    sections = {}
    embedded = set()
    for section in ("catalog", "quarantine"):
        catalog = read_catalog(quarantined=section == "quarantine", public=True, embed_ids=embed_ids)
        works = catalog.pop("works")
        if not works and section == "catalog":
            parser.error("公開目録に資料がありません。")
        embedded.update(work["id"] for work in works if work.get("image"))
        chunks = make_chunks(works)
        manifest[section] = {**catalog, "count": len(works), "parts": len(chunks)}
        sections[section] = chunks

    if missing := embed_ids - embedded:
        parser.error(f"資料館の画像を確認できない資料番号があります。{'、'.join(sorted(missing))}")
    data = {"manifest": manifest, "sections": sections}
    revision = hashlib.sha256(encode(data)).hexdigest()
    args.output.write_bytes(encode({"revision": revision, **data}))
    for section, info in manifest.items():
        print(f"{section} {info['count']:,} 件 / {info['parts']} 分割")


if __name__ == "__main__":
    main()
