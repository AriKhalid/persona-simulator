'use strict';

/* ---------- Isometric room geometry (consumer crowd) ---------- */
const ISO_COLS = 10;
const TILE_W = 70;
const TILE_H = 44;    // higher camera angle (closer to 1.6:1) => rows separate more
const WALL_H = 78;
const ACTOR_W = 34;   // base character width (scaled by depth per actor)
const ACTOR_H = 80;   // approx character height (for top padding)

const isoX = (col, row) => (col - row) * TILE_W / 2;
const isoY = (col, row) => (col + row) * TILE_H / 2;

/* ---------- Boardroom geometry (investor panel) ---------- */
const BR = {
  rows: [8, 6],       // back row, front row
  spreadX: 118,       // horizontal spacing per seat
  rowGap: 128,        // vertical distance between rows
  arc: 26,            // seats at the edges curve toward the viewer
  scale: [1.35, 1.6], // back row slightly smaller than front row
};

/* ---------- Character look-up tables ---------- */
const SKIN  = ['#f3cdab', '#e8b48d', '#d49a6a', '#b87a48', '#915b34', '#6d4326'];
const HAIR  = ['#2b2620', '#4a3526', '#6f4a2b', '#a9762f', '#c9a13b', '#d8d2c8', '#9b3a2e', '#3a3f4a'];
const SHIRT = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899',
               '#14b8a6', '#6366f1', '#f97316', '#0ea5e9', '#84cc16', '#e11d48'];
const SUIT  = ['#2c3548', '#1f2733', '#3a3145', '#46372b', '#23303f', '#383d49', '#4a2f38'];
const PANTS = ['#2f3a4a', '#3b3b46', '#5a4a3a', '#414756', '#2d2d33', '#46506a'];

function hash(n) { let h = (n * 2654435761) >>> 0; return h; }
function pick(arr, seed) { return arr[seed % arr.length]; }

/* Build a small upright character as an SVG string. Deterministic per persona. */
function avatarSVG(persona, mode) {
  const h = hash(persona.id + 7);
  const skin  = pick(SKIN,  h);
  const hair  = pick(HAIR,  h >> 3);
  const shirt = mode === 'investors' ? pick(SUIT, h >> 6) : pick(SHIRT, h >> 6);
  const pants = mode === 'investors' ? '#23262e' : pick(PANTS, h >> 9);
  const female = persona.gender === 'female';
  const hairStyle = (h >> 11) % 3;

  // hair on top of the head — three simple styles
  const topHair = [
    `<path d="M6.5 14 a8.5 8.5 0 0 1 17 0 q-2.5 -6 -8.5 -6 t-8.5 6 Z" fill="${hair}"/>`,
    `<path d="M6 15 q0 -10 9 -10 t9 10 q-3 -4 -9 -4 t-9 4 Z" fill="${hair}"/>`,
    `<path d="M6.5 14 a8.5 8.5 0 0 1 17 0 l-1 -1 q-7 -4 -15 0 Z" fill="${hair}"/>`,
  ][hairStyle];

  // longer hair behind the head for female personas
  const backHair = female
    ? `<path d="M5.5 13 q9.5 -12 19 0 v13 q-9.5 4 -19 0 Z" fill="${hair}"/>`
    : '';

  // investors wear a shirt + tie under the suit
  const tie = mode === 'investors'
    ? `<rect x="13.4" y="24" width="3.2" height="9" rx="1.4" fill="#fff"/>
       <rect x="14.2" y="24" width="1.6" height="8" fill="#8a2333"/>`
    : '';

  return `
<svg class="av" viewBox="0 0 30 60" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="15" cy="58" rx="9" ry="2.4" fill="rgba(20,22,26,.18)"/>
  <rect x="10" y="40" width="4.4" height="15" rx="2" fill="${pants}"/>
  <rect x="15.6" y="40" width="4.4" height="15" rx="2" fill="${pants}"/>
  <rect x="9.6" y="53" width="6" height="3.2" rx="1.6" fill="#2b2f37"/>
  <rect x="14.6" y="53" width="6" height="3.2" rx="1.6" fill="#2b2f37"/>
  <rect x="4.8" y="25" width="4" height="15" rx="2" fill="${shirt}"/>
  <rect x="21.2" y="25" width="4" height="15" rx="2" fill="${shirt}"/>
  <circle cx="6.8" cy="40" r="2.4" fill="${skin}"/>
  <circle cx="23.2" cy="40" r="2.4" fill="${skin}"/>
  ${backHair}
  <rect x="13" y="20" width="4" height="5" fill="${skin}"/>
  <rect x="7.5" y="24" width="15" height="20" rx="5.5" fill="${shirt}"/>
  ${tie}
  <circle cx="15" cy="15" r="8.5" fill="${skin}"/>
  ${topHair}
  <circle cx="12" cy="15.5" r="1" fill="#2a2a2a"/>
  <circle cx="18" cy="15.5" r="1" fill="#2a2a2a"/>
</svg>`;
}

