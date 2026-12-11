import { getLocalBook } from './epub-loader.js';

const SETTINGS_KEY = 'chika_reader_settings_v1';
const DEFAULT_SETTINGS = {
  theme: 'sage',
  langMode: 'zh', // 'zh' | 'both' | 'jp'
  fontFamily: 'serif', // 'serif' | 'sans'
  fontSize: 18,
  lineHeight: 1.9,
  width: 760
};

let settings = loadSettings();
let currentBook = null;
let currentChIdx = 0;

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// Safely allow only <ruby>, <rb>, <rt>, <rp> in Japanese original text
function sanitizeRubyHtml(str) {
  const tpl = document.createElement('template');
  tpl.innerHTML = str;
  const allowed = new Set(['RUBY', 'RB', 'RT', 'RP']);
  const walk = (node) => {
    const out = document.createDocumentFragment();
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.appendChild(document.createTextNode(child.textContent));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (allowed.has(child.tagName)) {
          const clean = document.createElement(child.tagName.toLowerCase());
          clean.appendChild(walk(child));
          out.appendChild(clean);
        } else {
          out.appendChild(walk(child));
        }
      }
    }
    return out;
  };
  const wrap = document.createElement('div');
  wrap.appendChild(walk(tpl.content));
  return wrap.innerHTML;
}

function applySettings() {
  document.body.setAttribute('data-theme', settings.theme);
  const root = document.documentElement.style;
  root.setProperty('--reader-size', `${settings.fontSize}px`);
  root.setProperty('--reader-lh', String(settings.lineHeight));
  root.setProperty('--reader-width', `${settings.width}px`);
  root.setProperty(
    '--reader-font',
    settings.fontFamily === 'sans' ? 'var(--font-sans)' : 'var(--font-serif)'
  );

  // Sync UI controls
  document.querySelectorAll('#themeGrid .theme-swatch').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeVal === settings.theme);
  });
  document.querySelectorAll('#langModeBtns .seg-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === settings.langMode);
  });
  document.querySelectorAll('#fontFamilyBtns .seg-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.font === settings.fontFamily);
  });
  document.getElementById('fontSizeRange').value = settings.fontSize;
  document.getElementById('fontSizeVal').textContent = `${settings.fontSize}px`;
  document.getElementById('lineHeightRange').value = settings.lineHeight;
  document.getElementById('lineHeightVal').textContent = Number(settings.lineHeight).toFixed(1);
  document.getElementById('widthRange').value = settings.width;
  document.getElementById('widthVal').textContent = `${settings.width}px`;

  const quickBtn = document.getElementById('bilingualQuickBtn');
  if (quickBtn) {
    const labels = { zh: '纯中文', both: '中日对照', jp: '纯日文' };
    quickBtn.textContent = labels[settings.langMode] || '纯中文';
  }
}

function saveProgress(scrollRatio = 0) {
  if (!currentBook) return;
  const ch = currentBook.chapters[currentChIdx];
  if (!ch) return;
  localStorage.setItem(
    `chika_progress_${currentBook.book_id}`,
    JSON.stringify({
      ch: currentChIdx,
      title: ch.title_zh,
      scrollRatio: Math.max(0, Math.min(1, scrollRatio)),
      updatedAt: Date.now()
    })
  );
}

function getSavedProgress(bookId) {
  try {
    return JSON.parse(localStorage.getItem(`chika_progress_${bookId}`) || 'null');
  } catch {
    return null;
  }
}

function isSceneBreak(text) {
  return /^[＊*─—=＝\s]{1,12}$/.test(text.trim());
}

