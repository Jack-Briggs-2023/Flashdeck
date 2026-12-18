// Persistence layer. Saves the deck and presentation PDFs to the Flashdeck
// server so they survive reloads. If the server can't be reached, the app keeps
// working in memory and the user can fall back to a study pack file.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const raw = window.__API_BASE__ || '';
const unresolved = !raw || raw.startsWith('__PORT_');
const API = unresolved ? (LOCAL_HOSTS.has(location.hostname) ? 'http://localhost:8000' : null) : raw.replace(/\/$/, '');

const listeners = new Set();
let status = API ? 'idle' : 'offline';
let pending = 0;
export function onStatus(fn) { listeners.add(fn); fn(status); }
function setStatus(s) { status = s; listeners.forEach(fn => fn(s)); }

async function call(path, opts = {}) {
  if (!API) throw new Error('No save server');
  pending++; setStatus('saving');
  try {
    const res = await fetch(API + path, { credentials: 'same-origin', ...opts });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    pending--; if (!pending) setStatus('saved');
    return res;
  } catch (e) {
    pending--; setStatus('error');
    throw e;
  }
}

let cardTimer = null, lastCards = null;
export function saveCards(cards) {
  lastCards = cards;
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => {
    call('/api/cards', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cards: lastCards }) })
      .catch(e => console.warn('Saving cards failed', e));
  }, 300);
}

let progTimer = null, lastProgress = null;
export function saveProgress(progress) {
  lastProgress = progress;
  clearTimeout(progTimer);
  progTimer = setTimeout(() => {
    call('/api/progress', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ progress: lastProgress }) })
      .catch(e => console.warn('Saving progress failed', e));
  }, 400);
}

let metaTimer = null, lastMeta = null;
export function saveMeta(meta) {
  lastMeta = meta;
  clearTimeout(metaTimer);
  metaTimer = setTimeout(() => {
    call('/api/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meta: lastMeta }) })
      .catch(e => console.warn('Saving settings failed', e));
  }, 300);
}

// The hosting limits each request to about 10 MB, so bigger PDFs go up and
// come back in 4 MB parts.
const PART = 4 * 1024 * 1024;
async function withRetry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= tries) throw e; await new Promise(r => setTimeout(r, 600 * i)); }
  }
}
export async function savePdf(name, data) {
  const path = '/api/pdfs/' + encodeURIComponent(name);
  if (data.byteLength <= PART) {
    await withRetry(() => call(path, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: data }));
    return;
  }
  const upload = crypto.randomUUID();
  const total = Math.ceil(data.byteLength / PART);
  for (let i = 0; i < total; i++) {
    const body = data.slice(i * PART, (i + 1) * PART);
    await withRetry(() => call(`${path}/part?upload=${upload}&index=${i}&total=${total}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body }));
  }
}
async function loadPdf(name, size) {
  const path = API + '/api/pdfs/' + encodeURIComponent(name);
  const get = async url => { const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); };
  if (!size || size <= PART) return withRetry(() => get(path));
  const out = new Uint8Array(size);
  for (let off = 0; off < size; off += PART) {
    const chunk = new Uint8Array(await withRetry(() => get(`${path}?offset=${off}&length=${PART}`)));
    out.set(chunk, off);
  }
  return out.buffer;
}
export async function deletePdf(name) {
  await call('/api/pdfs/' + encodeURIComponent(name), { method: 'DELETE' }).catch(e => console.warn(e));
}

// Card pictures, stored one file per picture.
export async function saveImage(id, blob) {
  await call('/api/images/' + encodeURIComponent(id), { method: 'PUT', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
}
export async function loadImage(id) {
  if (!API) return null;
  try {
    const r = await fetch(API + '/api/images/' + encodeURIComponent(id), { credentials: 'same-origin' });
    return r.ok ? await r.blob() : null;
  } catch { return null; }
}
export async function deleteImage(id) {
  await call('/api/images/' + encodeURIComponent(id), { method: 'DELETE' }).catch(e => console.warn(e));
}

// Loads the saved deck plus every saved PDF.
export async function loadSaved() {
  if (!API) return { cards: [], progress: {}, meta: {}, pdfs: [] };
  setStatus('loading');
  try {
    const res = await fetch(API + '/api/state', { credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status);
    const st = await res.json();
    const pdfs = [];
    for (const p of st.presentations) {
      try { pdfs.push({ name: p.name, data: await loadPdf(p.name, p.size) }); }
      catch (e) { console.warn('Loading presentation failed', p.name, e); }
    }
    setStatus('saved');
    return { cards: st.cards || [], progress: st.progress || {}, meta: st.meta || {}, pdfs };
  } catch (e) {
    console.warn('Loading saved data failed', e);
    setStatus('error');
    return { cards: [], progress: {}, meta: {}, pdfs: [] };
  }
}

// ---------- Study pack file (backup that works anywhere) ----------
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}
export function buildPack(cards, pdfs, progress = {}, meta = {}, images = []) {
  return JSON.stringify({
    app: 'flashdeck', version: 2, savedAt: new Date().toISOString(),
    cards, progress, meta, presentations: pdfs.map(p => ({ name: p.name, data: toBase64(p.data) })),
    images: images.map(i => ({ id: i.id, type: i.type, data: toBase64(i.data) })),
  });
}
export function parsePack(text) {
  const pack = JSON.parse(text);
  if (pack.app !== 'flashdeck' || !Array.isArray(pack.cards)) throw new Error('Not a Flashdeck study pack');
  return { cards: pack.cards, progress: pack.progress || null, meta: pack.meta || null, pdfs: (pack.presentations || []).map(p => ({ name: p.name, data: fromBase64(p.data) })),
    images: (pack.images || []).map(i => ({ id: i.id, type: i.type, data: fromBase64(i.data) })) };
}