/* ---------- App state ---------- */
const state = {
  mode: 'consumers',
  personas: [],
  byId: new Map(),     // id -> { persona, tile, actor, emote, result }
  selectedId: null,
  running: false,
  es: null,
  geom: null,
  currentIdea: '',
  history: { consumers: [], investors: [] },
  activeRunTs: null,   // which history card is currently shown in the room
};

const SET_LABELS = {
  consumers: {
    tally: { buy: 'buy', skeptical: 'unsure', ignore: 'pass' },
    verdict: { buy: 'Would buy', skeptical: 'Skeptical', ignore: 'Would ignore' },
    hint: ['100 people are waiting in the room.',
           'Step up and pitch your idea. Each one decides for themselves.'],
    ovKicker: 'The room goes quiet. All eyes on you.',
    ovTitle: "What's your pitch?",
    ovPlaceholder: "Describe your idea like you're standing in front of them — what it is, who it's for, what it costs…",
    examples: [
      'A foldable silicone cup that fits in your pocket — $12.99',
      "An app that blocks your doomscrolling until you've done 10 push-ups",
      'A subscription box with snacks from a different country every month',
    ],
    bnTitles: { hot: 'The room is sold.', warm: 'Strong interest.', mixed: 'Mixed signals.', cold: 'Tough crowd.' },
  },
  investors: {
    tally: { buy: 'invest', skeptical: 'unsure', ignore: 'pass' },
    verdict: { buy: 'Would invest', skeptical: 'Skeptical', ignore: 'Pass' },
    hint: ['The partners have taken their seats.',
           'Thiel, Buffett, Naval & co. are waiting for your pitch.'],
    ovKicker: 'The boardroom goes quiet. You have 60 seconds.',
    ovTitle: 'Pitch your startup.',
    ovPlaceholder: 'Problem, solution, market, traction, business model — convince them…',
    examples: [
      'StayAlive — a daily check-in app that alerts family if you stop responding. B2B for elderly-care providers.',
      'An AI agent that renegotiates your bills and subscriptions, taking 20% of the savings',
      'A marketplace for idle construction equipment in emerging markets',
    ],
    bnTitles: { hot: 'Term sheets incoming.', warm: 'They want a second meeting.', mixed: 'The partners are split.', cold: 'No deal — for now.' },
  },
};

const $ = (s) => document.querySelector(s);
const roomInner = $('#room-inner');
const floor = $('#floor');
const actors = $('#actors');
const walls = $('#walls');
const stage = $('#stage');
const hint = $('#hint');
const progress = $('#progress');
const progressBar = $('#progress-bar');
const overlay = $('#overlay');
const ovText = $('#ov-text');
const banner = $('#banner');
const historyEl = $('#history');
const historyTrack = $('#history-track');
const currentPitchBtn = $('#current-pitch');

const EMOTE = { buy: '✓', skeptical: '?', ignore: '✕' };
const TRAITS = [
  ['openness', 'Openness'], ['conscientiousness', 'Conscientious'],
  ['extraversion', 'Extraversion'], ['agreeableness', 'Agreeableness'],
  ['neuroticism', 'Neuroticism'],
];

