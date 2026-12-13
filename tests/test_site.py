"""在本地临时发布包上验证首页和阅读器，不改动原书库。

先安装 playwright 和 Chrome，再运行 python tests/test_site.py。
也可设置 CHIKA_BROWSER=chromium 使用 Playwright 已安装的 Chromium。
"""

import json
import os
import re
import subprocess
import sys
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BOOK = "ts-happy"
READ = f"reader.html?book={BOOK}&ch="
TOC = f"data/generated/{BOOK}/toc.json"


class PreviewServer(ThreadingHTTPServer):
    # 浏览器并发请求脚本与样式，连续跳章时也要给新连接留出空间。
    request_queue_size = 32


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


class SiteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = TemporaryDirectory(dir=ROOT / "tests")
        cls.addClassCleanup(tmp.cleanup)
        cls.stage = Path(tmp.name) / "book-site"
        args = [sys.executable, "-B", "scripts/build_library.py", "--site", str(cls.stage)]
        for flags in [[], ["--check"]]:
            subprocess.run([*args, *flags], cwd=ROOT, check=True)
        cls.catalog = load(cls.stage / "data/books.json")["books"]
        cls.book = next(b for b in cls.catalog if b["id"] == BOOK)
        cls.chapters = load(cls.stage / TOC)["chapters"]

        # 通过子路径访问，覆盖 GitHub Pages 项目站的相对路径解析。
        server = PreviewServer(("127.0.0.1", 0), partial(Handler, directory=tmp.name))
        cls.addClassCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_port}/book-site/"
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            channel=os.environ.get("CHIKA_BROWSER", "chrome"),
            headless=True,
            args=["--disable-background-networking", "--disable-component-update",
                  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        )
        cls.addClassCleanup(cls.browser.close)

    def test_package(self):
        self.assertFalse(list(self.stage.rglob("chapters.json")))
        self.assertFalse((self.stage / "assets/covers").exists())
        self.assertFalse((self.stage / "assets/js/epub-loader.js").exists())
        self.assertFalse((self.stage / "assets/art/marks.svg").exists())
        for name in ("index.html", "reader.html"):
            html = (self.stage / name).read_text(encoding="utf-8")
            self.assertRegex(html, r'assets/css/style\.css\?v=[\da-f]{12}"')
            self.assertRegex(html, r'assets/js/\w+\.js\?v=[\da-f]{12}"')
        for book in self.catalog:
            self.assertNotIn("cover", book)

    def test_layouts(self):
        for width, height in [(1314, 1048), (1366, 860), (820, 1080), (375, 812), (320, 660)]:
            with self.subTest(width=width):
                context = self.browser.new_context(
                    viewport={"width": width, "height": height}, service_workers="block",
                    is_mobile=width < 500, has_touch=width < 500,
                )
                try:
                    self.check_site(context)
                finally:
                    context.close()

    def check_site(self, context):
        requests, errors = [], []

        def local_only(route):
            target = route.request.url
            if not target.startswith(self.url) or route.request.method != "GET":
                errors.append(target)
                return route.abort()
            path = target[len(self.url):].partition("?")[0]
            if path.startswith("assets/covers/") or path.endswith("/chapters.json"):
                errors.append(path)
            if path.endswith(".json"):
                requests.append(path)
            route.continue_()

        context.route("**/*", local_only)
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        find = page.locator

        def check_width():
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url)

        def check_toc(opened):
            for button in ["#openTocBtn", "#bottomTocBtn"]:
                expect(find(button)).to_have_attribute("aria-expanded", str(opened).lower())
            if opened:
                expect(find("#tocDrawer")).to_be_visible()
            else:
                expect(find("#tocDrawer")).to_be_hidden()
            # 等待弹窗动画结束，正文在所有宽度下均应水平居中。
            page.wait_for_function("""opened => {
                const root = document.documentElement;
                const rect = document.querySelector(opened ? '#tocDrawer' : '#chapterBody').getBoundingClientRect();
                return Math.abs(rect.left + rect.width / 2 - root.clientWidth / 2) <= 2 &&
                    (!opened || Math.abs(rect.top + rect.height / 2 - root.clientHeight / 2) <= 2);
            }""", arg=opened)

        def open_book():
            row = find(f'.book-entry[data-id="{BOOK}"]')
            row.locator(".book-title:visible").click()
            detail = row.locator("dialog.book-detail[open]")
            expect(detail).to_be_visible()
            expect(detail.locator(".ch-link")).to_have_count(len(self.chapters))
            return detail.locator(".action-primary")

        def check_chapter(index):
            expect(find("#chapterTitle")).to_have_text(self.chapters[index]["title_zh"])
            expect(page).to_have_url(self.url + READ + str(index))
            expect(find("#tocList .active")).to_have_attribute("data-ch-idx", str(index))
            chapter = load((self.stage / TOC).with_name(f"{index + 1}.json"))
            expect(find("#chapterBody p")).to_have_count(len(chapter["paragraphs"]))
            progress = page.evaluate("id => JSON.parse(localStorage.getItem('chika_progress_' + id))", BOOK)
            self.assertEqual(progress["ch"], index)
            check_width()

        page.goto(self.url)
        rows = find(".book-entry:visible")
        expect(rows).to_have_count(len(self.catalog))
        expect(find(".ch-link")).to_have_count(0)
        expect(find(".book-entry img")).to_have_count(0)
        volumes = rows.locator(".volume")
        expect(volumes).to_have_count(len(self.catalog))
        expect(volumes.first).to_have_css("transform-style", "preserve-3d")
        expect(volumes.locator(".cover-face:visible")).to_have_count(len(self.catalog))
        expect(volumes.locator(".page-edge:visible")).to_have_count(len(self.catalog))
        expect(find(".masthead")).not_to_have_css("backdrop-filter", "none")
        expect(find(".catalog")).to_have_css("background-color", "rgba(0, 0, 0, 0)")
        expect(find(".catalog")).to_have_css("box-shadow", "none")
        expect(find(".sidebar, .foil, .engraving, .cover-face svg")).to_have_count(0)
        expect(find('[data-view="local"], #localShelf, #epubInput')).to_have_count(0)
        expect(find(".sections [aria-current] #bookCount")).to_have_text(f"{len(self.catalog)} 部")
        width = page.viewport_size["width"]
        columns = 4 if width >= 761 else 2
        first = volumes.first.bounding_box()
        right = volumes.nth(columns - 1).bounding_box()
        self.assertAlmostEqual(first["y"], right["y"], delta=2)
        self.assertGreater(right["x"] + right["width"] - first["x"], width * 0.75)
        if width == 1314:
            self.assertGreater(first["width"], 180)
            last = find(".book-meta").last.bounding_box()
            self.assertLess(last["y"] + last["height"], page.viewport_size["height"])
        self.assertTrue(volumes.locator(".book-title").evaluate_all(
            "titles => titles.every(t => t.offsetLeft + t.offsetWidth <= t.parentElement.clientWidth)"
        ))
        self.assertTrue(page.evaluate(
            "performance.getEntriesByType('resource').some(r => "
            "r.name.includes('/assets/art/') && r.decodedBodySize > 0)"
        ))
        check_width()
        expect(find("body")).to_have_attribute("data-theme", "dark")
        find("#homeThemeToggle").click()
        expect(find("body")).not_to_have_attribute("data-theme", "dark")
        find("#homeThemeToggle").click()
        search = find("#catalogSearch")
        page.keyboard.press("Control+k")
        expect(search).to_be_focused()
        for title in [self.book["title_zh"], self.book["title_jp"]]:
            search.fill(title)
            expect(rows).to_have_count(1)
            expect(rows).to_have_attribute("data-id", BOOK)
        search.clear()
        expect(rows).to_have_count(len(self.catalog))
        self.assertEqual(requests, ["data/books.json"])
        open_book()
        favorite = find(f'[data-favorite="{BOOK}"]')
        favorite.click()
        expect(favorite).to_have_attribute("aria-pressed", "true")
        page.keyboard.press("Escape")
        expect(find("dialog.book-detail[open]")).to_have_count(0)
        find('[data-view="saved"]').click()
        expect(rows).to_have_count(1)
        expect(rows).to_have_attribute("data-id", BOOK)
        primary = open_book()
        self.assertEqual(requests, ["data/books.json", TOC])
        check_width()

        requests.clear()
        primary.click()
        check_chapter(0)
        check_toc(False)
        expect(find(".wallpaper")).to_have_count(0)
        expect(find("body")).to_have_css("background-image", "none")
        expect(find("#prevChapterBtn")).to_be_disabled()
        self.assertEqual(requests, ["data/books.json", TOC, f"data/generated/{BOOK}/1.json"])
        requests.clear()
        for label, visible, hidden in [("对照", ".bi-block", None), ("日文", ".para-jp", ".para-zh"),
                                       ("中文", ".para-zh", ".para-jp")]:
            find("#bilingualQuickBtn").click()
            expect(find("#bilingualQuickBtn")).to_have_text(label)
            expect(find(f"#chapterBody {visible}").first).to_be_visible()
            if hidden:
                expect(find(f"#chapterBody {hidden}")).to_have_count(0)
            check_width()
        self.assertEqual(requests, [])

        find("#nextChapterBtn").click()
        check_chapter(1)
        page.keyboard.press("ArrowRight")
        check_chapter(2)
        page.keyboard.press("ArrowLeft")
        check_chapter(1)
        find("#openTocBtn").click()
        check_toc(True)
        find("#tocList .toc-row").nth(5).click()
        check_chapter(5)
        check_toc(False)
        find("#openSettingsBtn").click()
        find('[data-theme-val="sage"]').click()
        expect(find("body")).to_have_attribute("data-theme", "sage")
        find('[data-theme-val="dark"]').click()
        page.keyboard.press("Escape")
        expect(find("#openSettingsBtn")).to_be_focused()
        page.evaluate("window.scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*0.46, behavior:'instant'})")
        page.wait_for_function(
            "id => Math.abs(JSON.parse(localStorage.getItem('chika_progress_' + id)).scrollRatio-0.46)<0.01",
            arg=BOOK,
        )
        find(".reader-bar-left a").click()
        expect(find("#continue")).to_have_attribute("href", READ + "5")
        find('[data-view="history"]').click()
        expect(rows).to_have_count(1)
        resume = open_book()
        expect(favorite).to_have_attribute("aria-pressed", "true")
        expect(resume).to_have_attribute("href", READ + "5")
        resume.click()
        check_chapter(5)
        page.wait_for_function("Math.abs(scrollY/(document.documentElement.scrollHeight-innerHeight)-0.46)<0.01")

        # 翻章失败时不应改变当前正文、链接或续读位置。
        page.route(f"**/{BOOK}/7.json", lambda route: route.fulfill(status=503), times=1)
        page.keyboard.press("ArrowRight")
        expect(find("#toast button")).to_be_visible()
        check_chapter(5)
        find("#toast button").click()
        check_chapter(6)
        for raw, expected in [("-4", 0), ("3.25", 0), ("NaN", 0), ("99999", len(self.chapters) - 1)]:
            page.goto(self.url + READ + raw)
            check_chapter(expected)
        for book in self.catalog:
            if book["status"] != "available":
                continue
            last = book["chapter_count"] - 1
            page.goto(self.url + f"reader.html?book={book['id']}&ch={last}")
            title = load(self.stage / book["data_url"])["chapters"][last]["title_zh"]
            expect(find("#chapterTitle")).to_have_text(title)
            expect(find("#nextChapterBtn")).to_be_disabled()
            check_width()

        # 旧的本地书架链接仍能回到在线作品列表。
        page.goto(self.url + "#local")
        expect(rows).to_have_count(len(self.catalog))
        expect(find('[data-view="all"]')).to_have_attribute("aria-current", "page")
        expect(find("body")).not_to_contain_text("EPUB")
        check_width()
        self.assertEqual(errors, [])

    def test_share(self):
        context = self.browser.new_context(viewport={"width": 375, "height": 812}, is_mobile=True, has_touch=True)
        try:
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            find = page.locator

            # 1. 首页带 ?book= 参数自动打开书目详情，且包含分享按键
            page.goto(f"{self.url}index.html?book={BOOK}")
            dialog = find(f"#info-{BOOK}[open]")
            expect(dialog).to_be_visible()
            share_book_btn = dialog.locator(f'[data-share="{BOOK}"]')
            expect(share_book_btn).to_be_visible()
            share_book_btn.click()
            expect(find("#toast")).to_be_visible()

            # 2. 阅读页顶栏「分享」按键打开弹窗，展示当前段落摘录并可复制
            page.goto(f"{self.url}{READ}6&p=48-49")
            expect(find("#chapterBody .para-focus")).to_have_count(2)
            expect(find('#chapterBody [data-p="48"]')).to_have_class(re.compile(r"para-focus"))
            expect(find('#chapterBody [data-p="49"]')).to_have_class(re.compile(r"para-focus"))
            self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

            find("#openShareBtn").click()
            expect(find("#shareDrawer")).to_be_visible()
            expect(find("#shareQuote")).not_to_be_empty()
            find("#copyPassageBtn").click()
            expect(find("#shareDrawer")).to_be_hidden()
            expect(find("#toast")).to_contain_text("已复制")

            find("#openShareBtn").click()
            expect(find("#shareDrawer")).to_be_visible()
            page.keyboard.press("Escape")
            expect(find("#shareDrawer")).to_be_hidden()
            expect(find("#openShareBtn")).to_be_focused()
            self.assertEqual(errors, [])
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
