'use strict';

const COLS = 10;
const PERSON_SVG = `
<svg class="figure-person" viewBox="0 0 34 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <circle cx="17" cy="12" r="10" fill="currentColor"/>
  <path d="M17 24c-8 0-13 5-13 13v18c0 5 4 9 9 9h8c5 0 9-4 9-9V37c0-8-5-13-13-13Z" fill="currentColor"/>
</svg>`;

const state = {
  personas: [],
  byId: new Map(),     // id -> { persona, el, result }
  selectedId: null,
  running: false,
  es: null,
};

const $ = (sel) => document.querySelector(sel);
const room = $('#room');
const hint = $('#hint');
const form = $('#pitch-form');
const ideaInput = $('#idea');
const pitchBtn = $('#pitch-btn');
const progress = $('#progress');
const progressBar = $('#progress-bar');

const VERDICT_WORD = { buy: 'Would buy', skeptical: 'Not sure', ignore: 'Pass' };
const VERDICT_LABEL = { buy: 'Would buy', skeptical: 'Skeptical', ignore: 'Would ignore' };
const TRAITS = [
  ['openness', 'Openness'],
  ['conscientiousness', 'Conscientious'],
  ['extraversion', 'Extraversion'],
  ['agreeableness', 'Agreeableness'],
  ['neuroticism', 'Neuroticism'],
];

/* ---------- Layout: place figures in a receding "room" ---------- */
function layout() {
  const n = state.personas.length;
  const rows = Math.ceil(n / COLS);
  state.byId.forEach(({ el, persona }) => {
    const i = persona._idx;
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const t = rows > 1 ? row / (rows - 1) : 1;      // 0 = back, 1 = front
    const scale = 0.5 + 0.6 * t;                     // closer rows are larger
    const spread = 0.42 + 0.5 * t;                   // back rows pinch toward center
    const x = 0.5 + ((COLS > 1 ? col / (COLS - 1) : 0.5) - 0.5) * spread;
    const y = 0.30 + 0.62 * t;                        // back rows sit higher
    el.style.left = (x * 100) + '%';
    el.style.top = (y * 100) + '%';
    el.style.setProperty('--s', scale.toFixed(3));
    el.style.zIndex = String(row + 1);
  });
}

/* ---------- Build the room ---------- */
async function buildRoom() {
  const res = await fetch('/api/personas?n=100');
  state.personas = await res.json();

  room.querySelectorAll('.figure').forEach((e) => e.remove());
  state.byId.clear();

  state.personas.forEach((persona, idx) => {
    persona._idx = idx;
    const el = document.createElement('div');
    el.className = 'figure';
    el.innerHTML =
      `<div class="bubble"></div>${PERSON_SVG}<div class="figure-shadow"></div>`;
    el.addEventListener('click', () => openDrawer(persona.id));
    room.appendChild(el);
    state.byId.set(persona.id, { persona, el, result: null });
  });

  layout();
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

  // reset all figures to "thinking"
  state.byId.forEach((entry) => {
    entry.result = null;
    const el = entry.el;
    el.className = 'figure thinking';
    el.querySelector('.bubble').className = 'bubble';
    el.querySelector('.bubble').textContent = '';
  });
  resetTally();
  if (state.selectedId) refreshDrawer();

  const url = `/api/simulate?n=100&idea=${encodeURIComponent(idea)}`;
  const es = new EventSource(url);
  state.es = es;

  es.addEventListener('result', (e) => {
    const d = JSON.parse(e.data);
    applyResult(d);
    setTally(d.counts);
    progressBar.style.width = (d.done) + '%';
  });

  es.addEventListener('failed', (e) => {
    const d = JSON.parse(e.data);
    const entry = state.byId.get(d.id);
    if (entry) entry.el.classList.remove('thinking');
  });

  es.addEventListener('done', () => finish());
  es.addEventListener('error', (e) => {
    // Distinguish a server "error" event payload from a transport drop.
    if (e.data) {
      try { alert(JSON.parse(e.data).message); } catch { /* noop */ }
    }
    finish();
  });
}

function applyResult(d) {
  const entry = state.byId.get(d.id);
  if (!entry) return;
  entry.result = { decision: d.decision, reason: d.reason };
  const el = entry.el;
  el.classList.remove('thinking');
  el.classList.add('resolved', d.decision);

  const bubble = el.querySelector('.bubble');
  bubble.textContent = VERDICT_WORD[d.decision];
  bubble.className = `bubble ${d.decision}`;
  el.classList.add('show-bubble');
  // fade the bubble back out so the room doesn't get noisy
  setTimeout(() => el.classList.remove('show-bubble'), 2600);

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

/* ---------- Drawer ---------- */
function openDrawer(id) {
  state.selectedId = id;
  state.byId.forEach((entry, eid) => {
    entry.el.classList.toggle('selected', eid === id);
    entry.el.classList.toggle('dimmed', eid !== id);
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
  state.byId.forEach((entry) => entry.el.classList.remove('selected', 'dimmed'));
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  const scrim = $('#drawer-scrim');
  scrim.classList.remove('show');
  setTimeout(() => { scrim.hidden = true; }, 300);
}

function refreshDrawer() {
  const entry = state.byId.get(state.selectedId);
  if (!entry) return;
  const p = entry.persona;
  const r = entry.result;

  const verdict = r
    ? `<div class="d-verdict ${r.decision}">${VERDICT_LABEL[r.decision]}</div>`
    : `<div class="d-verdict pending">${state.running ? 'Thinking…' : 'No verdict yet'}</div>`;

  const quote = r
    ? `<p class="d-quote ${r.decision}">“${escapeHtml(r.reason)}”</p>`
    : `<p class="d-quote">This persona hasn’t weighed in yet. Pitch an idea to hear their take.</p>`;

  const ocean = TRAITS.map(([key, label]) => {
    const v = p.ocean[key];
    return `<div class="d-trait">
      <label>${label}</label>
      <div class="track"><div class="fill" style="width:${v}%"></div></div>
      <span class="val">${v}</span>
    </div>`;
  }).join('');

  const values = (p.values || []).map((v) => `<span class="d-tag">${escapeHtml(v)}</span>`).join('');
  const pains = (p.pain_points || []).map((v) => `<span class="d-tag">${escapeHtml(v)}</span>`).join('');

  $('#drawer-body').innerHTML = `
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
    <p class="d-sub" style="margin:0">${escapeHtml(p.buying_behavior)}</p>
  `;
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
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
window.addEventListener('resize', () => { if (state.personas.length) layout(); });

buildRoom();