/* ---------- Build the room ---------- */
async function buildRoom() {
  const mode = state.mode;
  const res = await fetch(`/api/personas?set=${mode}&n=100`);
  state.personas = await res.json();

  document.body.classList.toggle('theme-boardroom', mode === 'investors');

  const h = SET_LABELS[mode].hint;
  $('#hint-title').textContent = h[0];
  $('#hint-sub').textContent = h[1];

  floor.innerHTML = '';
  actors.innerHTML = '';
  walls.innerHTML = '';
  state.byId.clear();
  state.activeRunTs = null;

  if (mode === 'investors') buildBoardroom();
  else buildIsoRoom();

  fitRoom();
  renderHistory();
}

/* The consumer crowd: isometric tiled room. */
function buildIsoRoom() {
  const n = state.personas.length;
  const COLS = ISO_COLS;
  const rows = Math.ceil(n / COLS);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = i % COLS, r = Math.floor(i / COLS);
    minX = Math.min(minX, isoX(c, r) - TILE_W / 2);
    maxX = Math.max(maxX, isoX(c, r) + TILE_W / 2);
    minY = Math.min(minY, isoY(c, r));
    maxY = Math.max(maxY, isoY(c, r) + TILE_H / 2);
  }
  const padX = 30;
  const topPad = Math.max(WALL_H, ACTOR_H) + 16;
  const offX = -minX + padX;
  const offY = -minY + topPad;
  const W = (maxX - minX) + padX * 2;
  const H = (maxY - minY) + topPad + 24;
  state.geom = { W, H };

  roomInner.style.width = W + 'px';
  roomInner.style.height = H + 'px';

  // walls
  const cTop = { x: isoX(0, 0) + offX, y: isoY(0, 0) + offY };
  const cRight = { x: isoX(COLS - 1, 0) + offX, y: isoY(COLS - 1, 0) + offY };
  const cLeft = { x: isoX(0, rows - 1) + offX, y: isoY(0, rows - 1) + offY };
  const poly = (pts) => pts.map((p) => `${p.x},${p.y}`).join(' ');
  walls.setAttribute('width', W);
  walls.setAttribute('height', H);
  const rightWall = poly([cTop, cRight, { x: cRight.x, y: cRight.y - WALL_H }, { x: cTop.x, y: cTop.y - WALL_H }]);
  const leftWall = poly([cTop, cLeft, { x: cLeft.x, y: cLeft.y - WALL_H }, { x: cTop.x, y: cTop.y - WALL_H }]);
  walls.innerHTML = `
    <defs>
      <linearGradient id="wallR" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e6e0d1"/><stop offset="1" stop-color="#d4cdbb"/>
      </linearGradient>
      <linearGradient id="wallL" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#dad3c1"/><stop offset="1" stop-color="#c6bea9"/>
      </linearGradient>
    </defs>
    <polygon points="${rightWall}" fill="url(#wallR)"/>
    <polygon points="${leftWall}" fill="url(#wallL)"/>
    <line x1="${cTop.x}" y1="${cTop.y}" x2="${cTop.x}" y2="${cTop.y - WALL_H}" stroke="rgba(20,22,26,.06)" stroke-width="1"/>`;

  state.personas.forEach((persona, i) => {
    const c = i % COLS, r = Math.floor(i / COLS);
    const x = isoX(c, r) + offX;
    const y = isoY(c, r) + offY;
    const depth = c + r;

    // perspective: figures further back are a little smaller
    const depthT = rows > 1 ? r / (rows - 1) : 1;
    const scale = 0.74 + 0.26 * depthT;

    // gentle deterministic jitter so the crowd doesn't line up in rigid columns
    const hh = hash(persona.id * 31 + 5);
    const jx = (hh % 15) - 7;
    const jy = ((hh >> 4) % 9) - 3;

    const tile = document.createElement('div');
    tile.className = 'tile ' + ((c + r) % 2 ? 'a' : 'b');
    tile.style.width = TILE_W + 'px';
    tile.style.height = TILE_H + 'px';
    tile.style.left = x + 'px';
    tile.style.top = y + 'px';
    floor.appendChild(tile);

    addActor(persona, x + jx, y + TILE_H / 2 + jy, ACTOR_W * scale, depth * 2 + 10, tile);
  });
}

