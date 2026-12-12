#!/usr/bin/env python3
r"""
将已获授权的中文 EPUB（以及可选的日文原版 EPUB）一键导入千佳作品中文站 data/<book_id>/chapters.json。

用法示例：
  python scripts/import_epub.py --id ts-happy --zh "..\TS娘今天也很幸福 - 千佳の八丁味噌.epub" --jp "..\TS娘は今日も幸福.epub"
"""
import argparse
import json
import zipfile
from datetime import date
from pathlib import Path
from bs4 import BeautifulSoup
import xml.etree.ElementTree as ET

if __package__:
    from .build_library import build_library
else:
    from build_library import build_library

SITE_ROOT = Path(__file__).resolve().parent.parent


def extract_epub_chapters(epub_path: Path, preserve_ruby: bool = False):
    chapters = []
    with zipfile.ZipFile(epub_path, 'r') as z:
        opf_path = [n for n in z.namelist() if n.endswith('.opf')][0]
        opf_dir = str(Path(opf_path).parent).replace('\\', '/')
        if opf_dir == '.':
            opf_dir = ''
        root = ET.fromstring(z.read(opf_path))
        ns = {'opf': 'http://www.idpf.org/2007/opf', 'dc': 'http://purl.org/dc/elements/1.1/'}
        title_el = root.find('.//dc:title', ns)
        creator_el = root.find('.//dc:creator', ns)
        book_title = title_el.text.strip() if title_el is not None and title_el.text else epub_path.stem
        author = creator_el.text.strip() if creator_el is not None and creator_el.text else '千佳'

        manifest = {
            item.attrib['id']: item.attrib['href']
            for item in root.findall('.//opf:manifest/opf:item', ns)
        }
        spine = [ir.attrib['idref'] for ir in root.findall('.//opf:spine/opf:itemref', ns)]

        for idref in spine:
            href = manifest.get(idref, '')
            full = (opf_dir + '/' + href).lstrip('/')
            if full not in z.namelist():
                continue
            soup = BeautifulSoup(z.read(full).decode('utf-8', errors='replace'), 'html.parser')
            body = soup.find('body')
            if not body:
                continue
            heading = body.find(['h1', 'h2', 'h3'])
            paras = []
            for p in body.find_all('p'):
                if preserve_ruby and p.find('ruby'):
                    txt = ''.join(str(c) for c in p.contents).lstrip('\u3000').strip()
                else:
                    txt = p.get_text().lstrip('\u3000').strip()
                if txt:
                    paras.append(txt)
            if not paras:
                continue
            ch_title = heading.get_text().strip() if heading else paras[0][:28]
            chapters.append((ch_title, paras))

    return book_title, author, chapters


def main():
    parser = argparse.ArgumentParser(description='导入 EPUB 至千佳作品中文站')
    parser.add_argument('--id', required=True, help='书籍 ID（对应 data/books.json 中的 id）')
    parser.add_argument('--zh', required=True, help='中文译本 EPUB 路径')
    parser.add_argument('--jp', default=None, help='可选：日文原版 EPUB 路径（用于中日对照模式）')
    args = parser.parse_args()

    zh_title, zh_author, zh_chs = extract_epub_chapters(Path(args.zh), preserve_ruby=False)
    jp_chs = None
    jp_title = ''
    if args.jp:
        jp_title, _, jp_chs = extract_epub_chapters(Path(args.jp), preserve_ruby=True)

    bilingual = bool(jp_chs and len(jp_chs) == len(zh_chs))
    out_chapters = []
    for idx, (ct_zh, p_zh) in enumerate(zh_chs):
        ct_jp = ''
        p_jp = []
        if bilingual:
            ct_jp, p_jp = jp_chs[idx]
            if len(p_jp) != len(p_zh):
                p_jp = []
        paras = [
            {'zh': p_zh[i], 'jp': p_jp[i] if i < len(p_jp) else ''}
            for i in range(len(p_zh))
        ]
        out_chapters.append({
            'id': f'ch{idx + 1:03d}',
            'index': idx,
            'title_zh': ct_zh,
            'title_jp': ct_jp,
            'word_count_zh': sum(len(x) for x in p_zh),
            'paragraphs': paras
        })

    out_dir = SITE_ROOT / 'data' / args.id
    out_dir.mkdir(parents=True, exist_ok=True)
    out_json = out_dir / 'chapters.json'
    out_json.write_text(json.dumps({
        'book_id': args.id,
        'title_zh': zh_title,
        'title_jp': jp_title,
        'author': zh_author,
        'bilingual': bilingual,
        'chapters': out_chapters
    }, ensure_ascii=False, indent=2), encoding='utf-8')

    # Update books.json if entry exists
    cat_path = SITE_ROOT / 'data' / 'books.json'
    if cat_path.exists():
        cat = json.loads(cat_path.read_text(encoding='utf-8'))
        cat['updated_at'] = str(date.today())
        for b in cat.get('books', []):
            if b['id'] == args.id:
                b['status'] = 'available'
                b['chapter_count'] = len(out_chapters)
                b['word_count_zh'] = sum(c['word_count_zh'] for c in out_chapters)
                b['bilingual'] = bilingual
                b['data_url'] = f'data/{args.id}/chapters.json'
                b['status_label'] = f'已译（共 {len(out_chapters)} 篇）'
        cat_path.write_text(json.dumps(cat, ensure_ascii=False, indent=2), encoding='utf-8')
        build_library()

    print(f'成功导入 {args.id}：{len(out_chapters)} 话，中日对照={bilingual} -> {out_json}')


if __name__ == '__main__':
    main()
