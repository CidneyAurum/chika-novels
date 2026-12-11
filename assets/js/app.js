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
  showToast._t = setTimeout(() => el.classList.remove('show'), 2400);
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

function initHomeTheme() {
  const btn = document.getElementById('homeThemeToggle');
  let settings = {};
  try { settings = JSON.parse(localStorage.getItem(THEME_KEY) || '{}'); } catch {}
  const isDark = settings.theme === 'dark';
  document.body.setAttribute('data-theme', isDark ? 'dark' : 'ivory');
  btn.textContent = isDark ? '日间' : '夜间';

  btn.addEventListener('click', () => {
    const nextDark = document.body.getAttribute('data-theme') !== 'dark';
    document.body.setAttribute('data-theme', nextDark ? 'dark' : 'ivory');
    btn.textContent = nextDark ? '日间' : '夜间';
    settings.theme = nextDark ? 'dark' : 'ivory';
    localStorage.setItem(THEME_KEY, JSON.stringify(settings));
  });
}

async function renderCatalog() {
  const grid = document.getElementById('bookGrid');
  const meta = document.getElementById('catalogMeta');
  try {
    const res = await fetch('data/books.json', { cache: 'no-cache' });
    const data = await res.json();
    meta.textContent = `更新于 ${data.updated_at}`;

    // Preload chapter lists for available books so readers can jump straight in from homepage
    const chapterLists = new Map();
    await Promise.all(
      data.books
        .filter(b => b.status === 'available' && b.data_url)
        .map(async b => {
          try {
            const r = await fetch(b.data_url, { cache: 'no-cache' });
            const json = await r.json();
            chapterLists.set(b.id, json.chapters || []);
          } catch {}
        })
    );

    grid.innerHTML = data.books.map(book => {
      const prog = getReadingProgress(book.id);
      const isAvail = book.status === 'available';
      const coverHtml = book.cover
        ? `<img src="${escapeHtml(book.cover)}" alt="${escapeHtml(book.title_zh)}" loading="lazy" />`
        : '';

      const wordStat = book.word_count_zh
        ? ` · ${(book.word_count_zh / 10000).toFixed(1)} 万字`
        : '';

      let actions = '';
      if (isAvail) {
        if (prog && typeof prog.ch === 'number') {
          actions += `<a class="action-primary" href="reader.html?book=${encodeURIComponent(book.id)}&ch=${prog.ch}">接着看：${escapeHtml(prog.title || `第 ${prog.ch + 1} 篇`)}</a>`;
          actions += `<a class="action-link" href="reader.html?book=${encodeURIComponent(book.id)}&ch=0">从头读</a>`;
        } else {
          actions += `<a class="action-primary" href="reader.html?book=${encodeURIComponent(book.id)}&ch=0">开始阅读</a>`;
        }
      }
      if (book.source_url) {
        actions += `<a class="action-link" href="${escapeHtml(book.source_url)}" target="_blank" rel="noopener noreferrer">なろう 原文 ↗</a>`;
      }

      // Inline chapter index for available books (collapsible when > 12 chapters)
      const chs = chapterLists.get(book.id);
      let indexHtml = '';
      if (chs && chs.length) {
        const renderChLink = (c, idx) => {
          const isCur = prog && prog.ch === idx;
          const cnt = c.word_count_zh ? `${(c.word_count_zh / 1000).toFixed(1)}k` : '';
          return `
            <a class="ch-link ${isCur ? 'is-current' : ''}" href="reader.html?book=${encodeURIComponent(book.id)}&ch=${idx}">
              <span>${escapeHtml(c.title_zh)}</span>
              <span class="ch-link-count">${cnt}</span>
            </a>
          `;
        };
        if (chs.length <= 14) {
          indexHtml = `
            <div class="chapter-index">
              <div class="chapter-index-head">目次</div>
              <div class="chapter-index-grid">${chs.map(renderChLink).join('')}</div>
            </div>
          `;
        } else {
          const preview = chs.slice(0, 6).map((c, i) => renderChLink(c, i)).join('');
          const rest = chs.slice(6).map((c, i) => renderChLink(c, i + 6)).join('');
          indexHtml = `
            <div class="chapter-index">
              <div class="chapter-index-head">目次（共 ${chs.length} 篇）</div>
              <div class="chapter-index-grid">${preview}</div>
              <details class="chapter-more">
                <summary>展开其余 ${chs.length - 6} 篇</summary>
                <div class="chapter-index-grid" style="margin-top:6px;">${rest}</div>
              </details>
            </div>
          `;
        }
      }

      const titleInner = isAvail
        ? `<a href="reader.html?book=${encodeURIComponent(book.id)}&ch=${prog?.ch ?? 0}">${escapeHtml(book.title_zh)}</a>`
        : escapeHtml(book.title_zh);

      return `
        <article class="book-entry ${isAvail ? '' : 'secondary'}">
          <div class="book-entry-top">
            <div class="book-cover">${coverHtml}</div>
            <div class="book-info">
              <div class="book-kicker ${isAvail ? '' : 'muted'}">
                ${escapeHtml(book.status_label)}${wordStat}
              </div>
              <h2 class="book-title">${titleInner}</h2>
              <p class="book-jp">${escapeHtml(book.title_jp)} / ${escapeHtml(book.author)}</p>
              <p class="book-synopsis">${escapeHtml(book.synopsis)}</p>
              ${book.note ? `<p class="book-footnote">${escapeHtml(book.note)}</p>` : ''}
              <div class="action-links">${actions}</div>
            </div>
          </div>
          ${indexHtml}
        </article>
      `;
    }).join('');
  } catch (err) {
    meta.textContent = '书目读取失败';
    console.error(err);
  }
}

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
      return `
        <div class="local-row">
          <div>
            <a href="reader.html?book=${encodeURIComponent(b.book_id)}&ch=${chIdx}">${escapeHtml(b.title_zh)}</a>
            <span class="local-row-meta">${b.chapters.length} 节</span>
          </div>
          <div class="local-row-ops">
            <a class="action-link" href="reader.html?book=${encodeURIComponent(b.book_id)}&ch=${chIdx}">${prog ? '接着看' : '阅读'}</a>
            <button type="button" class="local-del-btn" data-del-book="${escapeHtml(b.book_id)}">移除</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-del-book]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-book');
        await deleteLocalBook(id);
        localStorage.removeItem(`chika_progress_${id}`);
        showToast('已移除');
        renderLocalShelf();
      });
    });
  } catch (err) {
    console.error(err);
  }
}

async function handleEpubFiles(files) {
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.epub')) {
      showToast(`不是 EPUB 文件：${file.name}`);
      continue;
    }
    try {
      showToast(`正在读取 ${file.name}…`);
      const bookObj = await parseEpubFile(file);
      await saveLocalBook(bookObj);
      showToast(`已载入《${bookObj.title_zh}》`);
    } catch (err) {
      console.error(err);
      showToast(`读取失败：${err.message}`);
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
