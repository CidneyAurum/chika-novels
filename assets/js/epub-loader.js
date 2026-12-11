/**
 * 零外部依赖纯前端 EPUB 解析器 & IndexedDB 本地书架存储
 * 使用浏览器原生 DecompressionStream('deflate-raw') 解压 ZIP，国内离线/直连 100% 可用
 */

const DB_NAME = 'chika_local_epub_db';
const STORE_NAME = 'books';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'book_id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalBook(bookObj) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(bookObj);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listLocalBooks() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getLocalBook(bookId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(bookId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalBook(bookId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- Minimal ZIP Reader (Store + Deflate) ---------- */
async function inflateRaw(uint8) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(uint8);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function unzipEntries(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('无效的 EPUB / ZIP 文件');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const map = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    map.set(name, async () => {
      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      if (method === 0) return slice;
      if (method === 8) return await inflateRaw(slice);
      throw new Error(`不支持的压缩方式: ${method}`);
    });
  }
  return map;
}

function resolvePath(baseDir, relPath) {
  const cleanRel = decodeURIComponent(relPath.split('#')[0]);
  if (!baseDir) return cleanRel.replace(/^\/+/, '');
  const parts = (baseDir + '/' + cleanRel).split('/');
  const out = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

export async function parseEpubFile(file) {
  const buf = await file.arrayBuffer();
  const entries = await unzipEntries(buf);
  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  // 1. Find OPF via META-INF/container.xml
  let opfPath = null;
  if (entries.has('META-INF/container.xml')) {
    const cBytes = await entries.get('META-INF/container.xml')();
    const cDoc = parser.parseFromString(decoder.decode(cBytes), 'application/xml');
    const rf = cDoc.querySelector('rootfile');
    if (rf) opfPath = rf.getAttribute('full-path');
  }
  if (!opfPath) {
    for (const k of entries.keys()) {
      if (k.endsWith('.opf')) { opfPath = k; break; }
    }
  }
  if (!opfPath || !entries.has(opfPath)) throw new Error('未找到 EPUB 的 OPF 目录文件');

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfXml = decoder.decode(await entries.get(opfPath)());
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const titleEl = opfDoc.querySelector('title') || opfDoc.getElementsByTagNameNS('*', 'title')[0];
  const creatorEl = opfDoc.querySelector('creator') || opfDoc.getElementsByTagNameNS('*', 'creator')[0];
  const title = (titleEl?.textContent || file.name.replace(/\.epub$/i, '')).trim();
  const author = (creatorEl?.textContent || '未知作者').trim();

  // Manifest & Spine
  const manifest = new Map();
  for (const item of opfDoc.querySelectorAll('manifest > item')) {
    manifest.set(item.getAttribute('id'), {
      href: item.getAttribute('href'),
      type: item.getAttribute('media-type') || ''
    });
  }

  const spineIds = [...opfDoc.querySelectorAll('spine > itemref')].map(ir => ir.getAttribute('idref'));
  const chapters = [];

  for (const idref of spineIds) {
    const info = manifest.get(idref);
    if (!info) continue;
    const full = resolvePath(opfDir, info.href);
    if (!entries.has(full)) continue;
    if (/nav|toc|cover/i.test(info.href) && chapters.length === 0) {
      // Skip pure navigation/cover boilerplate if it has very little text
      const testHtml = decoder.decode(await entries.get(full)());
      const testDoc = parser.parseFromString(testHtml, 'text/html');
      const txtLen = (testDoc.body?.textContent || '').replace(/\s+/g, '').length;
      if (txtLen < 120) continue;
    }

    const htmlStr = decoder.decode(await entries.get(full)());
    const doc = parser.parseFromString(htmlStr, 'text/html');
    const body = doc.body;
    if (!body) continue;

    // Extract title & paragraphs
    const heading = body.querySelector('h1, h2, h3');
    const pNodes = [...body.querySelectorAll('p')];
    const paras = [];
    for (const p of pNodes) {
      const text = p.textContent.replace(/^[\u3000\s]+/, '').trim();
      if (text) paras.push({ zh: text, jp: '' });
    }
    if (paras.length === 0) continue;

    const chTitle = (heading?.textContent || paras[0].zh.slice(0, 28) || `第 ${chapters.length + 1} 节`).trim();
    chapters.push({
      id: `local_ch_${chapters.length}`,
      index: chapters.length,
      title_zh: chTitle,
      title_jp: '',
      word_count_zh: paras.reduce((s, p) => s + p.zh.length, 0),
      paragraphs: paras
    });
  }

  if (chapters.length === 0) throw new Error('未能从该 EPUB 中解析出有效正文');

  const bookId = 'local-' + Math.abs(hashStr(title + file.size)).toString(36);
  return {
    book_id: bookId,
    title_zh: title,
    title_jp: '',
    author,
    bilingual: false,
    is_local: true,
    added_at: Date.now(),
    chapters
  };
}

function hashStr(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h) + str.charCodeAt(i);
    h |= 0;
  }
  return h;
}
