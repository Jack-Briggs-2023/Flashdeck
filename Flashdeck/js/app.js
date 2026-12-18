import { parseCSV, rowsToCards, cardsToCSV } from './csv.js?v=20261209c';
import { saveCards, saveProgress, saveMeta, savePdf, deletePdf, loadSaved, onStatus, buildPack, parsePack } from './storage.js?v=20261209c';
import { AI_PROMPTS } from './prompts.js?v=20261209c';
import { cardKey, cardStatus, applyResult, summarize, missedIndexes, newIndexes, mostMissed, MASTER_STREAK } from './progress.js?v=20261209c';
import { presentations, addPresentation, removePresentation, findPresentation, renderPage, openPdf, pdfPageToBlob } from './presentations.js?v=20261209c';
import { bestPage } from './matcher.js?v=20261209c';
import { fileToImage, shrinkImage, storeImage, imageURL, imageBlob, forgetImage, isImageName, isPdfName } from './images.js?v=20261209c';
import { unzip, zipFiles } from './zip.js?v=20261209c';

const $ = id => document.getElementById(id);

// ---------- State ----------
const state = {
  cards: [],      // all cards in the deck
  order: [],      // indexes into cards for the current round
  pos: 0,         // position in order
  results: {},    // card id -> 'right' | 'wrong' (current round)
  before: {},     // card id -> progress snapshot before this round's grade (so regrading doesn't double count)
  progress: {},   // cardKey -> { seen, right, wrong, streak, last, lastResult, lastMissed } (all time)
  mode: 'all',    // 'all' | 'missed' | 'new'
  filters: { klass: '', topic: '', pres: '' }, // '' = any, NONE = not set
  sort: 'deck',
  presClass: {},  // presentation name -> class
  removed: {},    // cardKey -> card you removed (skipped on re-import)
  labels: {},     // 'deck:<file>' or 'pres:<name>' -> name you gave it
  emptyDecks: {}, // decks made with New deck that have no cards yet: name -> class
  flipped: false,
  reader: { entry: null, page: 1 },
};

// ---------- Helpers ----------
let toastTimer;
// toast('Saved') or toast('Removed', { label: 'Undo', fn }) for an action button.
function toast(msg, action) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('has-action', !!action);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
    b.onclick = () => { t.classList.remove('show'); action.fn(); };
    t.appendChild(b);
  }
  t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), action ? 7000 : 2800);
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function download(name, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
const current = () => state.cards[state.order[state.pos]];
const NONE = '__none__';
const ownClass = c => (c.class || '').trim();
const presClassOf = name => (name && state.presClass[name]) || '';
// A card's class: its own, or else the class of the presentation its answer is in.
const cardClass = c => ownClass(c) || presClassOf(presName(c));
const allClasses = () => uniqSorted([...state.cards.map(ownClass), ...Object.values(state.presClass), ...Object.values(state.emptyDecks)]);
function setPresClass(name, klass) {
  if (klass) state.presClass[name] = klass; else delete state.presClass[name];
  saveAllMeta();
}
const allMeta = () => ({ presClass: state.presClass, removed: state.removed, labels: state.labels, emptyDecks: state.emptyDecks });
const saveAllMeta = () => saveMeta(allMeta());

// ---------- Display names ----------
// Files keep their original names behind the scenes (so re-importing still
// matches), but show without the extension, or with the name you gave them.
const stripExt = s => (s || '').replace(/\.(pdf|csv|pptx?|key)$/i, '').trim() || s;
const deckLabel = file => state.labels['deck:' + file] || (file ? stripExt(file) : 'Added in Flashdeck');
const presLabel = name => state.labels['pres:' + name] || stripExt(name);
function setLabel(key, value, fallback) {
  const v = value.trim();
  if (!v || v === fallback) delete state.labels[key]; else state.labels[key] = v;
  saveAllMeta();
}

// Click the name to turn it into a text box. Enter or clicking away saves,
// Escape cancels. Hovering shows the full name.
function nameField(label, onSave, hint) {
  const wrap = document.createElement('span');
  wrap.className = 'name';
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'name-text';
  b.title = label;
  b.setAttribute('aria-label', `${label}. ${hint || 'Click to rename'}`);
  b.innerHTML = '<span class="name-label"></span><svg class="name-pencil" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>';
  b.querySelector('.name-label').textContent = label;
  b.onclick = () => {
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'name-input'; input.value = label;
    input.setAttribute('aria-label', 'New name');
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      if (save && input.value.trim() && input.value.trim() !== label) onSave(input.value.trim());
      else input.replaceWith(b);
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); b.focus(); }
    });
    input.addEventListener('blur', () => finish(true));
    b.replaceWith(input);
    input.focus(); input.select();
  };
  wrap.appendChild(b);
  return wrap;
}

// Shows about 3 boxes, then scrolls. Keeps the scroll spot across re-renders.
function capList(ul, top) {
  ul.style.maxHeight = '';
  ul.classList.remove('scrolls');
  const items = [...ul.children];
  if (items.length > 3 && items[0].offsetHeight) {
    const a = items[0].getBoundingClientRect(), c = items[2].getBoundingClientRect();
    // A box with an open form or card list gets enough room to show it whole.
    const open = items.filter(li => li.querySelector('.add-form, .deck-editor')).map(li => li.offsetHeight + 4);
    ul.style.maxHeight = `${Math.max(Math.ceil(c.bottom - a.top) + 2, ...open)}px`;
    ul.classList.add('scrolls');
  }
  ul.scrollTop = top || 0;
}
const cardTopic = c => (c.topic || '').trim();
const presName = c => { const s = locateSource(c); return s ? s.entry.name : ''; };
const filtersActive = () => Object.values(state.filters).some(Boolean);

// ---------- Rounds ----------
function startRound(indexes, mode = 'all') {
  state.order = indexes;
  state.mode = mode;
  state.pos = 0;
  state.results = {};
  state.before = {};
  state.flipped = false;
  closeReader();
  render();
}
// ---------- Filtering & sorting ----------
function matchesFilters(c) {
  const f = state.filters;
  const test = (want, have) => !want || (want === NONE ? !have : have === want);
  return test(f.klass, cardClass(c)) && test(f.topic, cardTopic(c)) && test(f.pres, f.pres ? presName(c) : '');
}

function baseIndexes(mode) {
  if (mode === 'missed') return missedIndexes(state.cards, state.progress); // hardest first
  if (mode === 'new') return newIndexes(state.cards, state.progress);
  return state.cards.map((_, i) => i);
}

function sortIndexes(idx) {
  const cards = state.cards, prog = i => state.progress[cardKey(cards[i])];
  const cmpText = (x, y) => (x || '\uffff').localeCompare(y || '\uffff', undefined, { numeric: true, sensitivity: 'base' });
  const by = {
    deck: null,
    topic: (i, j) => cmpText(cardClass(cards[i]), cardClass(cards[j])) || cmpText(cardTopic(cards[i]), cardTopic(cards[j])) || i - j,
    slides: (i, j) => {
      const si = locateSource(cards[i]), sj = locateSource(cards[j]);
      return cmpText(si && si.entry.name, sj && sj.entry.name) || ((si ? si.page : 1e9) - (sj ? sj.page : 1e9)) || i - j;
    },
    missed: (i, j) => {
      const pi = prog(i), pj = prog(j);
      const wi = pi ? pi.wrong : 0, wj = pj ? pj.wrong : 0;
      const ri = pi && pi.seen ? pi.wrong / pi.seen : 0, rj = pj && pj.seen ? pj.wrong / pj.seen : 0;
      return wj - wi || rj - ri || i - j;
    },
    stale: (i, j) => ((prog(i) && prog(i).last) || 0) - ((prog(j) && prog(j).last) || 0) || i - j,
  };
  if (state.sort === 'shuffle') return shuffle([...idx]);
  return by[state.sort] ? [...idx].sort(by[state.sort]) : idx;
}

const buildOrder = mode => sortIndexes(baseIndexes(mode).filter(i => matchesFilters(state.cards[i])));
const countFor = mode => baseIndexes(mode).filter(i => matchesFilters(state.cards[i])).length;

function startMode(mode, { quiet = false } = {}) {
  const idx = buildOrder(mode);
  if (!idx.length && mode !== 'all' && !filtersActive() && !quiet) {
    return toast(mode === 'missed' ? 'No missed cards right now. Nice work.' : 'You have studied every card at least once.');
  }
  startRound(idx, mode);
}
const startFullDeck = () => startMode('all');

