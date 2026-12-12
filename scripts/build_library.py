#!/usr/bin/env python3
"""按书生成轻量目录和单章正文。源文件始终保留在 data/<id>/chapters.json。"""

import argparse
import hashlib
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
CATALOG = Path("data/books.json")
STATIC_FILES = ("index.html", "reader.html", ".nojekyll")


def static_content(name):
    """发布时给页面引用的样式和脚本带上内容版本号，避免混用缓存的旧版前端。"""
    path = ROOT / name
    content = path.read_bytes()
    if path.suffix != ".html":
        return content

    def versioned(match):
        asset = ROOT / match[1].decode("ascii")
        version = hashlib.sha256(asset.read_bytes()).hexdigest()[:12]
        return match[0] + b"?v=" + version.encode("ascii")

    return re.sub(rb'(?:href|src)="(assets/(?:css|js)/[\w.-]+\.(?:css|js))(?=")', versioned, content)


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise ValueError(f"{path} 格式错误，{exc}") from exc


def read_book(entry):
    book_id = entry["id"]
    path = f"data/{book_id}/chapters.json"
    if entry.get("data_url") != path:
        raise ValueError(f"{book_id} 的 data_url 应为 {path}")
    book = read_json(ROOT / path)
    if not isinstance(book, dict) or book.get("book_id") != book_id:
        raise ValueError(f"{path} 的 book_id 与书目不符")
    chapters = book.get("chapters")
    if not isinstance(chapters, list) or not chapters:
        raise ValueError(f"{path} 缺少章节")
    if len(chapters) != entry.get("chapter_count"):
        raise ValueError(f"{path} 篇数与书目不符")
    if book.get("bilingual") != entry.get("bilingual"):
        raise ValueError(f"{path} 的双语标记与书目不符")

    for i, ch in enumerate(chapters):
        label = f"{book_id} 第 {i + 1} 篇"
        if not isinstance(ch, dict) or ch.get("index") != i or not ch.get("title_zh"):
            raise ValueError(f"{label} 的序号或标题无效")
        paragraphs = ch.get("paragraphs")
        if not isinstance(paragraphs, list) or not paragraphs:
            raise ValueError(f"{label} 缺少段落")
        for n, p in enumerate(paragraphs, 1):
            if (not isinstance(p, dict) or not isinstance(p.get("zh"), str)
                    or not p["zh"].strip() or not isinstance(p.get("jp", ""), str)):
                raise ValueError(f"{label} 第 {n} 段格式错误")
    return book


def emit_json(path, obj, check):
    if check:
        if read_json(path) != obj:
            raise ValueError(f"{path} 与源文件不一致，请重新生成")
    else:
        serialized = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        path.write_text(serialized, encoding="utf-8")


def build_library(output=ROOT, check=False):
    catalog = read_json(ROOT / CATALOG)
    if not isinstance(catalog, dict) or not isinstance(catalog.get("books"), list):
        raise ValueError("data/books.json 缺少 books 数组")
    seen = set()
    book_count = chapter_count = 0
    for entry in catalog["books"]:
        book_id = entry.get("id") if isinstance(entry, dict) else None
        if (not isinstance(book_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", book_id)
                or book_id.startswith("local-") or book_id in seen):
            raise ValueError(f"作品 ID 无效或重复，{book_id!r}")
        seen.add(book_id)
        if entry.get("status") != "available":
            continue

        book = read_book(entry)
        folder = output / "data" / "generated" / book_id
        if not check:
            folder.mkdir(parents=True, exist_ok=True)
        headers = []
        for number, chapter in enumerate(book["chapters"], 1):
            headers.append({k: v for k, v in chapter.items() if k != "paragraphs"})
            emit_json(folder / f"{number}.json", chapter, check)
        emit_json(folder / "toc.json", {**book, "chapters": headers}, check)
        entry["data_url"] = f"data/generated/{book_id}/toc.json"
        book_count += 1
        chapter_count += len(headers)
    if output != ROOT:
        # 发布书目只引用轻量目录，去掉所有作品（包括待译作品）的封面字段。
        for entry in catalog["books"]:
            entry.pop("cover", None)
        emit_json(output / CATALOG, catalog, check)
    print(f"已{'核对' if check else '生成'} {book_count} 部作品的目录和 {chapter_count} 篇正文")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只读核对已有目录及每篇正文")
    parser.add_argument("--site", type=Path, help="将可发布文件输出到新目录，配合 --check 可验证该目录")
    args = parser.parse_args()
    try:
        if args.site:
            # 在全新目录中打包，避免旧章节、源数据或维护脚本一并发布。
            if not args.check:
                if args.site.resolve().is_relative_to(ROOT / "assets"):
                    raise ValueError("发布目录不能位于 assets 内")
                args.site.mkdir(parents=True, exist_ok=False)
                (args.site / "data").mkdir()
            elif (args.site / "assets/covers").exists():
                raise ValueError("发布目录中不应包含 assets/covers")
            assets = (f.relative_to(ROOT)
                      for folder in ("assets/css", "assets/js", "assets/art")
                      for f in (ROOT / folder).rglob("*") if f.is_file())
            for name in (*STATIC_FILES, *assets):
                dest = args.site / name
                content = static_content(name)
                if args.check:
                    if dest.read_bytes() != content:
                        raise ValueError(f"发布目录中的 {name} 与源文件不一致")
                else:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(content)
        build_library(args.site or ROOT, args.check)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"书库处理失败，{exc}\n")


if __name__ == "__main__":
    main()
