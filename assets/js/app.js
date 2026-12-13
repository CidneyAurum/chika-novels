import { copyText, escapeHtml as esc, getReadingProgress, loadCatalog, loadBookIndex } from './library.js';

const $ = id => document.getElementById(id);
const grid = $('bookGrid');
const search = $('catalogSearch');
const sections = document.querySelectorAll('[data-view]');
const prefKey = 'chika_reader_settings_v1';
const favKey = 'chika_favorites_v1';
const catalog = new Map();
const indexes = new Map();
let view = 'all';
let books = [];
let loaded = false;
let loadError = false;
let favorites = new Set();

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.remove('show'), 2400);
}

function getPref(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    showToast('浏览器未允许保存，当前选择仅在本页有效。');
  }
}

function applyPrefs(settings) {
  const dark = !settings?.theme || settings.theme === 'dark';
  document.body.dataset.theme = dark ? 'dark' : 'ivory';
  $('homeThemeToggle').setAttribute('aria-label', dark ? '切换至日间' : '切换至夜间');
  $('homeThemeToggle').querySelector('use').setAttribute('href', dark ? '#sun' : '#moon');
  for (const btn of document.querySelectorAll('[data-lang]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === (settings?.langMode || 'zh')));
  }
}

function changeSettings(patch) {
  const settings = { ...getPref(prefKey, {}), ...patch };
  applyPrefs(settings);
  savePref(prefKey, settings);
}

function syncPrefs() {
  applyPrefs(getPref(prefKey, {}));
  const ids = getPref(favKey, []);
  favorites = new Set(Array.isArray(ids) ? ids : []);
}

const url = (id, ch = 0) => `reader.html?book=${encodeURIComponent(id)}&ch=${ch}`;
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#${name}"/></svg>`;
const normalize = str => str.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
function matching(zh, jp = '') {
  const query = normalize(search.value);
  return !query || normalize(zh).includes(query) || normalize(jp).includes(query);
}

// Set just the paper color and preferred line breaks. Text comes from the catalog.
const bindings = {
  'ts-happy':       ['#abc9ce', [5]],
  'god-ruins':      ['#d0c2cc', [6, 8, 7]],
  'thirteen-sins':  ['#dfc7b5', [5]],
  'lying-mirror':   ['#b3c2da', [6]],
  'ts-omajinai':    ['#dfbdbf', [4]],
  'bright-girl':    ['#e7d6b2', [7]],
  'heal-saga':      ['#b0caba', [6, 7]],
  'goddess-inside': ['#c7c3d7', [5]]
};

function binding(book) {
  const [color, breaks] = bindings[book.id] || ['#c4ccd5', []];
  const chars = Array.from(book.title_zh);
  const lines = breaks.map(length => chars.splice(0, length).join(''));
  if (!breaks.length && chars.length > 6) {
    const length = Math.ceil(chars.length / Math.min(4, Math.ceil(chars.length / 7)));
    while (chars.length > length) lines.push(chars.splice(0, length).join(''));
  }
  if (chars.length) lines.push(chars.join(''));
  const longest = Math.max(...lines.map(line => Array.from(line).length));
  const size = Math.min(13, 74 / longest);
  return `<span class="volume" style="--cover:${color};--title-size:${size}cqw">
    <span class="back-board"></span>
    <span class="page-edge"></span>
    <span class="page-bottom"></span>
    <span class="cover-face">
      <span class="book-title">${lines.map(esc).join('<br>')}</span>
      <span class="imprint" lang="ja">${esc(book.author)}</span>
    </span>
  </span>`;
}

function bookEntry(book) {
  const { id, title_zh, title_jp, chapter_count, status, status_label } = book;
  const available = status === 'available' && book.data_url;
  const prog = getReadingProgress(id);
  const count = available ? status_label.replace(/（共.*?篇）/, '') : '待译';
  const favorite = favorites.has(id);
  const article = document.createElement('article');
  article.className = 'book-entry';
  article.dataset.id = id;
  article.innerHTML = `
    <h2>
      <button class="book-trigger" type="button" data-book="${esc(id)}" aria-haspopup="dialog"
        aria-label="${esc(title_zh)}，${esc(status_label)}" aria-controls="info-${esc(id)}">
        ${binding(book)}
        <span class="book-meta">${esc(count)} · ${chapter_count} 篇</span>
        ${prog ? `<span class="last-chapter">${esc(prog.title || '第 ' + (prog.ch + 1) + ' 篇')}</span>` : ''}
      </button>
    </h2>
    <dialog class="book-detail" id="info-${esc(id)}" aria-labelledby="title-${esc(id)}">
      <div class="detail-head">
        <h3 id="title-${esc(id)}">${esc(title_zh)}</h3>
        <button class="close-detail" type="button" aria-label="关闭" autofocus>×</button>
      </div>
      <div class="detail-body">
      <p class="original-name" lang="ja">${esc(title_jp)}</p>
      <div class="byline">
        <span>${esc(book.author)}</span><span>${esc(status_label)}</span>
        ${book.word_count_zh ? `<span>${(book.word_count_zh / 10000).toFixed(1)} 万字</span>` : ''}
        ${book.bilingual ? '<span>中日对照</span>' : ''}
      </div>
      <p class="synopsis">${esc(book.synopsis)}</p>
      ${prog ? `<p class="last-read">上次读到　${esc(prog.title)}</p>` : ''}
      <div class="actions">
        ${available ? `<a class="action-primary" href="${url(id, prog?.ch)}">${prog ? '继续阅读' : '开始阅读'}${icon('arrow')}</a>` : ''}
        ${prog && available ? `<a href="${url(id)}">从头读</a>` : ''}
        <button class="favorite" type="button" aria-pressed="${favorite}" data-favorite="${esc(id)}">
          ${icon('bookmark')}<span>${favorite ? '已收藏' : '收藏'}</span>
        </button>
        <button class="share-book" type="button" data-share="${esc(id)}">
          ${icon('share')}<span>分享</span>
        </button>
        ${book.source_url ? `<a class="original" href="${esc(book.source_url)}" target="_blank" rel="noopener noreferrer">原文${icon('external')}</a>` : ''}
      </div>
      ${available ? '<div class="contents" aria-live="polite"></div>' : ''}
      </div>
    </dialog>`;
  const dialog = article.querySelector('dialog');
  dialog.querySelector('.close-detail').onclick = () => dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  return article;
}

async function loadContents(slot, book) {
  slot.textContent = '正在读取目录…';
  const id = book.id;
  if (!indexes.has(id)) indexes.set(id, loadBookIndex(book));
  try {
    const { chapters } = await indexes.get(id);
    const current = getReadingProgress(id)?.ch;
    slot.innerHTML = `<div class="chapter-index">${chapters.map((c, i) =>
      `<a class="ch-link" href="${url(id, i)}" ${i === current ? 'aria-current="location"' : ''}>${esc(c.title_zh)}</a>`
    ).join('')}</div>`;
  } catch {
    indexes.delete(id);
    const retry = document.createElement('button');
    retry.textContent = '目录加载失败，点此重试';
    retry.onclick = () => loadContents(slot, book);
    slot.replaceChildren(retry);
  }
}

grid.addEventListener('click', e => {
  const trigger = e.target.closest('[data-book]');
  if (trigger) {
    const panel = $(trigger.getAttribute('aria-controls'));
    panel.showModal();
    panel.scrollTop = 0;
    const slot = panel.querySelector('.contents');
    if (slot && !slot.hasChildNodes()) loadContents(slot, catalog.get(trigger.dataset.book));
  }
  const favorite = e.target.closest('[data-favorite]');
  if (favorite) {
    const id = favorite.dataset.favorite;
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    savePref(favKey, [...favorites]);
    favorite.setAttribute('aria-pressed', String(favorites.has(id)));
    favorite.querySelector('span').textContent = favorites.has(id) ? '已收藏' : '收藏';
    if (view === 'saved') {
      favorite.closest('dialog').close();
      renderList();
    }
  }
  const share = e.target.closest('[data-share]');
  if (share) {
    const book = catalog.get(share.dataset.share);
    if (book) shareBook(book);
  }
});

async function shareBook(book) {
  const shareUrl = new URL(`index.html?book=${encodeURIComponent(book.id)}`, window.location.href).href;
  const text = `《${book.title_zh}》（${book.author}）\n${shareUrl}`;
  if (await copyText(text)) {
    showToast('已复制本书分享链接');
    return;
  }
  if (navigator.share) {
    try {
      await navigator.share({ title: `《${book.title_zh}》`, text: `《${book.title_zh}》（${book.author}）`, url: shareUrl });
      return;
    } catch {
      return;
    }
  }
  showToast('复制失败，请手动复制地址栏链接');
}

function openBookById(id) {
  const panel = $(`info-${id}`);
  const book = catalog.get(id);
  if (!panel || !book || panel.open) return;
  panel.showModal();
  panel.scrollTop = 0;
  const slot = panel.querySelector('.contents');
  if (slot && !slot.hasChildNodes()) loadContents(slot, book);
}

function empty(message, retry) {
  const slot = $('empty');
  slot.hidden = !message;
  slot.textContent = message;
  if (retry) {
    const button = document.createElement('button');
    button.textContent = '重试';
    button.onclick = retry;
    slot.appendChild(button);
  }
}

function renderList() {
  $('continue').hidden = true;
  $('bookCount').textContent = '';
  empty('');
  if (!loaded) {
    empty(loadError ? '书目加载失败。' : '正在读取书目…', loadError && fetchBooks);
    return;
  }
  const history = books.filter(b => b.data_url && getReadingProgress(b.id))
    .sort((a, b) => getReadingProgress(b.id).updatedAt - getReadingProgress(a.id).updatedAt);
  const source = view === 'history' ? history
    : view === 'saved' ? books.filter(b => favorites.has(b.id)) : books;
  const shown = source.filter(b => matching(b.title_zh, b.title_jp));
  if (view === 'all' && history.length && !search.value) {
    const book = history[0];
    const prog = getReadingProgress(book.id);
    const resume = $('continue');
    resume.href = url(book.id, prog.ch);
    resume.innerHTML = `<span>继续阅读</span><strong>${esc(book.title_zh)}</strong>${icon('arrow')}`;
    resume.hidden = false;
  }
  $('bookCount').textContent = shown.length + ' 部';
  grid.replaceChildren(...shown.map(bookEntry));
  if (!shown.length) {
    empty(search.value ? '没有匹配的书名。' : view === 'saved'
      ? '还没有收藏。展开书目后，点「收藏」即可加入。' : '还没有阅读记录。');
  }
}

async function fetchBooks() {
  loadError = false;
  grid.setAttribute('aria-busy', 'true');
  renderList();
  try {
    const data = await loadCatalog();
    books = data.books;
    for (const b of books) catalog.set(b.id, b);
    $('catalogMeta').textContent = '更新于 ' + data.updated_at;
    loaded = true;
  } catch {
    loadError = true;
  }
  grid.setAttribute('aria-busy', 'false');
  renderList();
  const initialBook = new URLSearchParams(location.search).get('book');
  if (initialBook && catalog.has(initialBook)) openBookById(initialBook);
}

function chooseView() {
  const hash = location.hash.slice(1);
  const active = Array.from(sections).find(link => link.dataset.view === hash) || sections[0];
  view = active.dataset.view;
  for (const link of sections) link.removeAttribute('aria-current');
  active.setAttribute('aria-current', 'page');
  active.appendChild($('bookCount'));
  search.value = '';
  renderList();
}

$('homeThemeToggle').onclick = () => changeSettings({
  theme: document.body.dataset.theme === 'dark' ? 'ivory' : 'dark'
});
document.querySelectorAll('[data-lang]').forEach(button => {
  button.onclick = () => changeSettings({ langMode: button.dataset.lang });
});
search.addEventListener('input', renderList);
window.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    search.focus();
    search.select();
  }
});
window.addEventListener('hashchange', () => {
  chooseView();
  window.scrollTo(0, 0);
});
function refresh() {
  syncPrefs();
  renderList();
}
window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
window.addEventListener('storage', refresh);
syncPrefs();
chooseView();
fetchBooks();