function renderChapter(idx, restoreScroll = false) {
  if (!currentBook) return;
  currentChIdx = Math.max(0, Math.min(currentBook.chapters.length - 1, idx));
  const ch = currentBook.chapters[currentChIdx];

  // Update URL without full reload
  const url = new URL(window.location.href);
  url.searchParams.set('book', currentBook.book_id);
  url.searchParams.set('ch', String(currentChIdx));
  window.history.replaceState({}, '', url);

  const mode = currentBook.bilingual ? settings.langMode : 'zh';
  const mainTitle = mode === 'jp' && ch.title_jp ? ch.title_jp : ch.title_zh;
  const subTitle = mode === 'both' && ch.title_jp ? ch.title_jp : '';

  document.title = `${mainTitle} · ${currentBook.title_zh}`;
  document.getElementById('topBookTitle').textContent = currentBook.title_zh;
  document.getElementById('topChapterTitle').textContent = mainTitle;
  document.getElementById('chapterTitle').textContent = mainTitle;
  document.getElementById('chapterSubtitle').textContent = subTitle;

  const bodyEl = document.getElementById('chapterBody');
  const htmlParts = [];

  for (const p of ch.paragraphs) {
    const zh = p.zh || '';
    const jp = p.jp || '';
    if (isSceneBreak(zh) || (mode === 'jp' && isSceneBreak(jp))) {
      htmlParts.push(`<p class="scene-break">＊ ＊ ＊</p>`);
      continue;
    }
    if (mode === 'both' && jp) {
      htmlParts.push(
        `<div class="bi-block">` +
        `<p class="para-zh">${escapeHtml(zh)}</p>` +
        `<p class="para-jp">${sanitizeRubyHtml(jp)}</p>` +
        `</div>`
      );
    } else if (mode === 'jp' && jp) {
      htmlParts.push(`<p class="para-jp">${sanitizeRubyHtml(jp)}</p>`);
    } else {
      htmlParts.push(`<p class="para-zh">${escapeHtml(zh)}</p>`);
    }
  }
  bodyEl.innerHTML = htmlParts.join('\n');

  // Update Prev / Next buttons
  const prevBtn = document.getElementById('prevChapterBtn');
  const nextBtn = document.getElementById('nextChapterBtn');
  prevBtn.disabled = currentChIdx <= 0;
  nextBtn.disabled = currentChIdx >= currentBook.chapters.length - 1;
  nextBtn.textContent = currentChIdx >= currentBook.chapters.length - 1 ? '已是最新话' : '下一话 →';

  // Highlight active TOC item
  document.querySelectorAll('#tocList .toc-item').forEach((el, i) => {
    el.classList.toggle('active', i === currentChIdx);
  });

  if (restoreScroll) {
    const prog = getSavedProgress(currentBook.book_id);
    if (prog && prog.ch === currentChIdx && prog.scrollRatio > 0.02) {
      requestAnimationFrame(() => {
        const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: Math.round(maxScroll * prog.scrollRatio), behavior: 'instant' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  } else {
    window.scrollTo({ top: 0, behavior: 'instant' });
    saveProgress(0);
  }
  updateScrollBar();
}

function renderToc() {
  const tocList = document.getElementById('tocList');
  document.getElementById('tocTitle').textContent = `${currentBook.title_zh}（共 ${currentBook.chapters.length} 话）`;
  tocList.innerHTML = currentBook.chapters.map((ch, i) => `
    <a class="toc-item ${i === currentChIdx ? 'active' : ''}" data-ch-idx="${i}">
      <span>${escapeHtml(ch.title_zh)}</span>
      ${ch.title_jp ? `<span class="toc-item-sub">${escapeHtml(ch.title_jp)}</span>` : ''}
    </a>
  `).join('');

  tocList.querySelectorAll('.toc-item').forEach(el => {
    el.addEventListener('click', () => {
      const i = Number(el.dataset.chIdx);
      closeDrawers();
      renderChapter(i, false);
    });
  });
}

/* ---------- Drawers ---------- */
const backdrop = document.getElementById('drawerBackdrop');
const tocDrawer = document.getElementById('tocDrawer');
const settingsDrawer = document.getElementById('settingsDrawer');

function openDrawer(drawer) {
  closeDrawers();
  backdrop.classList.add('open');
  drawer.classList.add('open');
}

function closeDrawers() {
  backdrop.classList.remove('open');
  tocDrawer.classList.remove('open');
  settingsDrawer.classList.remove('open');
}

function updateScrollBar() {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
  document.getElementById('readProgressBar').style.width = `${(ratio * 100).toFixed(1)}%`;
  return ratio;
}

/* ---------- Bind UI Events ---------- */
function bindEvents() {
  document.getElementById('openTocBtn').addEventListener('click', () => openDrawer(tocDrawer));
  document.getElementById('bottomTocBtn').addEventListener('click', () => openDrawer(tocDrawer));
  document.getElementById('closeTocBtn').addEventListener('click', closeDrawers);
  document.getElementById('openSettingsBtn').addEventListener('click', () => openDrawer(settingsDrawer));
  document.getElementById('closeSettingsBtn').addEventListener('click', closeDrawers);
  backdrop.addEventListener('click', closeDrawers);

  document.getElementById('prevChapterBtn').addEventListener('click', () => {
    if (currentChIdx > 0) renderChapter(currentChIdx - 1, false);
  });
  document.getElementById('nextChapterBtn').addEventListener('click', () => {
    if (currentBook && currentChIdx < currentBook.chapters.length - 1) {
      renderChapter(currentChIdx + 1, false);
    }
  });

  // Quick bilingual cycle button
  document.getElementById('bilingualQuickBtn').addEventListener('click', () => {
    const order = ['zh', 'both', 'jp'];
    const labels = { zh: '纯中文模式', both: '中日双语对照模式', jp: '纯日文原版模式' };
    settings.langMode = order[(order.indexOf(settings.langMode) + 1) % order.length];
    saveSettings();
    applySettings();
    renderChapter(currentChIdx, true);
    showToast(`已切换至：${labels[settings.langMode]}`);
  });

  // Theme swatches
  document.querySelectorAll('#themeGrid .theme-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.theme = btn.dataset.themeVal;
      saveSettings();
      applySettings();
    });
  });

  // Language mode buttons
  document.querySelectorAll('#langModeBtns .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.langMode = btn.dataset.lang;
      saveSettings();
      applySettings();
      renderChapter(currentChIdx, true);
    });
  });

  // Font family buttons
  document.querySelectorAll('#fontFamilyBtns .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.fontFamily = btn.dataset.font;
      saveSettings();
      applySettings();
    });
  });

  // Sliders
  document.getElementById('fontSizeRange').addEventListener('input', e => {
    settings.fontSize = Number(e.target.value);
    saveSettings();
    applySettings();
  });
  document.getElementById('lineHeightRange').addEventListener('input', e => {
    settings.lineHeight = Number(e.target.value);
    saveSettings();
    applySettings();
  });
  document.getElementById('widthRange').addEventListener('input', e => {
    settings.width = Number(e.target.value);
    saveSettings();
    applySettings();
  });

  // Scroll progress tracking (throttled save)
  let saveTimer = null;
  window.addEventListener('scroll', () => {
    const ratio = updateScrollBar();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveProgress(ratio), 350);
  }, { passive: true });

  // Keyboard shortcuts
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDrawers();
    if (e.key === 'ArrowLeft' && currentChIdx > 0) renderChapter(currentChIdx - 1, false);
    if (e.key === 'ArrowRight' && currentBook && currentChIdx < currentBook.chapters.length - 1) {
      renderChapter(currentChIdx + 1, false);
    }
  });
}