// Adds cards to the deck. Cards with the same question and answer as an
// existing card update it instead of creating a duplicate.
function mergeCards(incoming) {
  const byKey = new Map(state.cards.map(c => [cardKey(c), c]));
  let added = 0, updated = 0, skipped = 0;
  for (const c of incoming) {
    if (state.removed[cardKey(c)]) { skipped++; continue; }
    const old = byKey.get(cardKey(c));
    if (old) {
      for (const f of ['presentation', 'page', 'topic', 'class', 'file', 'image']) if (c[f]) old[f] = c[f];
      updated++;
    } else {
      state.cards.push(c); byKey.set(cardKey(c), c); added++;
    }
  }
  return { added, updated, skipped };
}
function finishMerge(label) {
  saveCards(state.cards);
  state.filters = { klass: '', topic: '', pres: '' };
  startMode('all');
  renderLibrary();
  toast(label);
}

function setDeck(cards, label) {
  state.cards = cards;
  saveCards(cards);
  startFullDeck();
  renderLibrary();
  if (label) toast(label);
}

// ---------- Source lookup ----------
// Decide which presentation + page covers this card.
const sourceCache = new Map();
function locateSource(card) {
  if (!presentations.size) return null;
  const key = card.id + '|' + (card.presentation || '') + '|' + (card.page || '') + '|' + [...presentations.keys()].join('/');
  if (sourceCache.has(key)) return sourceCache.get(key);
  const result = findSource(card);
  if (sourceCache.size > 5000) sourceCache.clear();
  sourceCache.set(key, result);
  return result;
}
function findSource(card) {
  let entry = findPresentation(card.presentation);
  if (!entry && card.page && presentations.size === 1) entry = [...presentations.values()][0];
  if (entry) {
    if (card.page) return { entry, page: Math.min(card.page, entry.pages), how: 'Page from CSV' };
    const m = bestPage(entry.index, card.question, card.answer);
    return { entry, page: m ? m.page : 1, how: m ? 'Best match' : 'No match found' };
  }
  let best = null;
  for (const p of presentations.values()) {
    const m = bestPage(p.index, card.question, card.answer);
    if (m && (!best || m.score > best.score)) best = { entry: p, page: m.page, score: m.score, how: 'Best match' };
  }
  return best;
}

// ---------- Rendering ----------
function render() {
  const has = state.cards.length > 0;
  const done = has && state.pos >= state.order.length;
  $('emptyState').hidden = has;
  $('session').hidden = !has || done;
  updateReaderStudy();
  const empty = has && state.order.length === 0;
  $('doneState').hidden = !done || empty;
  if (!has) return;
  renderFilters();
  if (empty) {
    $('session').hidden = false;
    $('noMatch').hidden = false;
    $('noMatchText').textContent = filtersActive()
      ? (state.mode === 'all' ? 'No cards match these filters.' : `No ${state.mode === 'missed' ? 'missed' : 'unstudied'} cards match these filters.`)
      : (state.mode === 'missed' ? 'No missed cards right now.' : 'You have studied every card at least once.');
    $('noMatchClear').hidden = !filtersActive();
    ['cardStage', 'controls', 'sourceRow'].forEach(id => { $(id).hidden = true; });
    $('posLabel').textContent = '0 / 0';
    $('progressFill').style.width = '0';
    $('rightCount').textContent = '0'; $('wrongCount').textContent = '0';
    renderModes();
    return;
  }
  $('noMatch').hidden = true;
  ['cardStage', 'controls', 'sourceRow'].forEach(id => { $(id).hidden = false; });
  if (done) return renderDone();

  const card = current();
  const total = state.order.length;
  $('posLabel').textContent = `${state.pos + 1} / ${total}`;
  $('progressFill').style.width = `${(Object.keys(state.results).length / total) * 100}%`;
  const vals = Object.values(state.results);
  $('rightCount').textContent = vals.filter(v => v === 'right').length;
  $('wrongCount').textContent = vals.filter(v => v === 'wrong').length;

  renderModes();
  const p = state.progress[cardKey(card)];
  const st = cardStatus(p);
  const badge = $('cardBadge');
  badge.dataset.status = st;
  badge.textContent = st === 'new' ? 'New'
    : st === 'mastered' ? 'Mastered'
    : st === 'missed' ? `Missed ${p.wrong} of ${p.seen}`
    : `${p.streak} of ${MASTER_STREAK} in a row`;

  const tags = $('cardTags'); tags.innerHTML = '';
  for (const [text, cls] of [[cardClass(card), 'class'], [cardTopic(card), 'topic']]) {
    if (!text) continue;
    const s = document.createElement('span'); s.className = cls; s.textContent = text; tags.appendChild(s);
  }
  $('qText').textContent = card.question;
  showCardPicture(card);
  $('aText').textContent = card.answer;
  const el = $('card');
  el.classList.toggle('flipped', state.flipped);
  el.classList.toggle('result-right', state.results[card.id] === 'right');
  el.classList.toggle('result-wrong', state.results[card.id] === 'wrong');
  $('grade').classList.toggle('inactive', !state.flipped);
  $('prevBtn').disabled = state.pos === 0;

  const src = locateSource(card);
  $('sourceHint').textContent = src ? `${presLabel(src.entry.name)} · page ${src.page}` : (presentations.size ? '' : 'Import a presentation to link answers to slides');
  $('openSourceBtn').hidden = !src;
}

// The question side shows the card's picture on the left and the text on the right.
function showCardPicture(card) {
  const img = $('qImg'), fig = $('qFigure');
  const want = card.image || '';
  $('card').classList.toggle('has-image', !!want);
  fig.hidden = !want;
  $('zoomBtn').hidden = !want || state.flipped;
  if (img.dataset.id !== want) {
    img.dataset.id = want;
    img.removeAttribute('src');
    fig.classList.remove('missing');
  }
  // Always re-check the address: a picture can be freed and stored again under the same id.
  if (want) imageURL(want).then(u => {
    if (img.dataset.id !== want) return;
    if (u) { if (img.getAttribute('src') !== u) img.src = u; fig.classList.remove('missing'); }
    else fig.classList.add('missing');
  });
  img.alt = want ? `Picture for: ${card.question}` : '';
  // Load the next card's picture ahead of time.
  const next = state.cards[state.order[state.pos + 1]];
  if (next && next.image) imageURL(next.image);
}

function openLightbox() {
  const img = $('qImg');
  if (!img.src) return;
  $('lightboxImg').src = img.src;
  $('lightboxImg').alt = img.alt;
  $('lightbox').showModal();
}

function renderDone() {
  const total = state.order.length;
  const missed = state.order.filter(i => state.results[state.cards[i].id] === 'wrong').length;
  const right = total - missed;
  $('doneTitle').textContent = missed === 0 ? 'Perfect round' : 'Round complete';
  $('doneText').textContent = `You got ${right} of ${total} right${missed ? ` and missed ${missed}.` : '.'}`;
  $('reviewMissedBtn').hidden = missed === 0;
  const s = summarize(state.cards, state.progress);
  $('doneHistory').textContent = `Across all sessions: ${s.mastered} mastered, ${s.missed} still being missed, ${s.new} not studied yet.`;
  $('studyAllMissedBtn').hidden = s.missed === 0;
  closeReader();
}

function renderModes() {
  $('countAll').textContent = countFor('all');
  $('countMissed').textContent = countFor('missed');
  $('countNew').textContent = countFor('new');
  document.querySelectorAll('.mode').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === state.mode)));
}

function fillSelect(sel, anyLabel, values, hasNone, noneLabel, current, show = v => v) {
  const opts = [`<option value="">${anyLabel}</option>`];
  for (const v of values) opts.push(`<option value="${escapeAttr(v)}">${escapeHtml(show(v))}</option>`);
  if (hasNone) opts.push(`<option value="${NONE}">${noneLabel}</option>`);
  const html = opts.join('');
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  sel.value = current;
  if (sel.value !== current) sel.value = '';
  sel.classList.toggle('active', !!sel.value);
}
const escapeHtml = s => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const escapeAttr = escapeHtml;
const uniqSorted = arr => [...new Set(arr.filter(Boolean))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }));

function renderFilters() {
  const f = state.filters, cards = state.cards;
  const classes = uniqSorted(cards.map(cardClass));
  // Topic options narrow to the chosen class, so you only see that class's topics.
  const inClass = cards.filter(c => !f.klass || (f.klass === NONE ? !cardClass(c) : cardClass(c) === f.klass));
  const topics = uniqSorted(inClass.map(cardTopic));
  // With a class chosen, only list that class's presentations (or ones its cards use).
  const pres = [...presentations.keys()].filter(n => !f.klass
    || (f.klass === NONE ? !presClassOf(n) : presClassOf(n) === f.klass)
    || inClass.some(c => presName(c) === n));
  fillSelect($('fClass'), 'All classes', classes, cards.some(c => !cardClass(c)) && classes.length > 0, 'No class set', f.klass);
  fillSelect($('fTopic'), 'All topics', topics, inClass.some(c => !cardTopic(c)) && topics.length > 0, 'No topic set', f.topic);
  fillSelect($('fPres'), pres.length ? 'All presentations' : 'No presentations yet', pres, pres.length > 0, 'No matching slides', f.pres, presLabel);
  $('fPres').disabled = !pres.length;
  $('fSort').value = state.sort;
  $('clearFiltersBtn').hidden = !filtersActive();
}

