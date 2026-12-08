"""Export public catalog records and package the images the local app displays."""

import argparse
import hashlib
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile

from app import CATALOG, DATA, IMAGE_PATH, encode, read_catalog


CHUNK_LIMIT = 900_000
EMBED_LIST = Path(__file__).with_name("public-image-accessions.txt")
PUBLIC_FIELDS = (
    "id", "title", "artist", "remark", "material", "technique", "form",
    "date_label", "acquisition", "size_label", "attribute", "scopes", "source_url",
    "image_url", "image_status", "other_image_url", "image", "pixels", "image_bounds", "image_credit",
    "first_year", "last_year", "year_kind", "height", "width", "catalog_tags",
    "coverage_reason", "source_categories",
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


def package_images(destination, filenames):
    if not filenames:
        raise ValueError("ローカル版に表示できる画像がありません。")
    files = []
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        temporary = Path(folder) / "images.zip"
        with temporary.open("w+b") as stream, ZipFile(stream, "w") as archive:
            for name in sorted(filenames):
                content = (DATA / "images" / name).read_bytes()
                if hashlib.sha256(content).hexdigest() != Path(name).stem:
                    raise ValueError(f"画像ファイルの照合値が一致しません。{name}")
                with archive.open(name, "w") as entry:
                    offset = stream.tell()
                    entry.write(content)
                files.append({"filename": name, "byte_offset": offset, "byte_length": len(content)})
        with temporary.open("rb") as stream:
            digest = hashlib.sha256()
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        temporary.replace(destination)
    return {"sha256": digest.hexdigest(), "files": files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    images = parser.add_mutually_exclusive_group()
    images.add_argument("--image-archive", type=Path,
                        help="掲載許諾済みのローカル画像をそのまま収録するZIPの出力先")
    images.add_argument("--embed-list", type=Path,
                        help="資料館の元URLを直接表示する資料番号リスト（既定: public-image-accessions.txt）")
    parser.add_argument("--image-allowlist", type=Path,
                        help="画像ZIPに含める掲載許諾済みの資料番号（1行1件）")
    args = parser.parse_args()
    if not CATALOG.is_file():
        parser.error("公開目録のSQLiteファイルが見つかりません。")

    embed_ids = frozenset()
    allowed_ids = None
    if args.image_archive:
        if args.image_archive.resolve() == args.output.resolve():
            parser.error("目録JSONと画像ZIPには異なる出力先を指定してください。")
        if args.image_allowlist:
            try:
                lines = args.image_allowlist.read_text(encoding="utf-8-sig").splitlines()
            except OSError as error:
                parser.error(str(error))
            allowed_ids = frozenset(line.split("#", 1)[0].strip() for line in lines) - {""}
            if not allowed_ids or any(not re.fullmatch(r"[0-9]+", accession) for accession in allowed_ids):
                parser.error("画像の掲載リストには資料番号を1行に1件記入してください。")
    else:
        if args.image_allowlist:
            parser.error("--image-allowlist には --image-archive を指定してください。")
        try:
            lines = (args.embed_list or EMBED_LIST).read_text(encoding="utf-8-sig").splitlines()
        except OSError as error:
            parser.error(str(error))
        embed_ids = frozenset(line.split("#", 1)[0].strip() for line in lines) - {""}
        if any(not re.fullmatch(r"[0-9]+", accession) for accession in embed_ids):
            parser.error("画像の掲載リストには資料番号を1行に1件記入してください。")

    manifest = {}
    sections = {}
    embedded = set()
    filenames = set()
    for section in ("catalog", "quarantine"):
        catalog = read_catalog(quarantined=section == "quarantine", public=not args.image_archive, embed_ids=embed_ids)
        works = catalog.pop("works")
        if not works and section == "catalog":
            parser.error("公開目録に資料がありません。")
        if args.image_archive:
            for work in works:
                if allowed_ids is not None and work["id"] not in allowed_ids:
                    for field in ("image", "image_bounds", "pixels", "image_credit"):
                        work.pop(field, None)
                if not work.get("image"):
                    continue
                match = IMAGE_PATH.fullmatch(work["image"])
                if not match:
                    parser.error(f"資料 {work['id']} の画像パスを確認してください。")
                filenames.add(match[1])
                work["image"] = f"/api/image?file={match[1]}"
        embedded.update(work["id"] for work in works if work.get("image"))
        chunks = make_chunks(works)
        manifest[section] = {**catalog, "count": len(works), "parts": len(chunks)}
        sections[section] = chunks

    if missing := (allowed_ids if allowed_ids is not None else embed_ids) - embedded:
        parser.error(f"資料館の画像を確認できない資料番号があります。{'、'.join(sorted(missing))}")
    data = {"manifest": manifest, "sections": sections}
    if args.image_archive:
        try:
            data["image_archive"] = package_images(args.image_archive, filenames)
        except (OSError, ValueError) as error:
            parser.error(str(error))
    revision = hashlib.sha256(encode(data)).hexdigest()
    args.output.write_bytes(encode({"revision": revision, **data}))
    for section, info in manifest.items():
        print(f"{section} {info['count']:,} 件 / {info['parts']} 分割")
    print(f"ページ内に表示する元画像 {len(embedded):,} 件")


if __name__ == "__main__":
    main()