/* ---------- Boot ---------- */
async function init() {
  applySettings();
  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const bookId = params.get('book') || 'ts-happy';
  const chParam = params.get('ch');

  try {
    if (bookId.startsWith('local-')) {
      currentBook = await getLocalBook(bookId);
      if (!currentBook) throw new Error('未在本地书架找到该书籍，请返回首页重新导入。');
    } else {
      const catRes = await fetch('data/books.json', { cache: 'no-cache' });
      const catalog = await catRes.json();
      const entry = catalog.books.find(b => b.id === bookId);
      if (!entry || !entry.data_url) throw new Error('该作品尚未上线在线章节。');
      const bookRes = await fetch(entry.data_url, { cache: 'no-cache' });
      currentBook = await bookRes.json();
    }

    // Show or hide bilingual controls
    const hasBi = Boolean(currentBook.bilingual);
    document.getElementById('bilingualQuickBtn').hidden = !hasBi;
    document.getElementById('langModeGroup').style.display = hasBi ? '' : 'none';

    const saved = getSavedProgress(currentBook.book_id);
    const startIdx = chParam !== null ? Number(chParam) : (saved?.ch ?? 0);
    currentChIdx = Number.isFinite(startIdx) ? startIdx : 0;

    renderToc();
    renderChapter(currentChIdx, true);
  } catch (err) {
    document.getElementById('chapterTitle').textContent = '加载失败';
    document.getElementById('chapterBody').innerHTML =
      `<p class="para-zh">${escapeHtml(err.message)}</p>` +
      `<p class="para-zh"><a href="index.html">返回书架首页</a></p>`;
  }
}

init();