/* The investor panel: two curved rows facing the viewer, spotlight podiums,
   nameplates. No isometric tiles — this is a stage, not a crowd. */
function buildBoardroom() {
  const personas = state.personas;
  const seats = [];
  let idx = 0;
  BR.rows.forEach((count, row) => {
    for (let i = 0; i < count && idx < personas.length; i++, idx++) {
      seats.push({ persona: personas[idx], row, i, count });
    }
  });
  // any leftovers join the front row
  while (idx < personas.length) {
    seats.push({ persona: personas[idx], row: BR.rows.length - 1, i: idx, count: idx + 1 });
    idx++;
  }

  const maxCount = Math.max(...BR.rows);
  const W = maxCount * BR.spreadX + 80;
  const H = BR.rowGap + BR.arc + ACTOR_H * BR.scale[BR.scale.length - 1] + 100;
  state.geom = { W, H };
  roomInner.style.width = W + 'px';
  roomInner.style.height = H + 'px';

  seats.forEach(({ persona, row, i, count }) => {
    const scale = BR.scale[row] ?? BR.scale[BR.scale.length - 1];
    const dx = count > 1 ? (i - (count - 1) / 2) / ((count - 1) / 2) : 0;  // -1..1
    const x = W / 2 + dx * ((count - 1) / 2) * BR.spreadX;
    const baseY = ACTOR_H * scale + 24 + row * BR.rowGap;
    const y = baseY + BR.arc * dx * dx;     // edge seats curve toward the viewer

    const spotW = 92 * scale;
    const spot = document.createElement('div');
    spot.className = 'spot';
    spot.style.width = spotW + 'px';
    spot.style.height = (spotW * 0.36) + 'px';
    spot.style.left = x + 'px';
    spot.style.top = y + 'px';
    floor.appendChild(spot);

    addActor(persona, x, y + spotW * 0.1, ACTOR_W * scale, row * 10 + Math.round(10 - Math.abs(dx) * 5), spot);

    const plate = document.createElement('div');
    plate.className = 'plate';
    plate.textContent = persona.name;
    plate.style.left = x + 'px';
    plate.style.top = (y + spotW * 0.16) + 'px';
    floor.appendChild(plate);
  });
}

function addActor(persona, x, y, width, z, tile) {
  const actor = document.createElement('div');
  actor.className = 'actor';
  actor.style.width = width + 'px';
  actor.style.left = x + 'px';
  actor.style.top = y + 'px';
  actor.style.zIndex = String(z);
  actor.innerHTML = `<div class="emote"></div>${avatarSVG(persona, state.mode)}`;
  actor.addEventListener('click', () => openDrawer(persona.id));
  actors.appendChild(actor);
  state.byId.set(persona.id, {
    persona, tile, actor, emote: actor.querySelector('.emote'), result: null,
  });
}

function fitRoom() {
  const { W, H } = state.geom;
  const sw = stage.clientWidth - 40;
  const sh = stage.clientHeight - 40;
  const scale = Math.min(sw / W, sh / H, 1.6);
  roomInner.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
}

