import {
  parseEpubFile,
  saveLocalBook,
  listLocalBooks,
  deleteLocalBook
} from './epub-loader.js';

const THEME_KEY = 'chika_reader_settings_v1';

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function getReadingProgress(bookId) {
  try {
    const raw = localStorage.getItem(`chika_progress_${bookId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/* ---------- Theme Toggle ---------- */
function initHomeTheme() {
  const btn = document.getElementById('homeThemeToggle');
  let settings = {};
  try { settings = JSON.parse(localStorage.getItem(THEME_KEY) || '{}'); } catch {}
  const isDark = settings.theme === 'dark';
  document.body.setAttribute('data-theme', isDark ? 'dark' : 'ivory');
  btn.textContent = isDark ? '☀' : '☾';

  btn.addEventListener('click', () => {
    const nextDark = document.body.getAttribute('data-theme') !== 'dark';
    document.body.setAttribute('data-theme', nextDark ? 'dark' : 'ivory');
    btn.textContent = nextDark ? '☀' : '☾';
    settings.theme = nextDark ? 'dark' : 'sage';
    localStorage.setItem(THEME_KEY, JSON.stringify(settings));
  });
}

/* ---------- Render Hosted Catalog ---------- */
async function renderCatalog() {
  const grid = document.getElementById('bookGrid');
  const meta = document.getElementById('catalogMeta');
  try {
    const res = await fetch('data/books.json', { cache: 'no-cache' });
    const data = await res.json();
    meta.textContent = `共收录 ${data.books.length} 部作品 · 最近更新 ${data.updated_at}`;

    grid.innerHTML = data.books.map(book => {
      const prog = getReadingProgress(book.id);
      const isAvail = book.status === 'available';
      const tagsHtml = (book.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
      const coverHtml = book.cover
        ? `<img src="${escapeHtml(book.cover)}" alt="${escapeHtml(book.title_zh)} 封面" loading="lazy" />`
        : `<div class="cover-placeholder">${escapeHtml(book.title_zh)}</div>`;

      let actionButtons = '';
      if (isAvail) {
        if (prog && typeof prog.ch === 'number') {
          actionButtons += `<a class="btn btn-primary" href="reader.html?book=${encodeURIComponent(book.id)}&ch=${prog.ch}">继续阅读（${escapeHtml(prog.title || `第 ${prog.ch + 1} 节`)}）</a>`;
          actionButtons += `<a class="btn" href="reader.html?book=${encodeURIComponent(book.id)}&ch=0">从头开始</a>`;
        } else {
          actionButtons += `<a class="btn btn-primary" href="reader.html?book=${encodeURIComponent(book.id)}&ch=0">开始在线阅读</a>`;
        }
      } else {
        actionButtons += `<a class="btn" href="#local-shelf">用本地 EPUB 阅读</a>`;
      }
      if (book.source_url) {
        actionButtons += `<a class="btn btn-ghost" href="${escapeHtml(book.source_url)}" target="_blank" rel="noopener noreferrer">なろう 原作地址 ↗</a>`;
      }

      const wordStat = book.word_count_zh
        ? ` · 约 ${(book.word_count_zh / 10000).toFixed(1)} 万字`
        : '';

      return `
        <article class="book-card">
          <div class="book-cover-wrap">${coverHtml}</div>
          <div class="book-meta">
            <span class="book-status ${isAvail ? 'available' : 'coming'}">
              ${escapeHtml(book.status_label)}${wordStat}
            </span>
            <h3 class="book-title">${escapeHtml(book.title_zh)}</h3>
            <p class="book-title-jp">${escapeHtml(book.title_jp)} · 作者：${escapeHtml(book.author)}</p>
            <div class="book-tags">${tagsHtml}</div>
            <p class="book-synopsis">${escapeHtml(book.synopsis)}</p>
            ${book.note ? `<p class="book-note">${escapeHtml(book.note)}</p>` : ''}
            <div class="book-actions">${actionButtons}</div>
          </div>
        </article>
      `;
    }).join('');
  } catch (err) {
    meta.textContent = '加载书目失败（若直接双击 HTML 文件打开，请通过本地服务器或 GitHub Pages 访问）';
    console.error(err);
  }
}

/* ---------- Local EPUB Bookshelf ---------- */
async function renderLocalShelf() {
  const listEl = document.getElementById('localBookList');
  try {
    const books = await listLocalBooks();
    if (!books.length) {
      listEl.innerHTML = '';
      return;
    }
    books.sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
    listEl.innerHTML = books.map(b => {
      const prog = getReadingProgress(b.book_id);
      const chIdx = prog && typeof prog.ch === 'number' ? prog.ch : 0;
      const totalChars = b.chapters.reduce((s, c) => s + (c.word_count_zh || 0), 0);
      return `
        <div class="local-book-item">
          <div class="local-book-title">${escapeHtml(b.title_zh)}</div>
          <div class="local-book-sub">
            作者：${escapeHtml(b.author)} · ${b.chapters.length} 节 · 约 ${(totalChars / 10000).toFixed(1)} 万字
          </div>
          <div style="display:flex;gap:8px;margin-top:4px;">
            <a class="btn btn-sm btn-primary" href="reader.html?book=${encodeURIComponent(b.book_id)}&ch=${chIdx}">
              ${prog ? '继续阅读' : '开始阅读'}
            </a>
            <button type="button" class="btn btn-sm btn-ghost" data-del-book="${escapeHtml(b.book_id)}">移除</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-del-book]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-book');
        await deleteLocalBook(id);
        localStorage.removeItem(`chika_progress_${id}`);
        showToast('已从本地书架移除');
        renderLocalShelf();
      });
    });
  } catch (err) {
    console.error('Local shelf error:', err);
  }
}

async function handleEpubFiles(files) {
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.epub')) {
      showToast(`跳过非 EPUB 文件：${file.name}`);
      continue;
    }
    try {
      showToast(`正在解析：${file.name}…`);
      const bookObj = await parseEpubFile(file);
      await saveLocalBook(bookObj);
      showToast(`已导入《${bookObj.title_zh}》（${bookObj.chapters.length} 节）`);
    } catch (err) {
      console.error(err);
      showToast(`解析失败：${err.message}`);
    }
  }
  await renderLocalShelf();
}

function initDropzone() {
  const dz = document.getElementById('dropzone');
  const input = document.getElementById('epubInput');
  const pickBtn = document.getElementById('pickEpubBtn');

  pickBtn.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    if (input.files?.length) handleEpubFiles(input.files);
    input.value = '';
  });

  ['dragenter', 'dragover'].forEach(evt => {
    dz.addEventListener(evt, e => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach(evt => {
    dz.addEventListener(evt, e => {
      e.preventDefault();
      dz.classList.remove('dragover');
    });
  });
  dz.addEventListener('drop', e => {
    if (e.dataTransfer?.files?.length) handleEpubFiles(e.dataTransfer.files);
  });
}

initHomeTheme();
renderCatalog();
renderLocalShelf();
initDropzone();
