// Study progress: per-card history that is remembered across sessions.
// Progress is keyed by the card's text (not its random id), so re-importing
// the same CSV keeps your history.
export const MASTER_STREAK = 3; // correct answers in a row to count as mastered

export function cardKey(card) {
  const norm = s => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(card.question) + '\u241f' + norm(card.answer);
}

// 'new' (never graded), 'missed' (missed before, not yet mastered),
// 'learning' (only right answers so far, not yet mastered), 'mastered'
export function cardStatus(p) {
  if (!p || !p.seen) return 'new';
  if (p.streak >= MASTER_STREAK) return 'mastered';
  if (p.wrong > 0) return 'missed';
  return 'learning';
}

export function applyResult(p, result) {
  const next = { seen: 0, right: 0, wrong: 0, streak: 0, ...(p || {}) };
  next.seen++;
  if (result === 'right') { next.right++; next.streak++; }
  else { next.wrong++; next.streak = 0; next.lastMissed = Date.now(); }
  next.last = Date.now();
  next.lastResult = result;
  return next;
}

export function summarize(cards, progress) {
  const out = { new: 0, learning: 0, missed: 0, mastered: 0 };
  for (const c of cards) out[cardStatus(progress[cardKey(c)])]++;
  return out;
}

// Cards missed before and not yet mastered, hardest first.
export function missedIndexes(cards, progress) {
  return cards
    .map((c, i) => ({ i, p: progress[cardKey(c)] }))
    .filter(({ p }) => cardStatus(p) === 'missed')
    .sort((a, b) => (b.p.wrong / b.p.seen) - (a.p.wrong / a.p.seen) || b.p.wrong - a.p.wrong)
    .map(x => x.i);
}

export function newIndexes(cards, progress) {
  return cards.map((c, i) => i).filter(i => cardStatus(progress[cardKey(cards[i])]) === 'new');
}

export function mostMissed(cards, progress, limit = 5) {
  return cards
    .map(c => ({ card: c, p: progress[cardKey(c)] }))
    .filter(x => x.p && x.p.wrong > 0)
    .sort((a, b) => b.p.wrong - a.p.wrong || (b.p.lastMissed || 0) - (a.p.lastMissed || 0))
    .slice(0, limit);
}