// A real dropdown of your classes, plus "New class..." which reveals a text box.
function classPicker({ value, mixed, label, onPick }) {
  const wrap = document.createElement('span');
  wrap.className = 'class-picker';
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', label);
  const opts = [];
  if (mixed) opts.push(`<option value="__mixed" selected>Mixed (${escapeHtml(mixed)})</option>`);
  opts.push(`<option value="">No class</option>`);
  for (const c of allClasses()) opts.push(`<option value="${escapeAttr(c)}">${escapeHtml(c)}</option>`);
  opts.push(`<option value="__new">New class…</option>`);
  sel.innerHTML = opts.join('');
  if (!mixed) sel.value = value || '';
  const input = document.createElement('input');
  input.type = 'text'; input.placeholder = 'e.g. CIVE 270'; input.hidden = true;
  input.setAttribute('aria-label', 'New class name');
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'btn btn-small'; add.textContent = 'Add'; add.hidden = true;
  const prev = sel.value;
  const showNew = on => { input.hidden = add.hidden = !on; sel.hidden = on; if (on) input.focus(); };
  sel.addEventListener('change', () => {
    if (sel.value === '__new') return showNew(true);
    if (sel.value === '__mixed') return;
    onPick(sel.value);
  });
  const commit = () => {
    const v = input.value.trim();
    if (!v) { showNew(false); sel.value = prev; return; }
    onPick(v);
  };
  add.onclick = commit;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    if (e.key === 'Escape') { e.preventDefault(); input.value = ''; showNew(false); sel.value = prev; }
  });
  wrap.append(sel, input, add);
  return wrap;
}

function renderFiles() {
  const groups = new Map();
  for (const c of state.cards) {
    const k = c.file || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  // Decks made with New deck show up even before they have cards.
  for (const name of Object.keys(state.emptyDecks)) if (!groups.has(name)) groups.set(name, []);
  const ul = $('libFiles'); const top = ul.scrollTop; ul.innerHTML = '';
  for (const [file, cards] of groups) {
    const classes = uniqSorted(cards.map(ownClass));
    const li = document.createElement('li');
    li.innerHTML = `<span class="name"></span><span class="row"><span class="meta"></span><button class="link-btn btn-danger" type="button">Remove</button></span>
      <span class="class-edit"><span>Class</span></span>`;
    li.dataset.file = file;
    li.querySelector('.name').replaceWith(nameField(deckLabel(file), v => {
      setLabel('deck:' + file, v, file ? stripExt(file) : 'Added in Flashdeck');
      renderLibrary();
      toast(`Renamed to ${deckLabel(file)}`);
    }));
    li.querySelector('.meta').textContent = `${cards.length} card${cards.length === 1 ? '' : 's'}`;
    const allSame = classes.length === 1 && cards.every(c => ownClass(c) === classes[0]);
    const isEmpty = !cards.length;
    const deckClass = isEmpty ? (state.emptyDecks[file] || '') : (allSame ? classes[0] : '');
    li.querySelector('.class-edit').appendChild(classPicker({
      value: deckClass,
      mixed: classes.length > 1 ? classes.join(', ') : '',
      label: `Class for ${deckLabel(file)}`,
      onPick: v => {
        if (isEmpty) {
          state.emptyDecks[file] = v; saveAllMeta(); renderLibrary();
          return toast(v ? `${deckLabel(file)} is now in ${v}` : `Cleared class for ${deckLabel(file)}`);
        }
        for (const c of cards) c.class = v;
        saveCards(state.cards);
        renderLibrary(); render();
        toast(v ? `Set class to ${v} for ${cards.length} cards` : `Cleared class for ${cards.length} cards`);
      },
    }));
    const rm = li.querySelector('.row button');
    let armed = null;
    rm.onclick = () => {
      if (isEmpty) {
        delete state.emptyDecks[file]; delete state.labels['deck:' + file];
        addOpen.delete(file); drafts.delete(file);
        saveAllMeta(); renderLibrary();
        return toast(`Removed ${deckLabel(file)}`);
      }
      if (!armed) { rm.textContent = 'Click again to remove'; armed = setTimeout(() => { armed = null; rm.textContent = 'Remove'; }, 4000); return; }
      clearTimeout(armed);
      const gone = new Set(cards.map(c => c.id));
      state.cards = state.cards.filter(c => !gone.has(c.id));
      delete state.labels['deck:' + file]; delete state.emptyDecks[file];
      editOpen.delete(file); addOpen.delete(file);
      saveCards(state.cards); saveAllMeta();
      releaseImages(cards.map(c => c.image));
      startMode(state.mode, { quiet: true }); renderLibrary();
      toast(`Removed ${cards.length} cards`);
    };
    li.appendChild(addCardArea(file, deckClass, cards));
    ul.appendChild(li);
  }
  capList(ul, top);
}

// ---------- Card forms (add and edit) ----------
// The add form stays open between cards so you can add several in a row.
// Drafts survive Library re-renders (for example after changing a class).
const addOpen = new Set();
const drafts = new Map();
const editOpen = new Set();      // deck files whose card list is open
const editSearch = new Map();    // deck file -> search text
let editingId = null;            // card being edited

function cardFormHTML(uid, submitLabel) {
  const pres = [...presentations.keys()];
  return `
    <form class="add-form" novalidate>
      <label for="${uid}-q">Question</label>
      <textarea id="${uid}-q" name="question" rows="2" required></textarea>
      <span class="add-label">Picture <span class="add-label-note">optional, shows with the question</span></span>
      <div class="pic-field">
        <div class="pic-empty">
          <button class="btn btn-small" type="button" data-pic-pick>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>Add picture
          </button>
          <span class="pic-hint">PNG, JPG or PDF. You can also paste a screenshot.</span>
        </div>
        <div class="pic-filled" hidden>
          <img alt="Picture preview" />
          <span class="pic-actions">
            <button class="link-btn" type="button" data-pic-pick>Replace</button>
            <button class="link-btn btn-danger" type="button" data-pic-remove>Remove picture</button>
          </span>
        </div>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf" hidden data-pic-input />
        <p class="pic-note" hidden></p>
      </div>
      <label for="${uid}-a">Answer</label>
      <textarea id="${uid}-a" name="answer" rows="3" required></textarea>
      <div class="add-row">
        <span class="add-field"><label for="${uid}-t">Topic</label><input id="${uid}-t" name="topic" type="text" placeholder="Optional" /></span>
        <span class="add-field"><label for="${uid}-s">Slides</label>
          <select id="${uid}-s" name="presentation">
            <option value="">Find automatically</option>
            ${pres.map(n => `<option value="${escapeAttr(n)}">${escapeHtml(presLabel(n))}</option>`).join('')}
          </select></span>
        <span class="add-field page"><label for="${uid}-p">Page</label><input id="${uid}-p" name="page" type="number" min="1" inputmode="numeric" placeholder="–" /></span>
      </div>
      <p class="add-error" role="alert" hidden></p>
      <div class="add-actions">
        <button class="btn btn-small btn-primary" type="submit">${submitLabel}</button>
        <button class="link-btn" type="button" data-done></button>
      </div>
    </form>`;
}

const TEXT_FIELDS = ['question', 'answer', 'topic', 'presentation', 'page'];

// Wires up a card form. pic is { id, blob }: an existing saved picture, or a new one.
function wireCardForm(form, { values = {}, pic = { id: null, blob: null }, onChange, onSubmit, onDone, doneLabel }) {
  for (const k of TEXT_FIELDS) if (values[k] != null) form.elements[k].value = values[k];
  const field = form.querySelector('.pic-field');
  const input = field.querySelector('[data-pic-input]');
  const note = field.querySelector('.pic-note');
  const preview = field.querySelector('.pic-filled img');
  const submit = form.querySelector('[type=submit]');
  let busy = false, previewUrl = null;
  const showNote = (text, isError) => { note.textContent = text; note.hidden = !text; note.classList.toggle('error', !!isError); };
  const showPic = async () => {
    const has = !!(pic.blob || pic.id);
    field.querySelector('.pic-empty').hidden = has;
    field.querySelector('.pic-filled').hidden = !has;
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    if (pic.blob) preview.src = previewUrl = URL.createObjectURL(pic.blob);
    else if (pic.id) { const u = await imageURL(pic.id); if (u) preview.src = u; }
    else preview.removeAttribute('src');
  };
  const takeFile = async file => {
    if (!file || busy) return;
    busy = true; submit.disabled = true; showNote('Preparing picture…');
    try {
      const { blob, warning } = await fileToImage(file);
      pic.blob = blob; pic.id = null;
      showNote(warning);
      await showPic();
      onChange && onChange();
    } catch (e) {
      console.error(e); showNote(e.message || 'That file couldn’t be used as a picture.', true);
    } finally { busy = false; submit.disabled = false; }
  };
  field.querySelectorAll('[data-pic-pick]').forEach(b => { b.onclick = () => input.click(); });
  input.addEventListener('change', () => { takeFile(input.files[0]); input.value = ''; });
  field.querySelector('[data-pic-remove]').onclick = () => { pic.blob = null; pic.id = null; showNote(''); showPic(); onChange && onChange(); };
  // Dropping a file here sets the picture instead of importing it.
  field.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); field.classList.add('drag'); });
  field.addEventListener('dragleave', () => field.classList.remove('drag'));
  field.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation(); field.classList.remove('drag');
    takeFile(e.dataTransfer.files[0]);
  });
  form.addEventListener('paste', e => {
    const file = [...(e.clipboardData ? e.clipboardData.files : [])].find(f => f.type.startsWith('image/') || f.type === 'application/pdf');
    if (file) { e.preventDefault(); takeFile(file); }
  });
  if (onChange) form.addEventListener('input', onChange);
  form.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); }
  });
  const done = form.querySelector('[data-done]');
  done.textContent = doneLabel; done.onclick = onDone;
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (busy) return;
    const err = form.querySelector('.add-error');
    const q = form.elements.question.value.trim(), a = form.elements.answer.value.trim();
    if (!q || !a) {
      err.textContent = !q ? 'Add a question first.' : 'Add an answer first.'; err.hidden = false;
      (!q ? form.elements.question : form.elements.answer).focus();
      return;
    }
    const page = parseInt(form.elements.page.value, 10);
    const fields = {
      question: q, answer: a,
      presentation: form.elements.presentation.value, page: page > 0 ? page : null,
      topic: form.elements.topic.value.trim(),
    };
    const problem = onSubmit(fields, pic);
    if (problem) { err.textContent = problem; err.hidden = false; }
  });
  showPic();
  return { values: () => Object.fromEntries(TEXT_FIELDS.map(k => [k, form.elements[k].value])) };
}

