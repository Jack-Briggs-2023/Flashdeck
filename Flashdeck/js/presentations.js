// Loads PDFs with PDF.js, extracts page text for matching, renders pages.
// PDF.js is bundled in /vendor and loaded only when a presentation is opened,
// so the rest of the app (CSV import, studying) works even if it fails to load.
import { buildIndex } from './matcher.js?v=20261209c';

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then(lib => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    }).catch(e => { pdfjsPromise = null; throw e; });
  }
  return pdfjsPromise;
}

export const presentations = new Map(); // name -> { name, doc, pages, index }

export async function addPresentation(name, arrayBuffer) {
  // PDF.js transfers the buffer to its worker, so give it a copy.
  const pdfjsLib = await loadPdfjs();
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
  const texts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    texts.push(content.items.map(it => it.str).join(' '));
  }
  const entry = { name, doc, data: arrayBuffer, pages: doc.numPages, index: buildIndex(texts) };
  presentations.set(name, entry);
  return entry;
}

export function removePresentation(name) {
  const p = presentations.get(name);
  if (p) p.doc.destroy();
  presentations.delete(name);
}

// Match a CSV "presentation" value to a loaded file (case-insensitive, extension optional).
export function findPresentation(ref) {
  if (!ref) return null;
  const norm = s => s.toLowerCase().replace(/\.pdf$/, '').trim();
  const r = norm(ref);
  for (const p of presentations.values()) if (norm(p.name) === r) return p;
  for (const p of presentations.values()) if (norm(p.name).includes(r) || r.includes(norm(p.name))) return p;
  return null;
}

// Turns one page of a PDF into a picture (used for card images).
// Pass an already-open doc to reuse it, or raw PDF bytes.
export async function openPdf(arrayBuffer) {
  const pdfjsLib = await loadPdfjs();
  return pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
}
export async function pdfPageToBlob(doc, pageNum = 1, maxSide = 1600) {
  const page = await doc.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const scale = maxSide / Math.max(base.width, base.height);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvasToBlob(canvas);
}
export async function canvasToBlob(canvas) {
  const as = (type, q) => new Promise(res => canvas.toBlob(res, type, q));
  let blob = await as('image/webp', 0.85);
  if (!blob || blob.type !== 'image/webp') blob = await as('image/jpeg', 0.88);
  return blob;
}

let renderTask = null;
export async function renderPage(entry, pageNum, canvas, maxWidth) {
  const page = await entry.doc.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.max(0.5, maxWidth / base.width);
  const vp = page.getViewport({ scale: scale * dpr });
  if (renderTask) { try { renderTask.cancel(); } catch {} }
  canvas.width = vp.width; canvas.height = vp.height;
  canvas.style.width = vp.width / dpr + 'px';
  renderTask = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
  try { await renderTask.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') throw e; }
}