/* ---------- Run a simulation over SSE ---------- */
function pitch(idea) {
  if (state.running) return;
  state.running = true;
  state.currentIdea = idea;
  updateCurrentPitch();
  $('#new-pitch').disabled = true;
  hideBanner();
  hint.classList.add('hidden');
  progress.hidden = false;
  progressBar.style.width = '0%';

  state.byId.forEach((entry) => {
    entry.result = null;
    entry.tile.classList.remove('buy', 'skeptical', 'ignore', 'selected');
    entry.tile.classList.add('thinking');
    entry.actor.className = 'actor thinking';
    entry.emote.className = 'emote thinking';
    entry.emote.textContent = '···';
    entry.actor.classList.add('show-emote');
  });
  resetTally();
  if (state.selectedId) refreshDrawer();

  const url = `/api/simulate?set=${state.mode}&n=100&idea=${encodeURIComponent(idea)}`;
  const es = new EventSource(url);
  state.es = es;

  es.addEventListener('result', (e) => {
    const d = JSON.parse(e.data);
    applyResult(d);
    setTally(d.counts);
    progressBar.style.width = d.done + '%';
  });
  es.addEventListener('failed', (e) => {
    const entry = state.byId.get(JSON.parse(e.data).id);
    if (entry) { entry.tile.classList.remove('thinking'); entry.actor.classList.remove('thinking', 'show-emote'); }
  });
  es.addEventListener('done', (e) => {
    let data = null;
    try { data = JSON.parse(e.data); } catch {}
    finish();
    if (data && data.answered > 0) concludeRun(idea, data);
  });
  es.addEventListener('error', (e) => {
    if (e.data) { try { alert(JSON.parse(e.data).message); } catch {} }
    finish();
  });
}

function applyResult(d) {
  const entry = state.byId.get(d.id);
  if (!entry) return;
  entry.result = { decision: d.decision, reason: d.reason };
  paintEntry(entry, true);
  if (state.selectedId === d.id) refreshDrawer();
}

/* Paint one figure with its verdict. `fresh` animates + auto-hides the bubble. */
function paintEntry(entry, fresh) {
  const { decision, reason } = entry.result;
  entry.tile.classList.remove('thinking');
  entry.tile.classList.add(decision);

  entry.actor.classList.remove('thinking');
  if (fresh) entry.actor.classList.add('resolved');

  if (state.mode === 'investors') {
    // investors speak: show the first words of their verdict
    entry.emote.className = `emote snippet ${decision}`;
    const words = reason.split(/\s+/).slice(0, 5).join(' ');
    entry.emote.innerHTML = `<span class="sn-mark">${EMOTE[decision]}</span>${escapeHtml(words)}…`;
  } else {
    entry.emote.className = `emote ${decision}`;
    entry.emote.textContent = EMOTE[decision];
  }
  entry.actor.classList.add('show-emote');
  if (fresh) {
    const id = entry.persona.id;
    setTimeout(() => { if (state.selectedId !== id) entry.actor.classList.remove('show-emote'); }, 4500);
  }
}

function finish() {
  if (state.es) { state.es.close(); state.es = null; }
  state.running = false;
  $('#new-pitch').disabled = false;
  progressBar.style.width = '100%';
  setTimeout(() => { progress.hidden = true; }, 600);
}

/* ---------- Verdict banner + history record ---------- */
function score(counts, answered) {
  if (!answered) return 0;
  return Math.round(((counts.buy || 0) + 0.5 * (counts.skeptical || 0)) / answered * 100);
}

function concludeRun(idea, data) {
  const results = {};
  state.byId.forEach((entry, id) => { if (entry.result) results[id] = entry.result; });
  const run = {
    idea, ts: Date.now(),
    counts: data.counts, answered: data.answered,
    score: score(data.counts, data.answered),
    results,
  };
  state.history[state.mode].unshift(run);
  state.history[state.mode] = state.history[state.mode].slice(0, 12);
  saveHistory();
  state.activeRunTs = run.ts;
  renderHistory();
  setTimeout(() => showBanner(run), 900);   // let the last figures land first
}

function bestQuote(run) {
  // prefer an invest/buy quote; fall back down the enthusiasm ladder
  for (const decision of ['buy', 'skeptical', 'ignore']) {
    const ids = Object.keys(run.results).filter((id) => run.results[id].decision === decision);
    if (!ids.length) continue;
    // pick the most "quotable" one: closest to ~100 chars
    ids.sort((a, b) =>
      Math.abs(run.results[a].reason.length - 100) - Math.abs(run.results[b].reason.length - 100));
    const id = ids[0];
    const p = state.byId.get(Number(id))?.persona;
    return { reason: run.results[id].reason, persona: p, decision };
  }
  return null;
}