// Turns the form's picture into a saved image id (or none).
const commitPic = pic => (pic.blob ? storeImage(pic.blob) : pic.id || '');

// Deletes saved pictures that no card (or removed card, for Undo) uses anymore.
function releaseImages(ids) {
  const used = new Set([...state.cards, ...Object.values(state.removed)].map(c => c.image).filter(Boolean));
  for (const id of new Set(ids)) if (id && !used.has(id)) forgetImage(id);
}

function addCardArea(file, klass, cards) {
  const wrap = document.createElement('div');
  wrap.className = 'add-card';
  if (editOpen.has(file) && cards.length) { wrap.appendChild(deckEditor(file, cards)); return wrap; }
  if (!addOpen.has(file)) {
    const bar = document.createElement('div');
    bar.className = 'deck-actions';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn btn-small add-card-open';
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add card';
    b.onclick = () => { addOpen.add(file); editOpen.delete(file); renderFiles(); };
    bar.appendChild(b);
    if (cards.length) {
      const e = document.createElement('button');
      e.type = 'button'; e.className = 'btn btn-small edit-cards-open';
      e.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/></svg>Edit cards';
      e.onclick = () => { editOpen.add(file); addOpen.delete(file); editingId = null; renderFiles(); };
      bar.appendChild(e);
    }
    wrap.appendChild(bar);
    return wrap;
  }
  const d = drafts.get(file) || {};
  const uid = 'add-' + Math.random().toString(36).slice(2, 8);
  wrap.innerHTML = cardFormHTML(uid, 'Add card');
  const form = wrap.querySelector('form');
  const pic = d.pic || { id: null, blob: null };
  const ctl = wireCardForm(form, {
    values: d, pic, doneLabel: 'Done',
    onChange: () => drafts.set(file, { ...ctl.values(), pic }),
    onDone: () => { addOpen.delete(file); drafts.delete(file); renderFiles(); },
    onSubmit: fields => {
      const card = { id: crypto.randomUUID(), ...fields, class: klass, file, image: '' };
      const key = cardKey(card);
      if (state.cards.some(c => cardKey(c) === key)) return 'That card is already in your deck.';
      card.image = commitPic(pic);
      delete state.removed[key];
      delete state.emptyDecks[file]; // it has a card now, so it's a normal deck
      state.cards.push(card);
      const idx = state.cards.length - 1;
      // Show it in the current round too, if it fits the current filters.
      if (state.mode !== 'missed' && matchesFilters(card)) state.order.push(idx);
      saveCards(state.cards); saveAllMeta();
      // Keep the topic and slides for the next card; clear the rest.
      drafts.set(file, { topic: card.topic, presentation: card.presentation });
      renderFiles(); renderProgress(); renderClasses(); render();
      $('libDeck').textContent = `${state.cards.length} card${state.cards.length === 1 ? '' : 's'} loaded.`;
      const box = [...$('libFiles').children].find(li => li.dataset.file === file);
      if (box && box.querySelector('.add-form')) box.querySelector('.add-form').elements.question.focus();
      toast(`Card added to ${deckLabel(file)}`);
      return '';
    },
  });
  requestAnimationFrame(() => { if (!d.question) form.elements.question.focus(); });
  return wrap;
}

// ---------- Editing a deck's cards ----------
function deckEditor(file, cards) {
  const box = document.createElement('div');
  box.className = 'deck-editor';
  box.innerHTML = `
    <div class="deck-editor-head">
      <input type="search" placeholder="Search this deck" aria-label="Search cards in ${escapeAttr(deckLabel(file))}" />
      <button class="link-btn" type="button" data-close>Done</button>
    </div>
    <ul class="deck-cards"></ul>`;
  const search = box.querySelector('input');
  search.value = editSearch.get(file) || '';
  const list = box.querySelector('.deck-cards');
  const fill = () => {
    const q = search.value.trim().toLowerCase();
    const shown = cards.filter(c => !q || (c.question + ' ' + c.answer + ' ' + (c.topic || '')).toLowerCase().includes(q));
    list.innerHTML = '';
    if (!shown.length) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'No cards match.'; list.appendChild(li); }
    for (const c of shown) list.appendChild(c.id === editingId ? editRow(c) : cardRow(c));
  };
  search.addEventListener('input', () => { editSearch.set(file, search.value); fill(); });
  box.querySelector('[data-close]').onclick = () => { editOpen.delete(file); editSearch.delete(file); editingId = null; renderFiles(); };
  fill();
  return box;
}

function cardRow(c) {
  const li = document.createElement('li');
  li.className = 'deck-card';
  li.innerHTML = `<span class="thumb" aria-hidden="true"></span><span class="q"></span>
    <span class="deck-card-actions"><button class="link-btn" type="button" data-edit>Edit</button><button class="link-btn btn-danger" type="button" data-del>Delete</button></span>`;
  li.querySelector('.q').textContent = c.question;
  li.querySelector('.q').title = c.question;
  const th = li.querySelector('.thumb');
  if (c.image) imageURL(c.image).then(u => { if (u) { const im = new Image(); im.alt = ''; im.src = u; th.appendChild(im); } });
  else th.remove();
  li.querySelector('[data-edit]').setAttribute('aria-label', `Edit card: ${c.question}`);
  li.querySelector('[data-del]').setAttribute('aria-label', `Delete card: ${c.question}`);
  li.querySelector('[data-edit]').onclick = () => { editingId = c.id; renderFiles(); };
  li.querySelector('[data-del]').onclick = () => deleteCard(c);
  return li;
}

function editRow(card) {
  const li = document.createElement('li');
  li.className = 'deck-card editing';
  li.innerHTML = cardFormHTML('edit-' + card.id.slice(0, 8), 'Save changes');
  const form = li.querySelector('form');
  const pic = { id: card.image || null, blob: null };
  wireCardForm(form, {
    values: { ...card, page: card.page || '' }, pic, doneLabel: 'Cancel',
    onDone: () => { editingId = null; renderFiles(); },
    onSubmit: fields => {
      const oldKey = cardKey(card), newKey = cardKey({ ...card, ...fields });
      if (newKey !== oldKey && state.cards.some(c => c !== card && cardKey(c) === newKey)) return 'Another card already has that question and answer.';
      const oldImage = card.image;
      Object.assign(card, fields, { image: commitPic(pic) });
      // Keep the card's study history when its text changes.
      if (newKey !== oldKey && state.progress[oldKey] && !state.progress[newKey]) {
        state.progress[newKey] = state.progress[oldKey]; delete state.progress[oldKey];
        saveProgress(state.progress);
      }
      sourceCache.clear();
      saveCards(state.cards);
      if (oldImage !== card.image) releaseImages([oldImage]);
      editingId = null;
      renderLibrary(); render();
      toast('Card saved');
      return '';
    },
  });
  requestAnimationFrame(() => form.elements.question.focus());
  return li;
}

