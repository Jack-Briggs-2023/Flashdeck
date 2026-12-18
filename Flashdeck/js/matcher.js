// Finds the page in a presentation that best covers a card.
// Scores pages with TF-IDF style weighting on answer (x2) and question terms,
// plus a bonus for matching consecutive word pairs (phrases).
const STOP = new Set(('a an the and or but of to in on at for by with from as is are was were be been being it its this that these those ' +
  'what which who whom whose when where why how do does did can could should would will shall may might must not no yes than then ' +
  'there their they them we you your our i he she his her into over under about between during each per also such vs via if so').split(' '));

export function tokenize(s) {
  return (s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/).filter(w => w.length > 1 && !STOP.has(w)).map(stem);
}
function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

// pages: array of { tokens: string[], set: Set<string> }
export function buildIndex(pageTexts) {
  const pages = pageTexts.map(t => {
    const tokens = tokenize(t);
    const bigrams = new Set();
    for (let i = 0; i < tokens.length - 1; i++) bigrams.add(tokens[i] + ' ' + tokens[i + 1]);
    return { set: new Set(tokens), bigrams, len: tokens.length };
  });
  const df = new Map();
  for (const p of pages) for (const w of p.set) df.set(w, (df.get(w) || 0) + 1);
  return { pages, df, n: pages.length };
}

export function bestPage(index, question, answer) {
  if (!index || !index.n) return null;
  const terms = new Map();
  for (const w of tokenize(answer)) terms.set(w, (terms.get(w) || 0) + 2);
  for (const w of tokenize(question)) terms.set(w, (terms.get(w) || 0) + 1);
  const aTok = tokenize(answer), qTok = tokenize(question);
  const grams = new Set();
  for (const t of [aTok, qTok]) for (let i = 0; i < t.length - 1; i++) grams.add(t[i] + ' ' + t[i + 1]);

  let best = null, bestScore = 0;
  index.pages.forEach((p, i) => {
    if (!p.len) return;
    let s = 0;
    for (const [w, wt] of terms) if (p.set.has(w)) s += wt * Math.log(1 + index.n / index.df.get(w));
    for (const g of grams) if (p.bigrams.has(g)) s += 1.5;
    if (s > bestScore) { bestScore = s; best = i + 1; }
  });
  return best ? { page: best, score: bestScore } : null;
}