function showBanner(run) {
  const L = SET_LABELS[state.mode];
  const s = run.score;
  const title = s >= 75 ? L.bnTitles.hot : s >= 55 ? L.bnTitles.warm : s >= 35 ? L.bnTitles.mixed : L.bnTitles.cold;
  const q = bestQuote(run);
  const attr = q && q.persona
    ? (state.mode === 'investors'
        ? `— ${q.persona.name}, ${q.persona.firm}`
        : `— ${q.persona.name}, ${q.persona.age}, ${q.persona.country}`)
    : '';

  $('#banner-card').innerHTML = `
    <div class="bn-score">${s}<small>/100</small></div>
    <div class="bn-title">${escapeHtml(title)}</div>
    <div class="bn-counts">
      <span class="bn-count buy"><b>${run.counts.buy || 0}</b> ${L.tally.buy}</span>
      <span class="bn-count skeptical"><b>${run.counts.skeptical || 0}</b> ${L.tally.skeptical}</span>
      <span class="bn-count ignore"><b>${run.counts.ignore || 0}</b> ${L.tally.ignore}</span>
    </div>
    ${q ? `<p class="bn-quote">“${escapeHtml(q.reason)}”</p><p class="bn-attr">${escapeHtml(attr)}</p>` : ''}
    <div class="bn-actions">
      <button type="button" class="bn-again" id="bn-again">Refine &amp; re-pitch</button>
      <button type="button" class="bn-close" id="bn-close">See the room</button>
    </div>`;
  banner.hidden = false;
  requestAnimationFrame(() => banner.classList.add('show'));
  $('#bn-again').addEventListener('click', () => { hideBanner(); openOverlay(run.idea); });
  $('#bn-close').addEventListener('click', hideBanner);
}

function hideBanner() {
  if (banner.hidden) return;
  banner.classList.remove('show');
  setTimeout(() => { banner.hidden = true; }, 350);
}

/* ---------- Pitch history rail ---------- */
function historyKey() { return 'ps_history_' + state.mode; }

function saveHistory() {
  try { localStorage.setItem(historyKey(), JSON.stringify(state.history[state.mode])); } catch {}
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(historyKey());
    state.history[state.mode] = raw ? JSON.parse(raw) : [];
  } catch { state.history[state.mode] = []; }
}

function renderHistory() {
  loadHistory();
  const runs = state.history[state.mode];
  const wasHidden = historyEl.hidden;
  historyEl.hidden = runs.length === 0;
  // the rail appearing/disappearing resizes the stage — refit the room
  if (wasHidden !== historyEl.hidden && state.geom) fitRoom();
  historyTrack.innerHTML = '';
  runs.forEach((run) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'hist-card' + (run.ts === state.activeRunTs ? ' active' : '');
    card.innerHTML = `
      <span class="hist-idea">${escapeHtml(run.idea)}</span>
      <span class="hist-meta">
        <span class="hm-buy">✓${run.counts.buy || 0}</span>
        <span class="hm-skeptical">?${run.counts.skeptical || 0}</span>
        <span class="hm-ignore">✕${run.counts.ignore || 0}</span>
        <span class="hist-score">${run.score}</span>
      </span>`;
    card.addEventListener('click', () => restoreRun(run));
    historyTrack.appendChild(card);
  });
}

/* Put a past run's verdicts back onto the room. */
function restoreRun(run) {
  if (state.running) return;
  hideBanner();
  hint.classList.add('hidden');
  state.currentIdea = run.idea;
  updateCurrentPitch();
  state.activeRunTs = run.ts;

  state.byId.forEach((entry, id) => {
    const r = run.results[id];
    entry.tile.classList.remove('thinking', 'buy', 'skeptical', 'ignore', 'selected');
    entry.actor.classList.remove('thinking', 'resolved', 'show-emote');
    if (r) {
      entry.result = { decision: r.decision, reason: r.reason };
      paintEntry(entry, false);
    } else {
      entry.result = null;
      entry.emote.className = 'emote';
      entry.emote.textContent = '';
    }
  });
  setTally(run.counts);
  if (state.selectedId) refreshDrawer();
  renderHistory();
}