// Deletes a card from the deck (with Undo). Like Remove card on the study
// screen, it's remembered so re-importing the same CSV won't bring it back.
function deleteCard(card) {
  const idx = state.cards.indexOf(card);
  if (idx < 0) return;
  const key = cardKey(card);
  const wasCurrent = current() === card;
  const opos = state.order.indexOf(idx);
  state.cards.splice(idx, 1);
  if (opos >= 0 && opos < state.pos) state.pos--;
  state.order = state.order.filter(i => i !== idx).map(i => (i > idx ? i - 1 : i));
  if (wasCurrent) state.flipped = false;
  state.removed[key] = card;
  saveCards(state.cards); saveAllMeta();
  renderLibrary(); render();
  toast('Card deleted', { label: 'Undo', fn: () => {
    delete state.removed[key];
    state.cards.splice(idx, 0, card);
    state.order = state.order.map(i => (i >= idx ? i + 1 : i));
    saveCards(state.cards); saveAllMeta();
    renderLibrary(); render();
    toast('Card restored');
  } });
}

function renderProgress() {
  const s = summarize(state.cards, state.progress);
  const items = [['mastered', 'Mastered'], ['learning', 'Learning'], ['missed', 'Missed before'], ['new', 'Not studied']];
  $('progressSummary').innerHTML = items.map(([k, label]) => `<span class="item"><i class="s-${k}"></i><b>${s[k]}</b> ${label}</span>`).join('');
  const top = mostMissed(state.cards, state.progress);
  $('mostMissedWrap').hidden = !top.length;
  const ol = $('mostMissed'); ol.innerHTML = '';
  for (const { card, p } of top) {
    const li = document.createElement('li');
    li.textContent = card.question;
    const sp = document.createElement('span');
    sp.textContent = `missed ${p.wrong}×`;
    li.appendChild(sp); ol.appendChild(li);
  }
  $('resetProgressBtn').hidden = !Object.keys(state.progress).length;
}

function renderLibrary() {
  const n = state.cards.length;
  $('libDeck').textContent = n ? `${n} card${n === 1 ? '' : 's'} loaded.` : 'No cards yet. Import a CSV or make a new deck.';
  $('clearDeckBtn').hidden = !n;
  const nRemoved = Object.keys(state.removed).length;
  $('removedRow').hidden = !nRemoved;
  $('removedText').textContent = `${nRemoved} card${nRemoved === 1 ? '' : 's'} you removed won't come back when you re-import.`;
  $('templateBtn').textContent = !n ? 'Download blank CSV template' : state.cards.some(c => c.image) ? 'Export deck as ZIP' : 'Export deck as CSV';
  renderFiles();
  renderProgress();
  renderClasses();
  const ul = $('libPdfs');
  const top = ul.scrollTop;
  ul.innerHTML = '';
  if (!presentations.size) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="muted">No presentations yet.</span>';
    ul.appendChild(li);
  }
  for (const p of presentations.values()) {
    const li = document.createElement('li');
    const missed = missedFor(p.name);
    li.innerHTML = `<span class="name"></span><span class="row"><span class="meta">${p.pages} pages</span>${p.unsaved ? '<span class="meta not-saved" title="This presentation could not be saved. Save a study pack to keep it.">Not saved</span>' : ''}<button class="link-btn" type="button">Open</button><button class="link-btn btn-danger" type="button">Remove</button></span>
      <span class="class-edit"><span>Class</span></span>
      <button class="btn btn-small study-pres" type="button"></button>`;
    const label = presLabel(p.name);
    const nameEl = nameField(label, v => {
      setLabel('pres:' + p.name, v, stripExt(p.name));
      renderLibrary(); render();
      if (state.reader.entry === p) $('readerName').textContent = presLabel(p.name);
      toast(`Renamed to ${presLabel(p.name)}`);
    });
    li.querySelector('.name').replaceWith(nameEl);
    const pc = presClassOf(p.name);
    if (pc) {
      const chip = document.createElement('span'); chip.className = 'class-chip'; chip.textContent = pc;
      nameEl.appendChild(chip);
    }
    li.querySelector('.class-edit').appendChild(classPicker({
      value: pc, label: `Class for ${label}`,
      onPick: v => {
        setPresClass(p.name, v);
        renderLibrary(); render();
        toast(v ? `${label} is now in ${v}` : `Removed ${label} from its class`);
      },
    }));
    const [openB, rmB] = li.querySelectorAll('.row button');
    const studyB = li.querySelector('.study-pres');
    studyB.textContent = missed ? `Study this presentation (${missed} missed)` : 'Study this presentation';
    studyB.onclick = () => studyPresentation(p.name);
    openB.onclick = () => { closeLibrary(); openReader(p, 1, ''); };
    rmB.onclick = async () => {
      removePresentation(p.name); await deletePdf(p.name);
      if (state.presClass[p.name]) setPresClass(p.name, '');
      if (state.labels['pres:' + p.name]) { delete state.labels['pres:' + p.name]; saveAllMeta(); }
      if (state.reader.entry === p) closeReader();
      renderLibrary(); render();
    };
    ul.appendChild(li);
  }
  capList(ul, top);
}

// ---------- Classes ----------
// Rename fixes a typo everywhere; remove takes the class off its cards and
// presentations (with Undo). Cards and slides themselves are never deleted.
function renderClasses() {
  const ul = $('libClasses');
  const top = ul.scrollTop;
  ul.innerHTML = '';
  const classes = allClasses();
  if (!classes.length) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="muted">No classes yet. Pick one from a deck or presentation’s Class dropdown.</span>';
    ul.appendChild(li);
  }
  for (const k of classes) {
    const nCards = state.cards.filter(c => ownClass(c) === k).length;
    const nPres = Object.values(state.presClass).filter(v => v === k).length;
    const li = document.createElement('li');
    li.appendChild(nameField(k, v => renameClass(k, v), 'Click to rename this class'));
    const row = document.createElement('span'); row.className = 'row';
    const parts = [];
    if (nCards) parts.push(`${nCards} card${nCards === 1 ? '' : 's'}`);
    if (nPres) parts.push(`${nPres} presentation${nPres === 1 ? '' : 's'}`);
    const nEmpty = Object.values(state.emptyDecks).filter(v => v === k).length;
    if (nEmpty) parts.push(`${nEmpty} empty deck${nEmpty === 1 ? '' : 's'}`);
    row.innerHTML = `<span class="meta"></span><button class="link-btn btn-danger class-remove" type="button">Remove</button>`;
    row.querySelector('.meta').textContent = parts.join(' · ');
    row.querySelector('.class-remove').setAttribute('aria-label', `Remove class ${k}`);
    row.querySelector('.class-remove').onclick = () => removeClass(k);
    li.appendChild(row);
    ul.appendChild(li);
  }
  capList(ul, top);
}

function renameClass(from, to) {
  const t = to.trim();
  if (!t || t === from) return renderLibrary();
  for (const c of state.cards) if (ownClass(c) === from) c.class = t;
  for (const [n, v] of Object.entries(state.presClass)) if (v === from) state.presClass[n] = t;
  for (const [n, v] of Object.entries(state.emptyDecks)) if (v === from) state.emptyDecks[n] = t;
  if (state.filters.klass === from) state.filters.klass = t;
  saveCards(state.cards); saveAllMeta();
  renderLibrary(); render();
  toast(`Renamed ${from} to ${t}`);
}

function removeClass(k) {
  const cards = state.cards.filter(c => ownClass(c) === k);
  const pres = Object.keys(state.presClass).filter(n => state.presClass[n] === k);
  for (const c of cards) c.class = '';
  for (const n of pres) delete state.presClass[n];
  const decks = Object.keys(state.emptyDecks).filter(n => state.emptyDecks[n] === k);
  for (const n of decks) state.emptyDecks[n] = '';
  const hadFilter = state.filters.klass === k;
  saveCards(state.cards); saveAllMeta();
  if (hadFilter) { state.filters.klass = ''; state.filters.topic = ''; startMode(state.mode, { quiet: true }); }
  renderLibrary(); render();
  toast(`Removed class ${k}`, { label: 'Undo', fn: () => {
    for (const c of cards) c.class = k;
    for (const n of pres) state.presClass[n] = k;
    for (const n of decks) if (n in state.emptyDecks) state.emptyDecks[n] = k;
    saveCards(state.cards); saveAllMeta();
    renderLibrary(); render();
    toast(`Restored class ${k}`);
  } });
}

