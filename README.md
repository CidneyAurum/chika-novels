# 千佳作品中文站（GitHub Pages 在线阅读器）

本仓库为 **千佳（千佳の八丁味噌 / 千佳のふりかけ）** 作品的非营利授权中文在线阅读站，采用纯静态网页构建（零构建步骤、零外部 CDN 依赖），推送至 GitHub 即可直接通过 GitHub Pages 访问。

## 核心功能

- **在线精译书架**：已内置《TS娘今天也很幸福》全 11 话（序章 + 第 1～10 话）原创精译中文及逐段对齐日文原版。
- **中日双语对照**：阅读页支持一键切换「纯中文 / 中日对照 / 纯日文」，保留日文振假名（Ruby）显示。
- **舒适阅读体验**：提供 4 套护眼主题（纸白 / 护眼青绿 / 羊皮纸 / 深夜暗黑）、宋体/黑体切换、字号/行距/版心宽度调节、侧边目录、键盘 `←`/`→` 翻页及阅读进度自动记忆。
- **本地 EPUB 私人书架**：首页支持直接拖入个人本地 `.epub` 文件，纯浏览器端解压并保存至 `IndexedDB`（不上传服务器），随时在线排版阅读。

## 一键部署到 GitHub Pages

1. 在 GitHub 上新建一个公开仓库（例如 `chika-novels`）。
2. 在本目录（`d:\千佳\chika-reader-site`）打开终端并执行：

```bash
git init
git branch -M main
git add .
git commit -m "Initial release: 千佳作品中文站"
git remote add origin https://github.com/<你的GitHub用户名>/<仓库名>.git
git push -u origin main
```

3. 打开 GitHub 仓库的 **Settings → Pages**：
   - 将 **Source** 设置为 **GitHub Actions**（本仓库已自带 `.github/workflows/pages.yml`）。
   - 等待约 1 分钟部署完成后，即可通过 `https://<你的GitHub用户名>.github.io/<仓库名>/` 在线访问！

## 本地预览方式

直接双击 `index.html` 可能受浏览器 `file://` 跨域限制无法读取 JSON，建议使用 Python 启动本地静态服务器：

```bash
python -m http.server 8080
```

然后浏览器打开 `http://localhost:8080`。

## 更新新章节 / 导入新书

后续翻译完新章节或新作品并打包为 EPUB 后，只需运行一次导入脚本：

```bash
python scripts/import_epub.py --id ts-happy --zh "..\TS娘今天也很幸福 - 千佳の八丁味噌.epub" --jp "..\TS娘は今日も幸福.epub"
```

提交并 `git push` 后，GitHub Pages 会自动更新上线。