/* ---------- Current pitch pill ---------- */
function updateCurrentPitch() {
  if (state.currentIdea) {
    $('#cp-text').textContent = state.currentIdea;
    currentPitchBtn.hidden = false;
  } else {
    currentPitchBtn.hidden = true;
  }
}

/* ---------- Pitch overlay ---------- */
function openOverlay(prefill) {
  if (state.running) return;
  const L = SET_LABELS[state.mode];
  $('#ov-kicker').textContent = L.ovKicker;
  $('#ov-title').textContent = L.ovTitle;
  ovText.placeholder = L.ovPlaceholder;
  ovText.value = prefill ?? state.currentIdea ?? '';

  const chips = $('#ov-chips');
  chips.innerHTML = '';
  L.examples.forEach((ex) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ov-chip';
    chip.textContent = ex;
    chip.title = ex;
    chip.addEventListener('click', () => { ovText.value = ex; ovText.focus(); });
    chips.appendChild(chip);
  });

  overlay.hidden = false;
  requestAnimationFrame(() => {
    overlay.classList.add('show');
    ovText.focus();
    ovText.setSelectionRange(ovText.value.length, ovText.value.length);
  });
}

function closeOverlay() {
  overlay.classList.remove('show');
  setTimeout(() => { overlay.hidden = true; }, 300);
}

function submitOverlay() {
  const idea = ovText.value.trim();
  if (!idea) { ovText.focus(); return; }
  closeOverlay();
  pitch(idea);
}

/* ---------- Tally ---------- */
function resetTally() { setTally({ buy: 0, skeptical: 0, ignore: 0 }); }
function setTally(c) {
  $('#t-buy').textContent = c.buy ?? 0;
  $('#t-skeptical').textContent = c.skeptical ?? 0;
  $('#t-ignore').textContent = c.ignore ?? 0;
}
function updateTallyLabels() {
  const t = SET_LABELS[state.mode].tally;
  $('#l-buy').textContent = t.buy;
  $('#l-skeptical').textContent = t.skeptical;
  $('#l-ignore').textContent = t.ignore;
}

/* ---------- Mode switch ---------- */
function switchMode(mode) {
  if (state.running || mode === state.mode) return;
  state.mode = mode;
  document.querySelectorAll('#modes button').forEach((b) =>
    b.classList.toggle('active', b.dataset.mode === mode));
  closeDrawer();
  hideBanner();
  state.currentIdea = '';
  updateCurrentPitch();
  hint.classList.remove('hidden');
  updateTallyLabels();
  resetTally();
  buildRoom();
}

/* ---------- Drawer ---------- */
function openDrawer(id) {
  state.selectedId = id;
  state.byId.forEach((entry, eid) => {
    const on = eid === id;
    entry.actor.classList.toggle('selected', on);
    entry.actor.classList.toggle('dimmed', !on);
    entry.tile.classList.toggle('selected', on);
    if (on && entry.result) entry.actor.classList.add('show-emote');
  });
  refreshDrawer();
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  const scrim = $('#drawer-scrim');
  scrim.hidden = false;
  requestAnimationFrame(() => scrim.classList.add('show'));
}

function closeDrawer() {
  state.selectedId = null;
  state.byId.forEach((entry) => {
    entry.actor.classList.remove('selected', 'dimmed');
    entry.tile.classList.remove('selected');
  });
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  const scrim = $('#drawer-scrim');
  scrim.classList.remove('show');
  setTimeout(() => { scrim.hidden = true; }, 300);
}