// ---------- Removing cards ----------
// Takes the current card out of the deck right away, with Undo. Removed cards
// are remembered so re-importing the same CSV doesn't bring them back.
function removeCurrent() {
  const card = current();
  if (!card) return;
  const idx = state.order[state.pos], pos = state.pos;
  const key = cardKey(card);
  const result = state.results[card.id], before = state.before[card.id];
  state.cards.splice(idx, 1);
  state.order = state.order.filter(i => i !== idx).map(i => (i > idx ? i - 1 : i));
  delete state.results[card.id]; delete state.before[card.id];
  state.removed[key] = card;
  state.flipped = false;
  if (state.reader.entry) closeReader();
  saveCards(state.cards); saveAllMeta();
  render(); renderLibrary();
  toast('Card removed from your deck', { label: 'Undo', fn: () => {
    state.cards.splice(idx, 0, card);
    state.order = state.order.map(i => (i >= idx ? i + 1 : i));
    state.order.splice(pos, 0, idx);
    if (result) state.results[card.id] = result;
    if (before !== undefined) state.before[card.id] = before;
    delete state.removed[key];
    state.pos = pos; state.flipped = false;
    saveCards(state.cards); saveAllMeta();
    render(); renderLibrary();
    toast('Card restored');
  } });
}

function restoreRemoved() {
  const cards = Object.values(state.removed);
  state.removed = {};
  const { added } = mergeCards(cards);
  saveAllMeta();
  finishMerge(`Restored ${added} card${added === 1 ? '' : 's'}`);
}

// ---------- Card actions ----------
function flip() { state.flipped = !state.flipped; render(); }
function go(delta) {
  const next = state.pos + delta;
  if (next < 0) return;
  state.pos = Math.min(next, state.order.length);
  state.flipped = false;
  closeReader();
  render();
}
function grade(result) {
  if (!state.flipped) return;
  const card = current();
  if (state.results[card.id] !== result) {
    const key = cardKey(card);
    if (!(card.id in state.before)) state.before[card.id] = state.progress[key];
    // Regrading in the same round replaces the earlier grade instead of adding to it.
    state.progress[key] = applyResult(state.before[card.id], result);
    saveProgress(state.progress);
    if ($('library').hidden) renderProgress(); else renderLibrary();
  }
  state.results[card.id] = result;
  if (result === 'wrong') {
    render();
    const src = locateSource(card);
    if (src) openReader(src.entry, src.page, src.how);
    else if (!presentations.size) toast('Import a presentation to see the related slide when you miss a card.');
    else toast('Could not find a matching page for this card.');
  } else {
    render();
    setTimeout(() => go(1), 350);
  }
}

function closeLibrary() { $('library').hidden = true; $('libraryBtn').setAttribute('aria-expanded', 'false'); }

// Only the progress for cards that are in the deck right now.
function deckProgress() {
  const out = {};
  for (const c of state.cards) { const k = cardKey(c); if (state.progress[k]) out[k] = state.progress[k]; }
  return out;
}

// ---------- Study one presentation ----------
const missedFor = name => missedIndexes(state.cards, state.progress).filter(i => presName(state.cards[i]) === name).length;

// Opens a round of every missed card whose answer lives in this
// presentation, in slide order so it reads like a review of the deck.
function studyPresentation(name) {
  const missed = missedFor(name);
  if (!missed) {
    const total = state.cards.filter(c => presName(c) === name).length;
    return toast(total ? `No missed cards for ${presLabel(name)} right now. Nice work.` : `No cards are matched to ${presLabel(name)} yet.`);
  }
  state.filters = { klass: '', topic: '', pres: name };
  state.sort = 'slides';
  closeLibrary();
  startMode('missed');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast(`Studying ${missed} missed card${missed === 1 ? '' : 's'} from ${presLabel(name)}`);
}

function updateReaderStudy() {
  const entry = state.reader.entry;
  if (!entry) return;
  const n = missedFor(entry.name);
  const btn = $('readerStudy');
  btn.textContent = n ? `Study this presentation (${n} missed)` : 'Study this presentation';
}

// ---------- Reader ----------
async function openReader(entry, page, how) {
  state.reader = { entry, page };
  $('reader').hidden = false;
  $('readerName').textContent = presLabel(entry.name);
  $('readerName').title = presLabel(entry.name);
  $('readerBadge').textContent = how || '';
  $('readerClass').textContent = presClassOf(entry.name);
  updateReaderStudy();
  $('pgTotal').textContent = entry.pages;
  await showPage(page);
  if (window.matchMedia('(max-width: 900px)').matches) $('reader').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function showPage(page) {
  const { entry } = state.reader;
  if (!entry) return;
  page = Math.max(1, Math.min(page, entry.pages));
  state.reader.page = page;
  $('pgInput').value = page;
  $('pgPrev').disabled = page <= 1;
  $('pgNext').disabled = page >= entry.pages;
  const body = $('readerBody');
  const width = body.clientWidth - 32;
  try {
    $('readerMsg').hidden = true;
    await renderPage(entry, page, $('pdfCanvas'), Math.max(240, width));
  } catch (e) {
    console.error(e);
    $('readerMsg').textContent = 'This page could not be displayed.';
    $('readerMsg').hidden = false;
  }
}
function closeReader() { $('reader').hidden = true; state.reader.entry = null; }

// ---------- Imports ----------
async function importCSV(file) {
  try {
    const cards = rowsToCards(parseCSV(await file.text()));
    if (!cards.length) return toast('No cards found. The CSV needs question and answer columns.');
    const wantsPics = cards.filter(c => c.imageRef && c.imageRef !== '0').length;
    cards.forEach(c => { delete c.imageRef; });
    const { added, updated, skipped } = mergeCards(cards.map(c => ({ ...c, file: file.name })));
    finishMerge((added ? `Added ${added} card${added === 1 ? '' : 's'} from ${deckLabel(file.name)}` : `No new cards in ${deckLabel(file.name)}`)
      + (updated ? `, updated ${updated} already in your deck` : '')
      + (skipped ? `, skipped ${skipped} you removed` : '')
      + (wantsPics ? `. ${wantsPics} card${wantsPics === 1 ? ' lists a picture' : 's list pictures'}; import the CSV in a zip with its PDF to add them.` : ''));
  } catch (e) {
    console.error(e); toast('Could not read that CSV file.');
  }
}
// A zip with a CSV plus a PDF (and/or picture files). The CSV's image column
// holds a page number in the PDF (0 or blank = no picture), "name.pdf#3" for a
// specific PDF, or a picture's file name.
async function importZip(file) {
  toast(`Opening ${file.name}…`);
  let entries;
  try { entries = await unzip(await file.arrayBuffer()); }
  catch (e) { console.error(e); return toast(e.message && !/^\d/.test(e.message) ? e.message : 'Could not open that zip file.'); }
  const base = n => n.split('/').pop();
  entries = entries.filter(e => !/(^|\/)(__MACOSX\/|\.)/.test(e.name) && !base(e.name).startsWith('.'));
  const csvs = entries.filter(e => /\.csv$/i.test(e.name));
  if (!csvs.length) return toast('No CSV file found in that zip.');
  const pdfs = entries.filter(e => isPdfName(e.name));
  const pics = new Map(entries.filter(e => isImageName(e.name)).map(e => [base(e.name).toLowerCase(), e]));
  const cards = rowsToCards(parseCSV(new TextDecoder().decode(csvs[0].data)));
  if (!cards.length) return toast('No cards found. The CSV needs question and answer columns.');

  const norm = n => base(n).toLowerCase().replace(/\.pdf$/, '').trim();
  const findPdf = name => pdfs.find(p => norm(p.name) === norm(name));
  const docs = new Map(), made = new Map();
  let withPic = 0, missing = 0, done = 0;
  const wanted = cards.filter(c => c.imageRef && c.imageRef !== '0').length;
  try {
    for (const card of cards) {
      const ref = (card.imageRef || '').trim();
      delete card.imageRef;
      if (!ref || ref === '0') continue;
      if (++done % 5 === 1) toast(`Preparing pictures ${done} of ${wanted}…`);
      try {
        let key, make;
        const hash = ref.match(/^(.+?)\s*#\s*(\d+)$/);
        let pdf = null, page = 0;
        if (/^\d+$/.test(ref)) { pdf = pdfs[0]; page = parseInt(ref, 10); }
        else if (hash && findPdf(hash[1])) { pdf = findPdf(hash[1]); page = parseInt(hash[2], 10); }
        if (pdf) {
          if (!docs.has(pdf)) docs.set(pdf, await openPdf(pdf.data));
          const doc = docs.get(pdf);
          if (page < 1 || page > doc.numPages) { missing++; continue; }
          key = pdf.name + '#' + page;
          make = () => pdfPageToBlob(doc, page);
        } else if (pics.has(base(ref).toLowerCase())) {
          const e = pics.get(base(ref).toLowerCase());
          key = 'pic:' + e.name;
          make = () => shrinkImage(new Blob([e.data]));
        } else { missing++; continue; }
        // Cards that share a page share one saved picture.
        if (!made.has(key)) made.set(key, storeImage(await make()));
        card.image = made.get(key); withPic++;
      } catch (e) { console.error(e); missing++; }
    }
  } finally { for (const d of docs.values()) d.destroy(); }

  const before = state.cards.map(c => c.image);
  const deck = file.name;
  const { added, updated, skipped } = mergeCards(cards.map(c => ({ ...c, file: deck })));
  saveAllMeta();
  releaseImages([...before, ...made.values()]);
  const name = deckLabel(deck);
  finishMerge((added ? `Added ${added} card${added === 1 ? '' : 's'} from ${name}` : `No new cards in ${name}`)
    + (withPic ? ` with ${withPic} picture${withPic === 1 ? '' : 's'}` : '')
    + (updated ? `, updated ${updated} already in your deck` : '')
    + (skipped ? `, skipped ${skipped} you removed` : '')
    + (missing ? `. ${missing} picture${missing === 1 ? '' : 's'} couldn’t be found (check the page numbers).` : '')
    + (pdfs.length > 1 && cards.length ? ' Plain page numbers use the first PDF in the zip.' : ''));
}

async function importPDFs(files) {
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      toast(`${file.name} isn't a PDF. Export your slides as PDF first.`); continue;
    }
    const shown = presLabel(file.name);
    toast(`Reading ${shown}…`);
    try {
      const buf = await file.arrayBuffer();
      if (presentations.has(file.name)) removePresentation(file.name);
      const entry = await addPresentation(file.name, buf);
      try {
        if (buf.byteLength > 4 * 1024 * 1024) toast(`Saving ${shown}…`);
        await savePdf(file.name, buf);
        entry.unsaved = false;
        toast(`Added and saved ${shown} (${entry.pages} pages)`);
      } catch (e) {
        console.warn('Saving presentation failed', e);
        entry.unsaved = true;
        toast(`Added ${shown}, but it couldn't be saved, so it will be gone after a reload. Use Save study pack to keep it.`);
      }
    } catch (e) {
      console.error(e); toast(`Could not open ${shown}.`);
    }
  }
  renderLibrary(); render();
}

