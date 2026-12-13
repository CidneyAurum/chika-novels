// Published books use a lightweight index and one file per chapter.
// Unbuilt checkouts retain their inline paragraphs.
async function readJson(url, signal) {
  const res = await fetch(url, { cache: 'no-cache', signal });
  if (!res.ok) {
    const error = new Error(`读取失败（HTTP ${res.status}）`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

export function loadCatalog() {
  return readJson('data/books.json');
}

function generatedDir(id) {
  return `data/generated/${encodeURIComponent(id)}/`;
}

export async function loadBookIndex(entry) {
  const tocUrl = generatedDir(entry.id) + 'toc.json';
  let book;
  try {
    book = await readJson(tocUrl);
  } catch (err) {
    // Only a missing generated index indicates a legacy checkout.
    if (err.status !== 404 || !entry.data_url || entry.data_url === tocUrl) throw err;
    book = await readJson(entry.data_url);
  }
  if (book.book_id !== entry.id || !Array.isArray(book.chapters) || !book.chapters.length) {
    throw new Error('作品目录无效。');
  }
  return book;
}

export async function loadChapter(book, index, signal) {
  const meta = book.chapters[index];
  if (Array.isArray(meta.paragraphs)) return meta;
  const chapter = await readJson(generatedDir(book.book_id) + (index + 1) + '.json', signal);
  if (chapter.id !== meta.id || !Array.isArray(chapter.paragraphs) || !chapter.paragraphs.length) {
    throw new Error('章节数据无效。');
  }
  return chapter;
}

export function chapterIndex(index, length) {
  return Number.isSafeInteger(index) ? Math.max(0, Math.min(length - 1, index)) : 0;
}

export function getReadingProgress(bookId) {
  try {
    const value = JSON.parse(localStorage.getItem(`chika_progress_${bookId}`) || 'null');
    return Number.isSafeInteger(value?.ch) && value.ch >= 0 ? value : null;
  } catch {
    return null;
  }
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for restricted webviews.
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, ta.value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function parseParaRange(raw, length) {
  if (!raw || !length) return null;
  const match = /^(\d+)(?:-(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const a = Number(match[1]);
  const b = match[2] !== undefined ? Number(match[2]) : a;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0) return null;
  const start = Math.min(a, b, length - 1);
  const end = Math.min(Math.max(a, b), length - 1);
  return { start, end };
}
