// Card pictures: shrinking them, turning a PDF page into a picture, and
// keeping a small in-memory cache so each picture only downloads once.
import { saveImage, loadImage, deleteImage } from './storage.js?v=20261209c';
import { openPdf, pdfPageToBlob, canvasToBlob } from './presentations.js?v=20261209c';

const MAX_SIDE = 1600;
const cache = new Map(); // id -> { blob, url } | Promise
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
export const isImageName = n => IMAGE_EXT.test(n);
export const isPdfName = n => /\.pdf$/i.test(n);

// Shrinks a picture so its longest side is at most 1600px.
export async function shrinkImage(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch { throw new Error('That picture type isn’t supported. Use PNG, JPG or a PDF.'); }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close && bmp.close();
  return canvasToBlob(canvas);
}

// A file picked or pasted into a card form -> { blob, warning }.
// PDFs use their first page; a warning says so if there were more pages.
export async function fileToImage(file) {
  const name = file.name || '';
  if (file.type === 'application/pdf' || isPdfName(name)) {
    const doc = await openPdf(await file.arrayBuffer());
    try {
      const blob = await pdfPageToBlob(doc, 1, MAX_SIDE);
      const warning = doc.numPages > 1 ? `That PDF has ${doc.numPages} pages, so only the first page is used.` : '';
      return { blob, warning };
    } finally { doc.destroy(); }
  }
  if (!file.type.startsWith('image/') && !isImageName(name)) throw new Error('Pick a PNG, JPG or PDF file.');
  return { blob: await shrinkImage(file), warning: '' };
}

// Saves a picture and returns its id. Saving to the server happens in the background.
export function storeImage(blob, id = crypto.randomUUID()) {
  cache.set(id, { blob, url: URL.createObjectURL(blob) });
  saveImage(id, blob).catch(e => console.warn('Saving picture failed', e));
  return id;
}

async function entry(id) {
  const hit = cache.get(id);
  if (hit) return hit;
  const p = loadImage(id).then(blob => {
    if (!blob) { cache.delete(id); return null; }
    const e = { blob, url: URL.createObjectURL(blob) };
    cache.set(id, e); return e;
  });
  cache.set(id, p);
  return p;
}
export async function imageURL(id) { const e = id && await entry(id); return e ? e.url : null; }
export async function imageBlob(id) { const e = id && await entry(id); return e ? e.blob : null; }

export function forgetImage(id) {
  const e = cache.get(id);
  if (e && e.url) URL.revokeObjectURL(e.url);
  cache.delete(id);
  deleteImage(id);
}