// Sample cards: [question, answer, topic, class, picture file in samples/ (optional)]
const SAMPLE = [
  ['Which planet is this?', 'Saturn.', 'Space', 'Test Class', 'saturn.png'],
  ['How many hearts does an octopus have?', 'Three.', 'Animals', 'Test Class'],
  ['Which country has this flag?', 'Japan.', 'Geography', 'Test Class', 'flag.png'],
  ['What is the only food that never spoils if stored properly?', 'Honey.', 'Food', 'Test Class'],
  ['What is the name of this shape?', 'A hexagon (6 sides).', 'Math', 'Test Class', 'hexagon.png'],
  ['Which country gave the Statue of Liberty to the United States?', 'France.', 'History', 'Test Class'],
  ['What colour do you get from this mix?', 'Green.', 'Art', 'Test Class', 'mix.png'],
  ['How many keys are on a standard piano?', '88.', 'Music', 'Test Class'],
  ['What is the smallest country in the world by area?', 'Vatican City.', 'Geography', 'Test Class'],
  ['In chess, which piece moves in an L shape?', 'The knight.', 'Games', 'Test Class'],
];
let sampleBusy = false;
const loadSample = async () => {
  if (sampleBusy) return;
  sampleBusy = true;
  try { await loadSampleCards(); }
  catch (e) { console.error(e); toast('Could not load the sample deck. Try again.'); }
  finally { sampleBusy = false; }
};
const loadSampleCards = async () => {
  const pics = {};
  await Promise.all(SAMPLE.filter(r => r[4]).map(async ([, , , , pic]) => {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
      const res = await fetch(`samples/${pic}?v=20261209c`, { signal: ctl.signal }).finally(() => clearTimeout(t));
      if (!res.ok) throw new Error(res.status);
      pics[pic] = storeImage(await res.blob(), 'sample-' + pic.replace(/\W/g, '-'));
    } catch (e) { console.warn('Sample picture failed', pic, e); }
  }));
  const cards = SAMPLE.map(([question, answer, topic, klass, pic]) => ({ id: crypto.randomUUID(), question, answer, presentation: '', page: null, topic, class: klass, file: 'Sample deck', image: (pic && pics[pic]) || '' }));
  // Loading the sample deck on purpose brings back any sample cards removed earlier.
  let restored = false;
  for (const c of cards) if (state.removed[cardKey(c)]) { delete state.removed[cardKey(c)]; restored = true; }
  if (restored) saveAllMeta();
  const { added } = mergeCards(cards);
  finishMerge(added ? `Added ${added} sample cards` : 'The sample cards are already in your deck');
};

// ---------- Study pack ----------
async function savePack() {
  if (!state.cards.length && !presentations.size) return toast('Nothing to save yet. Import a deck or presentation first.');
  const pdfs = [...presentations.values()].map(p => ({ name: p.name, data: p.data }));
  const ids = new Set([...state.cards, ...Object.values(state.removed)].map(c => c.image).filter(Boolean));
  const images = [];
  if (ids.size) toast('Gathering pictures…');
  for (const id of ids) {
    const blob = await imageBlob(id);
    if (blob) images.push({ id, type: blob.type, data: await blob.arrayBuffer() });
  }
  const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  download(`flashdeck-${stamp}.flashdeck`, buildPack(state.cards, pdfs, deckProgress(), allMeta(), images), 'application/json');
  toast('Study pack downloaded');
}
async function openPack(file) {
  try {
    const { cards, pdfs, progress, meta, images } = parsePack(await file.text());
    const oldPics = [...state.cards, ...Object.values(state.removed)].map(c => c.image);
    state.presClass = (meta && meta.presClass) || {};
    state.removed = (meta && meta.removed) || {};
    state.labels = (meta && meta.labels) || {};
    state.emptyDecks = (meta && meta.emptyDecks) || {};
    saveAllMeta();
    if (progress) { state.progress = progress; saveProgress(progress); }
    const keep = new Set(pdfs.map(p => p.name));
    for (const name of [...presentations.keys()]) { removePresentation(name); if (!keep.has(name)) deletePdf(name); }
    for (const p of pdfs) {
      const entry = await addPresentation(p.name, p.data);
      savePdf(p.name, p.data).catch(e => { console.warn(e); entry.unsaved = true; renderLibrary(); });
    }
    for (const im of images) storeImage(new Blob([im.data], { type: im.type }), im.id);
    setDeck(cards, `Opened study pack: ${cards.length} cards, ${pdfs.length} presentation${pdfs.length === 1 ? '' : 's'}`);
    releaseImages(oldPics);
  } catch (e) {
    console.error(e); toast('That file is not a Flashdeck study pack.');
  }
}

// ---------- Save status ----------
const STATUS_TEXT = {
  idle: 'Not saved yet', loading: 'Loading your deck…', saving: 'Saving…', saved: 'All changes saved',
  error: "Couldn't save. Use a study pack as backup", offline: 'Saving unavailable. Use a study pack',
};
onStatus(s => {
  $('saveStatus').dataset.state = s;
  $('saveStatusText').textContent = STATUS_TEXT[s] || '';
});

