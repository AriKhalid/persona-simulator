'use strict';

/* ---------- Isometric room geometry ---------- */
const COLS_BY_MODE = { consumers: 10, investors: 5 };
const TILE_W = 70;
const TILE_H = 44;    // higher camera angle (closer to 1.6:1) => rows separate more
const WALL_H = 78;
const ACTOR_W = 34;   // base character width (scaled by depth per actor)
const ACTOR_H = 80;   // approx character height (for top padding)

const isoX = (col, row) => (col - row) * TILE_W / 2;
const isoY = (col, row) => (col + row) * TILE_H / 2;

/* ---------- Character look-up tables ---------- */
const SKIN  = ['#f3cdab', '#e8b48d', '#d49a6a', '#b87a48', '#915b34', '#6d4326'];
const HAIR  = ['#2b2620', '#4a3526', '#6f4a2b', '#a9762f', '#c9a13b', '#d8d2c8', '#9b3a2e', '#3a3f4a'];
const SHIRT = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899',
               '#14b8a6', '#6366f1', '#f97316', '#0ea5e9', '#84cc16', '#e11d48'];
const PANTS = ['#2f3a4a', '#3b3b46', '#5a4a3a', '#414756', '#2d2d33', '#46506a'];

function hash(n) { let h = (n * 2654435761) >>> 0; return h; }
function pick(arr, seed) { return arr[seed % arr.length]; }

/* Build a small upright character as an SVG string. Deterministic per persona. */
function avatarSVG(persona) {
  const h = hash(persona.id + 7);
  const skin  = pick(SKIN,  h);
  const hair  = pick(HAIR,  h >> 3);
  const shirt = pick(SHIRT, h >> 6);
  const pants = pick(PANTS, h >> 9);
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
  <circle cx="15" cy="15" r="8.5" fill="${skin}"/>
  ${topHair}
  <circle cx="12" cy="15.5" r="1" fill="#2a2a2a"/>
  <circle cx="18" cy="15.5" r="1" fill="#2a2a2a"/>
</svg>`;
}

/* ---------- App state ---------- */
const state = {
  mode: 'consumers',
  cols: COLS_BY_MODE.consumers,
  personas: [],
  byId: new Map(),     // id -> { persona, tile, actor, emote, result }
  selectedId: null,
  running: false,
  es: null,
  geom: null,
};

const SET_LABELS = {
  consumers: {
    tally: { buy: 'buy', skeptical: 'unsure', ignore: 'pass' },
    verdict: { buy: 'Would buy', skeptical: 'Skeptical', ignore: 'Would ignore' },
    hint: ['100 people are waiting in the room.',
           'Type an idea above and pitch it. Each one decides for themselves.'],
  },
  investors: {
    tally: { buy: 'invest', skeptical: 'unsure', ignore: 'pass' },
    verdict: { buy: 'Would invest', skeptical: 'Skeptical', ignore: 'Pass' },
    hint: ['A panel of famous investors is waiting.',
           'Pitch your startup and watch Thiel, Buffett, Naval & co. decide.'],
  },
};

const $ = (s) => document.querySelector(s);
const roomInner = $('#room-inner');
const floor = $('#floor');
const actors = $('#actors');
const walls = $('#walls');
const stage = $('#stage');
const hint = $('#hint');
const form = $('#pitch-form');
const ideaInput = $('#idea');
const pitchBtn = $('#pitch-btn');
const progress = $('#progress');
const progressBar = $('#progress-bar');

const EMOTE = { buy: '✓', skeptical: '?', ignore: '✕' };
const TRAITS = [
  ['openness', 'Openness'], ['conscientiousness', 'Conscientious'],
  ['extraversion', 'Extraversion'], ['agreeableness', 'Agreeableness'],
  ['neuroticism', 'Neuroticism'],
];

/* ---------- Build the room ---------- */
async function buildRoom() {
  const mode = state.mode;
  const COLS = COLS_BY_MODE[mode];
  state.cols = COLS;
  const res = await fetch(`/api/personas?set=${mode}&n=100`);
  state.personas = await res.json();
  const n = state.personas.length;
  const rows = Math.ceil(n / COLS);

  // refresh the hint for this panel
  const h = SET_LABELS[mode].hint;
  hint.innerHTML = `<p>${h[0]}</p><p class="muted">${h[1]}</p>`;

  // bounding box of all tiles, plus head/wall room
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
  state.geom = { offX, offY, W, H, rows };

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

  floor.innerHTML = '';
  actors.innerHTML = '';
  state.byId.clear();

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

    const actor = document.createElement('div');
    actor.className = 'actor';
    actor.style.width = (ACTOR_W * scale) + 'px';
    actor.style.left = (x + jx) + 'px';
    actor.style.top = (y + TILE_H / 2 + jy) + 'px';   // feet near tile center
    actor.style.zIndex = String(depth * 2 + 10);
    actor.innerHTML = `<div class="emote"></div>${avatarSVG(persona)}`;
    actor.addEventListener('click', () => openDrawer(persona.id));
    actors.appendChild(actor);

    state.byId.set(persona.id, {
      persona, tile, actor, emote: actor.querySelector('.emote'), result: null,
    });
  });

  fitRoom();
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
  pitchBtn.disabled = true;
  ideaInput.disabled = true;
  hint.classList.add('hidden');
  progress.hidden = false;
  progressBar.style.width = '0%';

  state.byId.forEach((entry) => {
    entry.result = null;
    entry.tile.className = entry.tile.className.replace(/\b(buy|skeptical|ignore|selected)\b/g, '').trim() + ' thinking';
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
  es.addEventListener('done', () => finish());
  es.addEventListener('error', (e) => {
    if (e.data) { try { alert(JSON.parse(e.data).message); } catch {} }
    finish();
  });
}

function applyResult(d) {
  const entry = state.byId.get(d.id);
  if (!entry) return;
  entry.result = { decision: d.decision, reason: d.reason };

  entry.tile.classList.remove('thinking');
  entry.tile.classList.add(d.decision);

  entry.actor.classList.remove('thinking');
  entry.actor.classList.add('resolved');

  entry.emote.className = `emote ${d.decision}`;
  entry.emote.textContent = EMOTE[d.decision];
  entry.actor.classList.add('show-emote');
  setTimeout(() => { if (state.selectedId !== d.id) entry.actor.classList.remove('show-emote'); }, 2800);

  if (state.selectedId === d.id) refreshDrawer();
}

function finish() {
  if (state.es) { state.es.close(); state.es = null; }
  state.running = false;
  pitchBtn.disabled = false;
  ideaInput.disabled = false;
  progressBar.style.width = '100%';
  setTimeout(() => { progress.hidden = true; }, 600);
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
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const idea = ideaInput.value.trim();
  if (idea) pitch(idea);
});
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer-scrim').addEventListener('click', closeDrawer);
document.querySelectorAll('#modes button').forEach((b) =>
  b.addEventListener('click', () => switchMode(b.dataset.mode)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
window.addEventListener('resize', () => { if (state.geom) fitRoom(); });

buildRoom();