function refreshDrawer() {
  const entry = state.byId.get(state.selectedId);
  if (!entry) return;
  const p = entry.persona, r = entry.result;
  const verdictLabel = SET_LABELS[state.mode].verdict;

  const verdict = r
    ? `<div class="d-verdict ${r.decision}">${verdictLabel[r.decision]}</div>`
    : `<div class="d-verdict pending">${state.running ? 'Thinking…' : 'No verdict yet'}</div>`;
  const quote = r
    ? `<p class="d-quote ${r.decision}">“${escapeHtml(r.reason)}”</p>`
    : `<p class="d-quote">No verdict yet. Pitch an idea to hear their take.</p>`;

  const body = (state.mode === 'investors')
    ? investorBody(p, verdict, quote)
    : consumerBody(p, verdict, quote);
  $('#drawer-body').innerHTML = body;
}

function consumerBody(p, verdict, quote) {
  const ocean = TRAITS.map(([key, label]) => `
    <div class="d-trait">
      <label>${label}</label>
      <div class="track"><div class="fill" style="width:${p.ocean[key]}%"></div></div>
      <span class="val">${p.ocean[key]}</span>
    </div>`).join('');
  const values = (p.values || []).map((v) => `<span class="d-tag">${escapeHtml(v)}</span>`).join('');
  const pains = (p.pain_points || []).map((v) => `<span class="d-tag">${escapeHtml(v)}</span>`).join('');
  return `
    ${verdict}
    <h2 class="d-name">${escapeHtml(p.name)}</h2>
    <p class="d-sub">${p.age} · ${escapeHtml(p.gender)} · ${escapeHtml(p.country)}</p>
    ${quote}
    <div class="d-section-title">Profile</div>
    <div class="d-meta">
      <div><span>Occupation</span><b>${escapeHtml(p.job)}</b></div>
      <div><span>Income</span><b>$${Number(p.income_usd_per_year).toLocaleString()}/yr</b></div>
    </div>
    <div class="d-section-title">Personality (OCEAN)</div>
    <div class="d-ocean">${ocean}</div>
    <div class="d-section-title">Values</div>
    <div class="d-tags">${values}</div>
    <div class="d-section-title">Pain points</div>
    <div class="d-tags">${pains}</div>
    <div class="d-section-title">Buying behavior</div>
    <p class="d-sub" style="margin:0">${escapeHtml(p.buying_behavior)}</p>`;
}

function investorBody(p, verdict, quote) {
  return `
    ${verdict}
    <h2 class="d-name">${escapeHtml(p.name)}</h2>
    <p class="d-sub">${escapeHtml(p.role)} · ${escapeHtml(p.firm)}</p>
    ${quote}
    <div class="d-section-title">Focus</div>
    <p class="d-sub" style="margin:0 0 6px">${escapeHtml(p.focus)}</p>
    <div class="d-section-title">Thesis</div>
    <p class="d-sub" style="margin:0">${escapeHtml(p.thesis)}</p>
    <div class="d-section-title">Invests when</div>
    <p class="d-sub" style="margin:0">${escapeHtml(p.looks_for)}</p>
    <div class="d-section-title">Passes when</div>
    <p class="d-sub" style="margin:0">${escapeHtml(p.passes_when)}</p>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- Wiring ---------- */
$('#stage-cta').addEventListener('click', () => openOverlay());
$('#new-pitch').addEventListener('click', () => openOverlay());
currentPitchBtn.addEventListener('click', () => openOverlay());
$('#ov-cancel').addEventListener('click', closeOverlay);
$('#ov-submit').addEventListener('click', submitOverlay);
overlay.addEventListener('click', (e) => { if (e.target === overlay) closeOverlay(); });
ovText.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitOverlay(); }
});
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer-scrim').addEventListener('click', closeDrawer);
document.querySelectorAll('#modes button').forEach((b) =>
  b.addEventListener('click', () => switchMode(b.dataset.mode)));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!overlay.hidden) closeOverlay();
    else if (!banner.hidden) hideBanner();
    else closeDrawer();
  }
});
window.addEventListener('resize', () => { if (state.geom) fitRoom(); });

buildRoom();
