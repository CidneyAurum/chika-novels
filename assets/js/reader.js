import {
  chapterIndex, copyText, escapeHtml, getReadingProgress, loadCatalog, loadBookIndex, loadChapter, parseParaRange
} from './library.js';

const SETTINGS_KEY = 'chika_reader_settings_v1';
const DEFAULT_SETTINGS = {
  theme: 'dark',
  langMode: 'zh',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.95,
  width: 680
};

let settings = loadSettings();
let currentBook = null;
let currentChIdx = 0;
let currentChapter = null;
let pending = null;
let saveTimer = null;
let activeShare = null;
let pendingFocusRange = null;

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    showToast('无法保存版式设置');
  }
}

function showToast(msg, retry) {
  const el = document.getElementById('toast');
  clearTimeout(showToast._t);
  el.textContent = msg;
  el.classList.toggle('show', Boolean(msg));
  el.style.pointerEvents = retry ? 'auto' : '';
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '重试';
    button.style.cssText = 'background:none;color:inherit;border:0;text-decoration:underline;cursor:pointer';
    button.onclick = retry;
    el.appendChild(button);
  } else if (msg) {
    showToast._t = setTimeout(() => el.classList.remove('show'), 2000);
  }
}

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

  for (const [group, key, value] of [
    ['themeGrid', 'themeVal', settings.theme],
    ['langModeBtns', 'lang', settings.langMode],
    ['fontFamilyBtns', 'font', settings.fontFamily]
  ]) {
    document.querySelectorAll(`#${group} .opt-btn`).forEach(btn => {
      const active = btn.dataset[key] === value;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  document.getElementById('fontSizeRange').value = settings.fontSize;
  document.getElementById('fontSizeVal').textContent = `${settings.fontSize}px`;
  document.getElementById('lineHeightRange').value = settings.lineHeight;
  document.getElementById('lineHeightVal').textContent = Number(settings.lineHeight).toFixed(1);
  document.getElementById('widthRange').value = settings.width;
  document.getElementById('widthVal').textContent = `${settings.width}px`;

  const quickBtn = document.getElementById('bilingualQuickBtn');
  if (quickBtn) {
    const labels = { zh: '中文', both: '对照', jp: '日文' };
    quickBtn.textContent = labels[settings.langMode] || '中文';
    quickBtn.classList.toggle('is-active', settings.langMode !== 'zh');
  }
}

function saveProgress() {
  clearTimeout(saveTimer);
  if (!currentChapter) return;
  try {
    localStorage.setItem(
      `chika_progress_${currentBook.book_id}`,
      JSON.stringify({
        ch: currentChIdx,
        title: currentChapter.title_zh,
        scrollRatio: updateScrollBar(),
        updatedAt: Date.now()
      })
    );
  } catch {
    // Private browsing or full storage must not prevent reading.
  }
}

function isSceneBreak(text) {
  return /^[＊*─—=＝\s]{1,12}$/.test(text.trim());
}

function updatePager() {
  const idx = pending?.idx ?? currentChIdx;
  const last = currentBook?.chapters.length - 1;
  document.getElementById('prevChapterBtn').disabled = !currentChapter || idx <= 0;
  const next = document.getElementById('nextChapterBtn');
  next.disabled = !currentChapter || idx >= last;
  next.textContent = currentChapter && idx >= last ? '已是最新话' : '下一话 →';
}

function turnPage(delta) {
  if (!currentChapter) return;
  const idx = (pending?.idx ?? currentChIdx) + delta;
  if (idx >= 0 && idx < currentBook.chapters.length) openChapter(idx);
}

async function openChapter(target, restoreScroll = false, focusRange = null) {
  const idx = chapterIndex(target, currentBook.chapters.length);
  if (pending?.idx === idx) return;
  pending?.controller.abort();
  showToast('');
  hideSelectionBar();
  const request = { idx, controller: new AbortController() };
  pending = request;
  updatePager();
  const body = document.getElementById('chapterBody');
  body.setAttribute('aria-busy', 'true');
  try {
    const ch = currentChapter && idx === currentChIdx
      ? currentChapter
      : await loadChapter(currentBook, idx, request.controller.signal);

    // Commit the chapter, URL and progress together, only for the latest request.
    if (pending !== request) return;
    const saved = restoreScroll && !focusRange ? getReadingProgress(currentBook.book_id) : null;
    const ratio = saved?.ch === idx && Number.isFinite(saved.scrollRatio) ? saved.scrollRatio : 0;
    currentChapter = ch;
    currentChIdx = idx;
    pendingFocusRange = focusRange ? parseParaRange(focusRange, ch.paragraphs.length) : null;
    const url = new URL(window.location.href);
    url.searchParams.set('book', currentBook.book_id);
    url.searchParams.set('ch', String(idx));
    if (pendingFocusRange) {
      const pVal = pendingFocusRange.start === pendingFocusRange.end
        ? String(pendingFocusRange.start)
        : `${pendingFocusRange.start}-${pendingFocusRange.end}`;
      url.searchParams.set('p', pVal);
    } else {
      url.searchParams.delete('p');
    }
    window.history.replaceState({}, '', url);
    renderChapter(ratio);
    if (!restoreScroll && !modal) {
      document.getElementById('chapterTitle').focus({ preventScroll: true });
    }
  } catch (err) {
    if (pending !== request) return;
    if (!currentChapter) {
      document.getElementById('chapterTitle').textContent = '读取失败';
      body.textContent = err.message;
    }
    showToast('章节读取失败，', () => openChapter(idx, restoreScroll, focusRange));
  } finally {
    if (pending === request) {
      pending = null;
      body.removeAttribute('aria-busy');
      updatePager();
    }
  }
}

function renderChapter(scrollRatio) {
  const ch = currentChapter;
  if (!ch) return;
  const mode = currentBook.bilingual ? settings.langMode : 'zh';
  const mainTitle = mode === 'jp' && ch.title_jp ? ch.title_jp : ch.title_zh;
  const subTitle = mode === 'both' && ch.title_jp ? ch.title_jp : '';

  document.title = `${mainTitle} · ${currentBook.title_zh}`;
  document.getElementById('topBookTitle').textContent = `${currentBook.title_zh} · ${currentBook.author}`;
  for (const id of ['topChapterTitle', 'chapterTitle']) {
    const title = document.getElementById(id);
    title.textContent = mainTitle;
    title.lang = mode === 'jp' && ch.title_jp ? 'ja' : 'zh-CN';
  }
  document.getElementById('chapterSubtitle').textContent = subTitle;

  const bodyEl = document.getElementById('chapterBody');
  const htmlParts = [];

  for (let i = 0; i < ch.paragraphs.length; i++) {
    const p = ch.paragraphs[i];
    const zh = p.zh || '';
    const jp = p.jp || '';
    if (isSceneBreak(zh) || (mode === 'jp' && isSceneBreak(jp))) {
      htmlParts.push(`<p class="scene-break" data-p="${i}">＊ ＊ ＊</p>`);
      continue;
    }
    if (mode === 'both' && jp) {
      htmlParts.push(
        `<div class="bi-block" data-p="${i}">` +
        `<p class="para-zh">${escapeHtml(zh)}</p>` +
        `<p class="para-jp" lang="ja">${sanitizeRubyHtml(jp)}</p>` +
        `</div>`
      );
    } else if (mode === 'jp' && jp) {
      htmlParts.push(`<p class="para-jp" data-p="${i}" lang="ja">${sanitizeRubyHtml(jp)}</p>`);
    } else {
      htmlParts.push(`<p class="para-zh" data-p="${i}">${escapeHtml(zh)}</p>`);
    }
  }
  bodyEl.innerHTML = htmlParts.join('\n');

  for (const row of tocList.children) {
    const active = Number(row.dataset.chIdx) === currentChIdx;
    row.classList.toggle('active', active);
    if (active) row.setAttribute('aria-current', 'page');
    else row.removeAttribute('aria-current');
  }
  locateChapter();
  if (pendingFocusRange) {
    applyFocusRange(pendingFocusRange);
    pendingFocusRange = null;
  } else {
    scrollToRatio(scrollRatio);
  }
  saveProgress();
}

function renderToc() {
  document.getElementById('tocTitle').textContent = `${currentBook.title_zh}（${currentBook.chapters.length} 篇）`;
  const bookId = encodeURIComponent(currentBook.book_id);
  tocList.innerHTML = currentBook.chapters.map((ch, i) => `
    <a class="toc-row" href="reader.html?book=${bookId}&amp;ch=${i}" data-ch-idx="${i}">
      <span>${escapeHtml(ch.title_zh)}</span>
      ${ch.title_jp ? `<span class="toc-row-jp" lang="ja">${escapeHtml(ch.title_jp)}</span>` : ''}
    </a>
  `).join('');
}

const backdrop = document.getElementById('drawerBackdrop');
const tocDrawer = document.getElementById('tocDrawer');
const tocList = document.getElementById('tocList');
const settingsDrawer = document.getElementById('settingsDrawer');
const shareDrawer = document.getElementById('shareDrawer');
const selectionBar = document.getElementById('selectionShareBar');
const tocButtons = [document.getElementById('openTocBtn'), document.getElementById('bottomTocBtn')];
const settingsButton = document.getElementById('openSettingsBtn');
const shareButton = document.getElementById('openShareBtn');
const pageContent = document.querySelectorAll('.reader-bar, .reader-sheet, #toast, #selectionShareBar');
let modal = null;
let opener = null;

function applyFocusRange(range) {
  const bodyEl = document.getElementById('chapterBody');
  let firstEl = null;
  for (let i = range.start; i <= range.end; i++) {
    const el = bodyEl.querySelector(`[data-p="${i}"]`);
    if (el) {
      el.classList.add('para-focus');
      if (!firstEl) firstEl = el;
    }
  }
  if (firstEl) {
    const rect = firstEl.getBoundingClientRect();
    const targetTop = Math.max(0, window.scrollY + rect.top - Math.round(window.innerHeight * 0.28));
    window.scrollTo({ top: targetTop, behavior: 'instant' });
  }
}

function buildShareUrl(range = null) {
  const u = new URL('reader.html', window.location.href);
  u.searchParams.set('book', currentBook.book_id);
  u.searchParams.set('ch', String(currentChIdx));
  if (range) {
    u.searchParams.set('p', range.start === range.end ? String(range.start) : `${range.start}-${range.end}`);
  }
  return u.href;
}

function clipExcerpt(text, max = 140) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

function findParaNode(node) {
  const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return el?.closest('#chapterBody [data-p]') || null;
}

function getSelectedPassage() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const r = sel.getRangeAt(0);
  const startNode = findParaNode(r.startContainer);
  const endNode = findParaNode(r.endContainer);
  if (!startNode && !endNode) return null;
  const a = Number((startNode || endNode).dataset.p);
  const b = Number((endNode || startNode).dataset.p);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  const rect = r.getBoundingClientRect();
  return {
    text: clipExcerpt(text, 180),
    range: { start: Math.min(a, b), end: Math.max(a, b) },
    rect,
    isSelection: true
  };
}

function getVisiblePassage() {
  if (!currentChapter) return null;
  const bodyEl = document.getElementById('chapterBody');
  const threshold = Math.min(180, window.innerHeight * 0.28);
  const blocks = [...bodyEl.querySelectorAll('[data-p]')];
  let chosen = blocks.find(el => !el.classList.contains('scene-break') && el.getBoundingClientRect().bottom > threshold);
  if (!chosen) chosen = blocks.find(el => !el.classList.contains('scene-break')) || blocks[0];
  if (!chosen) return null;
  const idx = Number(chosen.dataset.p);
  const p = currentChapter.paragraphs[idx];
  const mode = currentBook.bilingual ? settings.langMode : 'zh';
  const rawText = mode === 'jp' && p?.jp ? chosen.textContent : (p?.zh || chosen.textContent || '');
  return {
    text: clipExcerpt(rawText, 140),
    range: { start: idx, end: idx },
    isSelection: false
  };
}

function hideSelectionBar() {
  selectionBar.hidden = true;
}

function updateSelectionBar() {
  if (modal || !currentChapter) {
    hideSelectionBar();
    return;
  }
  const picked = getSelectedPassage();
  if (!picked || (picked.rect.width === 0 && picked.rect.height === 0)) {
    hideSelectionBar();
    return;
  }
  activeShare = picked;
  selectionBar.hidden = false;
  const bw = selectionBar.offsetWidth || 156;
  const bh = selectionBar.offsetHeight || 38;
  const left = Math.max(12, Math.min(window.innerWidth - bw - 12, picked.rect.left + picked.rect.width / 2 - bw / 2));
  const preferTop = picked.rect.top - bh - 10;
  const top = preferTop >= 64 ? preferTop : Math.min(window.innerHeight - bh - 12, picked.rect.bottom + 10);
  selectionBar.style.left = `${Math.round(left)}px`;
  selectionBar.style.top = `${Math.round(top)}px`;
}

function openShareModal(trigger, preset = null) {
  if (!currentBook || !currentChapter) return;
  hideSelectionBar();
  activeShare = preset || getSelectedPassage() || getVisiblePassage();
  const label = document.getElementById('shareRangeLabel');
  const quoteEl = document.getElementById('shareQuote');
  const srcEl = document.getElementById('shareSource');
  const nativeBtn = document.getElementById('nativeShareBtn');
  const titleStr = `《${currentBook.title_zh}》${currentChapter.title_zh}`;

  if (activeShare) {
    label.textContent = activeShare.isSelection
      ? '已选段落摘录（对方点开后自动定位并高亮此处）'
      : '当前位置摘录（对方点开后自动定位到此处）';
    quoteEl.textContent = activeShare.text;
    quoteEl.hidden = false;
  } else {
    label.textContent = '分享本话链接';
    quoteEl.textContent = '';
    quoteEl.hidden = true;
  }
  srcEl.textContent = `—— ${titleStr}`;
  nativeBtn.hidden = typeof navigator.share !== 'function';
  showModal(shareDrawer, trigger);
}

function formatPassageShare(info) {
  const titleStr = `《${currentBook.title_zh}》${currentChapter.title_zh}`;
  const shareUrl = buildShareUrl(info?.range || null);
  if (info?.text) {
    return `「${info.text}」\n——${titleStr}\n${shareUrl}`;
  }
  return `${titleStr}\n${shareUrl}`;
}

// Move only the list. Scrolling the whole page would overwrite reading progress.
function locateChapter() {
  const row = tocList.querySelector('[aria-current]');
  if (!row || tocDrawer.inert) return;
  const listBox = tocList.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  if (rowBox.top < listBox.top || rowBox.bottom > listBox.bottom) {
    tocList.scrollTop += rowBox.top - listBox.top - (listBox.height - rowBox.height) / 2;
  }
}

function syncDrawers() {
  const tocVisible = modal === tocDrawer;
  const shareVisible = modal === shareDrawer;
  document.body.classList.toggle('drawer-open', Boolean(modal));
  backdrop.classList.toggle('open', Boolean(modal));
  tocDrawer.classList.toggle('open', tocVisible);
  settingsDrawer.classList.toggle('open', modal === settingsDrawer);
  shareDrawer.classList.toggle('open', shareVisible);

  for (const button of tocButtons) {
    button.setAttribute('aria-expanded', String(tocVisible));
  }
  settingsButton.setAttribute('aria-expanded', String(modal === settingsDrawer));
  shareButton.setAttribute('aria-expanded', String(shareVisible));
  pageContent.forEach(el => { el.inert = Boolean(modal); });
  tocDrawer.inert = !tocVisible;
  settingsDrawer.inert = modal !== settingsDrawer;
  shareDrawer.inert = !shareVisible;
  locateChapter();
}

function showModal(drawer, trigger) {
  opener = trigger;
  modal = drawer;
  syncDrawers();
  const target = modal.querySelector('[aria-current]') || modal.querySelector('.drawer-close');
  target.focus({ preventScroll: true });
}

function closeModal() {
  if (!modal) return;
  modal = null;
  syncDrawers();
  opener?.focus({ preventScroll: true });
  opener = null;
}

function keepFocusInModal(e) {
  const controls = [...modal.querySelectorAll('button, input, a[href]')]
    .filter(el => !el.disabled && el.getClientRects().length);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (e.target === (e.shiftKey ? first : last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

function scrollToRatio(ratio) {
  const distance = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  window.scrollTo({ top: Math.round(distance * ratio), behavior: 'instant' });
}

function updateScrollBar() {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
  const progress = document.getElementById('readProgressBar');
  progress.style.width = `${(ratio * 100).toFixed(1)}%`;
  progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  return ratio;
}

function bindEvents() {
  syncDrawers();
  tocButtons.forEach(button => button.addEventListener('click', () => showModal(tocDrawer, button)));
  document.getElementById('closeTocBtn').addEventListener('click', closeModal);
  settingsButton.addEventListener('click', () => showModal(settingsDrawer, settingsButton));
  document.getElementById('closeSettingsBtn').addEventListener('click', closeModal);
  shareButton.addEventListener('click', () => openShareModal(shareButton));
  document.getElementById('closeShareBtn').addEventListener('click', closeModal);
  backdrop.addEventListener('click', closeModal);

  document.getElementById('copyPassageBtn').addEventListener('click', async () => {
    const ok = await copyText(formatPassageShare(activeShare));
    closeModal();
    showToast(ok ? '已复制选段与定位链接' : '复制失败，请手动复制');
  });
  document.getElementById('copyChapterBtn').addEventListener('click', async () => {
    const titleStr = `《${currentBook.title_zh}》${currentChapter.title_zh}`;
    const ok = await copyText(`${titleStr}\n${buildShareUrl(null)}`);
    closeModal();
    showToast(ok ? '已复制本话链接' : '复制失败，请手动复制');
  });
  document.getElementById('nativeShareBtn').addEventListener('click', async () => {
    if (!navigator.share) return;
    const titleStr = `《${currentBook.title_zh}》${currentChapter.title_zh}`;
    const shareUrl = buildShareUrl(activeShare?.range || null);
    const quote = activeShare?.text ? `「${activeShare.text}」\n——${titleStr}` : titleStr;
    try {
      await navigator.share({ title: titleStr, text: quote, url: shareUrl });
      closeModal();
    } catch {
      // User cancelled native share sheet.
    }
  });

  selectionBar.addEventListener('mousedown', e => e.preventDefault());
  document.getElementById('selCopyBtn').addEventListener('click', async () => {
    const info = getSelectedPassage() || activeShare;
    hideSelectionBar();
    window.getSelection()?.removeAllRanges();
    const ok = await copyText(formatPassageShare(info));
    showToast(ok ? '已复制选段与定位链接' : '复制失败，请手动复制');
  });
  document.getElementById('selOpenShareBtn').addEventListener('click', () => {
    const info = getSelectedPassage() || activeShare;
    openShareModal(shareButton, info);
  });

  let selTimer = null;
  const scheduleSel = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(updateSelectionBar, 120);
  };
  document.addEventListener('selectionchange', scheduleSel);
  document.getElementById('chapterBody').addEventListener('mouseup', scheduleSel);
  document.getElementById('chapterBody').addEventListener('touchend', scheduleSel, { passive: true });

  tocList.addEventListener('click', e => {
    const row = e.target.closest('.toc-row');
    if (!row || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    closeModal();
    openChapter(Number(row.dataset.chIdx));
  });

  document.getElementById('prevChapterBtn').addEventListener('click', () => turnPage(-1));
  document.getElementById('nextChapterBtn').addEventListener('click', () => turnPage(1));

  document.getElementById('bilingualQuickBtn').addEventListener('click', () => {
    const order = ['zh', 'both', 'jp'];
    const labels = { zh: '中文', both: '中日对照', jp: '日文原文' };
    settings.langMode = order[(order.indexOf(settings.langMode) + 1) % order.length];
    saveSettings();
    applySettings();
    renderChapter(updateScrollBar());
    showToast(`已切换：${labels[settings.langMode]}`);
  });

  document.querySelectorAll('#themeGrid .opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.theme = btn.dataset.themeVal;
      saveSettings();
      applySettings();
    });
  });

  document.querySelectorAll('#langModeBtns .opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.langMode = btn.dataset.lang;
      saveSettings();
      applySettings();
      renderChapter(updateScrollBar());
    });
  });

  document.querySelectorAll('#fontFamilyBtns .opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      settings.fontFamily = btn.dataset.font;
      saveSettings();
      applySettings();
    });
  });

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

  window.addEventListener('scroll', () => {
    updateScrollBar();
    if (!selectionBar.hidden) hideSelectionBar();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProgress, 350);
  }, { passive: true });
  window.addEventListener('resize', () => {
    updateScrollBar();
    if (modal === tocDrawer) locateChapter();
  });
  window.addEventListener('pagehide', saveProgress);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveProgress();
  });

  window.addEventListener('keydown', e => {
    if (modal) {
      if (e.key === 'Escape') closeModal();
      else if (e.key === 'Tab') keepFocusInModal(e);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowLeft') turnPage(-1);
    if (e.key === 'ArrowRight') turnPage(1);
  });
}

async function init() {
  applySettings();
  bindEvents();
  updatePager();

  const params = new URLSearchParams(window.location.search);
  const bookId = params.get('book') || 'ts-happy';
  const chParam = params.get('ch');
  const pParam = params.get('p');

  try {
    const catalog = await loadCatalog();
    const entry = catalog.books.find(b => b.id === bookId);
    if (!entry || !entry.data_url) throw new Error('这部作品目前还未上线译文。');
    currentBook = await loadBookIndex(entry);

    const hasBi = Boolean(currentBook.bilingual);
    document.getElementById('bilingualQuickBtn').hidden = !hasBi;
    document.getElementById('langModeGroup').hidden = !hasBi;

    const saved = getReadingProgress(currentBook.book_id);
    const startIdx = chParam !== null ? Number(chParam) : (saved?.ch ?? 0);
    renderToc();
    await openChapter(startIdx, true, pParam);
  } catch (err) {
    document.getElementById('chapterTitle').textContent = '读取失败';
    showToast('作品读取失败，', () => window.location.reload());
    document.getElementById('chapterBody').innerHTML =
      `<p class="para-zh">${escapeHtml(err.message)}</p>` +
      `<p class="para-zh"><a href="index.html">返回书目</a></p>`;
  }
}

init();
