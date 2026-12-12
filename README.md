# 千佳作品中文译档

千佳作品的非营利中文阅读站。前端只有静态 HTML、CSS、JavaScript 和本地资源，无需后端服务。首页先显示书目，展开作品目录时再加载该书的轻量目录。阅读页按章请求正文，支持中文、日文和中日逐段对照，保留日文振假名。

- 首页使用立体书架。点击书本可查看简介、收藏作品或选择章节，支持按中日文书名搜索。收藏只保存在当前浏览器。
- 首次访问默认使用夜间主题。阅读页使用纯色背景和居中的单栏正文，点顶部或章末的「目录」可跳章。纸色、字体、字号、行距和页宽均可调整。
- 原有在线作品的章节链接保持有效，例如 `reader.html?book=ts-happy&ch=0` 中的 `ch` 从 0 开始。
- 阅读进度和版式偏好保存在当前浏览器的 `localStorage`。

## 本地预览

在仓库根目录使用 Python 3.9 或更高版本运行以下命令。生成和校验书库只用到 Python 标准库。

```sh
python scripts/build_library.py
python scripts/build_library.py --check
python -m http.server 8080 --bind 127.0.0.1
```

打开 [本地首页](http://127.0.0.1:8080/)。`data/generated/<id>/toc.json` 是轻量目录，`1.json` 是第 1 篇正文。生成文件无需提交。若本地尚未生成目录，阅读器会回退到整书数据。

## 维护书库

封面根据书名和作者自动排版。可在 `assets/js/app.js` 的 `bindings` 中按作品 ID 设置封面底色和逐行字数。首页的头像背景为 `assets/art/avatar.webp`，虚化与位置在 `assets/css/catalog.css` 中调整。

编辑 `data/books.json` 中的书目和 `data/<id>/chapters.json` 中的整书数据后，重新执行上面的生成与校验命令。保留已有作品 ID 和章节顺序，以便旧链接和进度继续对应原章节。

也可以从 EPUB 更新已登记的作品。首次使用时安装 `beautifulsoup4`。新作需先在书目中登记唯一的 `id`。导入会覆盖该 ID 的整书数据，更新书目并自动生成分章文件。

```sh
python -m pip install beautifulsoup4
python scripts/import_epub.py --id ts-happy --zh "中文译本.epub" --jp "日文原版.epub"
python scripts/build_library.py --check
```

`--jp` 可省略。中日章节数不一致时会关闭整本书的对照模式。某章的中日段落数不一致时，该章只保留中文。提交前请核对导入结果。

## 发布

将 GitHub Pages 的来源设为 GitHub Actions。推送到 `main` 或手动触发 [Pages 工作流](.github/workflows/pages.yml) 后，工作流会生成并校验 `_site/`，再发布该目录。

本地复现发布流程时，选用尚不存在的输出目录。

```sh
python scripts/build_library.py --site _site
python scripts/build_library.py --site _site --check
```

发布包包含两个页面、样式、脚本、`assets/art/` 下的首页图像资源、精简书目、目录与单章正文。源库中的整书文件、封面和书目封面字段均保留在仓库中，不随网页发布。
