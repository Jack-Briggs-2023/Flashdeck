// CSV parsing (RFC 4180-ish: quoted fields, escaped quotes, newlines in quotes).
export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(f => f.trim() !== ''));
}

const ALIASES = {
  question: ['question', 'q', 'front', 'term', 'prompt'],
  answer: ['answer', 'a', 'back', 'definition', 'response'],
  presentation: ['presentation', 'slides', 'deck', 'pdf', 'file', 'source'],
  page: ['page', 'slide', 'page number', 'slide number'],
  topic: ['topic', 'chapter', 'unit', 'section', 'category', 'tag', 'tags'],
  class: ['class', 'course', 'subject', 'module'],
  image: ['image', 'picture', 'image page', 'picture page', 'image number', 'picture number', 'img', 'figure', 'photo'],
};

// Turn CSV rows into card objects. Works with or without a header row.
export function rowsToCards(rows) {
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  const idx = {};
  for (const [key, names] of Object.entries(ALIASES)) idx[key] = head.findIndex(h => names.includes(h));
  const hasHeader = idx.question !== -1 && idx.answer !== -1;
  if (!hasHeader) Object.assign(idx, { question: 0, answer: 1, presentation: 2, page: 3, topic: 4, class: 5, image: 6 });
  const body = hasHeader ? rows.slice(1) : rows;
  const get = (r, k) => (idx[k] >= 0 && r[idx[k]] != null ? r[idx[k]].trim() : '');
  return body
    .map(r => {
      const page = parseInt(get(r, 'page'), 10);
      return {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2),
        question: get(r, 'question'),
        answer: get(r, 'answer'),
        presentation: get(r, 'presentation'),
        page: Number.isFinite(page) && page > 0 ? page : null,
        topic: get(r, 'topic'),
        class: get(r, 'class'),
        imageRef: get(r, 'image'), // page number in the zip's PDF, or a picture's file name
      };
    })
    .filter(c => c.question && c.answer);
}

export const CSV_COLUMNS = ['question', 'answer', 'presentation', 'page', 'topic', 'class', 'image'];
// Header-only template, so a download never contains cards that aren't yours.
export const TEMPLATE_CSV = CSV_COLUMNS.join(',') + '\n';

const csvField = v => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
// Exports exactly the cards in the deck, in the same format Import CSV reads.
// imageName(card) gives the picture's file name in an exported zip ('' for none).
export function cardsToCSV(cards, imageName = () => '') {
  const value = (c, k) => (k === 'image' ? imageName(c) : c[k]);
  return TEMPLATE_CSV + cards.map(c => CSV_COLUMNS.map(k => csvField(value(c, k))).join(',')).join('\n') + (cards.length ? '\n' : '');
}