// ---------- Events ----------
// Import buttons open their (visually hidden) file inputs.
document.querySelectorAll('[data-pick]').forEach(btn => {
  btn.addEventListener('click', () => $(btn.dataset.pick).click());
});
const isZip = f => /\.zip$/i.test(f.name) || /zip/.test(f.type);
$('csvInput').addEventListener('change', e => {
  const f = e.target.files[0];
  if (f) (isZip(f) ? importZip(f) : importCSV(f));
  e.target.value = '';
});
$('pdfInput').addEventListener('change', e => { importPDFs([...e.target.files]); e.target.value = ''; });
$('libBackBtn').addEventListener('click', () => { closeLibrary(); $('libraryBtn').focus(); });
$('libraryBtn').addEventListener('click', () => {
  const lib = $('library'); lib.hidden = !lib.hidden;
  if (!lib.hidden) renderLibrary();
  $('libraryBtn').setAttribute('aria-expanded', String(!lib.hidden));
  window.scrollTo({ top: 0 });
});
// Re-measure the scrolling lists when the window size changes.
let capTimer;
window.addEventListener('resize', () => {
  clearTimeout(capTimer);
  capTimer = setTimeout(() => { if (!$('library').hidden) ['libFiles', 'libPdfs', 'libClasses'].forEach(id => capList($(id), $(id).scrollTop)); }, 150);
});
// AI instructions (front page and Library)
document.querySelectorAll('[data-ai-prompt]').forEach(el => { el.textContent = AI_PROMPTS[el.dataset.aiPrompt]; });
async function copyAIPrompt(key) {
  const text = AI_PROMPTS[key];
  const label = key === 'exam' ? 'Exam instructions' : 'Slides instructions';
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    if (!ok) return toast('Could not copy. Select the text in the box and copy it instead.');
  }
  toast(`${label} copied. Paste them into an AI chat with your files.`);
}
document.querySelectorAll('[data-copy-ai]').forEach(b => { b.onclick = () => copyAIPrompt(b.dataset.copyAi); });
$('sampleBtn').onclick = loadSample;
$('sampleBtn2').onclick = loadSample;
$('savePackBtn').onclick = savePack;
const onFilter = (key, el) => el.addEventListener('change', () => {
  state.filters[key] = el.value;
  if (key === 'klass') state.filters.topic = ''; // topics depend on the class
  startMode(state.mode, { quiet: true });
});
onFilter('klass', $('fClass'));
onFilter('topic', $('fTopic'));
onFilter('pres', $('fPres'));
$('fSort').addEventListener('change', e => { state.sort = e.target.value; startMode(state.mode, { quiet: true }); });
const clearFilters = () => { state.filters = { klass: '', topic: '', pres: '' }; startMode(state.mode, { quiet: true }); };
$('clearFiltersBtn').onclick = clearFilters;
$('noMatchClear').onclick = clearFilters;
document.querySelectorAll('.mode').forEach(b => { b.onclick = () => startMode(b.dataset.mode); });
$('studyAllMissedBtn').onclick = () => startMode('missed');
let resetArmed = null;
$('resetProgressBtn').onclick = () => {
  const btn = $('resetProgressBtn');
  if (!resetArmed) {
    btn.textContent = 'Click again to reset all progress';
    resetArmed = setTimeout(() => { resetArmed = null; btn.textContent = 'Reset progress'; }, 4000);
    return;
  }
  clearTimeout(resetArmed); resetArmed = null; btn.textContent = 'Reset progress';
  state.progress = {}; state.before = {};
  saveProgress(state.progress);
  renderProgress(); render();
  toast('Study progress reset');
};
$('packInput').addEventListener('change', e => { if (e.target.files[0]) openPack(e.target.files[0]); e.target.value = ''; });
// Exports a CSV, or a zip with the CSV and pictures when any card has one.
$('templateBtn').onclick = async () => {
  const n = state.cards.length;
  const stamp = new Date().toISOString().slice(0, 10);
  const withPics = state.cards.filter(c => c.image);
  if (!withPics.length) {
    download(n ? `flashdeck-cards-${stamp}.csv` : 'flashdeck-template.csv', cardsToCSV(state.cards));
    return toast(n ? `Exported ${n} card${n === 1 ? '' : 's'} as CSV` : 'Downloaded a blank CSV template');
  }
  toast('Preparing your zip…');
  const names = new Map(), files = [];
  for (const c of withPics) {
    if (names.has(c.image)) continue;
    const blob = await imageBlob(c.image);
    if (!blob) continue;
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[blob.type] || 'webp';
    const name = `picture-${names.size + 1}.${ext}`;
    names.set(c.image, name);
    files.push({ name: 'pictures/' + name, data: await blob.arrayBuffer() });
  }
  const csv = cardsToCSV(state.cards, c => names.get(c.image) || '');
  const zip = zipFiles([{ name: 'cards.csv', data: csv }, ...files]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(zip); a.download = `flashdeck-cards-${stamp}.zip`;
  document.body.appendChild(a); a.click(); a.remove();
  toast(`Exported ${n} cards and ${files.length} picture${files.length === 1 ? '' : 's'} as a zip`);
};
$('clearDeckBtn').onclick = () => {
  const pics = [...state.cards, ...Object.values(state.removed)].map(c => c.image);
  state.removed = {}; state.emptyDecks = {}; saveAllMeta(); setDeck([], 'Deck cleared');
  releaseImages(pics);
};

// ---------- New deck ----------
// Makes an empty, named deck and opens its Add card form.
function showNewDeck(on) {
  $('newDeckForm').hidden = !on;
  $('newDeckBtn').hidden = on;
  $('newDeckError').hidden = true;
  if (on) { $('newDeckName').value = ''; $('newDeckName').focus(); }
}
$('newDeckBtn').onclick = () => showNewDeck(true);
$('newDeckCancel').onclick = () => { showNewDeck(false); $('newDeckBtn').focus(); };
$('newDeckName').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); showNewDeck(false); $('newDeckBtn').focus(); } });
$('newDeckForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('newDeckName').value.trim();
  const err = $('newDeckError');
  const taken = n => state.cards.some(c => (c.file || '') === n || deckLabel(c.file || '') === n) || n in state.emptyDecks;
  if (!name) { err.textContent = 'Give your deck a name.'; err.hidden = false; return $('newDeckName').focus(); }
  if (taken(name)) { err.textContent = 'You already have a deck with that name.'; err.hidden = false; return $('newDeckName').focus(); }
  state.emptyDecks[name] = '';
  saveAllMeta();
  showNewDeck(false);
  addOpen.add(name);
  renderLibrary();
  const li = [...$('libFiles').children].find(x => x.dataset.file === name);
  if (li) { li.scrollIntoView({ block: 'nearest' }); const q = li.querySelector('.add-form textarea'); if (q) q.focus(); }
  toast(`Created ${name}. Add your first card.`);
});
$('removeCardBtn').onclick = removeCurrent;
$('restoreRemovedBtn').onclick = restoreRemoved;
$('card').onclick = flip;
$('zoomBtn').onclick = openLightbox;
$('lightboxClose').onclick = () => $('lightbox').close();
$('lightbox').addEventListener('click', e => { if (e.target === $('lightbox')) $('lightbox').close(); });
$('prevBtn').onclick = () => go(-1);
$('nextBtn').onclick = () => go(1);
$('rightBtn').onclick = () => grade('right');
$('wrongBtn').onclick = () => grade('wrong');
$('shuffleBtn').onclick = () => { state.sort = 'shuffle'; startRound(shuffle([...state.order]), state.mode); toast('Cards shuffled'); };
$('restartBtn').onclick = () => startRound([...state.order], state.mode);
$('restartAllBtn').onclick = startFullDeck;
$('reviewMissedBtn').onclick = () => startRound(state.order.filter(i => state.results[state.cards[i].id] === 'wrong'), state.mode);
$('openSourceBtn').onclick = () => { const s = locateSource(current()); if (s) openReader(s.entry, s.page, s.how); };
$('closeReader').onclick = closeReader;
$('readerStudy').onclick = () => state.reader.entry && studyPresentation(state.reader.entry.name);
$('pgPrev').onclick = () => showPage(state.reader.page - 1);
$('pgNext').onclick = () => showPage(state.reader.page + 1);
$('pgInput').addEventListener('change', e => showPage(parseInt(e.target.value, 10) || 1));

// Drag and drop CSV/PDF anywhere on the page
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  const pack = files.find(f => /\.flashdeck$/i.test(f.name));
  if (pack) return openPack(pack);
  const zip = files.find(isZip);
  if (zip) return importZip(zip);
  const csv = files.find(f => /\.csv$/i.test(f.name));
  if (csv) importCSV(csv);
  const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
  if (pdfs.length) importPDFs(pdfs);
});

document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea, select')) return;
  if ($('session').hidden || !$('library').hidden || $('lightbox').open) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === '1') grade('wrong');
  else if (e.key === '2') grade('right');
  else if (e.key === 'Escape') closeReader();
});

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.reader.entry) showPage(state.reader.page); }, 200);
});

// ---------- Boot ----------
(async function init() {
  render(); renderLibrary();
  const saved = await loadSaved();
  for (const { name, data } of saved.pdfs) {
    try { await addPresentation(name, data); } catch (e) { console.error(e); }
  }
  // Don't overwrite anything the user imported while loading was in progress.
  if (!Object.keys(state.progress).length && saved.progress) state.progress = saved.progress;
  if (!Object.keys(state.presClass).length && saved.meta && saved.meta.presClass) state.presClass = saved.meta.presClass;
  if (!Object.keys(state.removed).length && saved.meta && saved.meta.removed) state.removed = saved.meta.removed;
  if (!Object.keys(state.labels).length && saved.meta && saved.meta.labels) state.labels = saved.meta.labels;
  if (!Object.keys(state.emptyDecks).length && saved.meta && saved.meta.emptyDecks) state.emptyDecks = saved.meta.emptyDecks;
  if (!state.cards.length && saved.cards.length) {
    state.cards = saved.cards;
    state.order = state.cards.map((_, i) => i);
  }
  renderLibrary(); render();
  if (saved.cards.length || saved.pdfs.length) toast(`Welcome back: ${saved.cards.length} cards, ${saved.pdfs.length} presentation${saved.pdfs.length === 1 ? '' : 's'} restored`);
})();
