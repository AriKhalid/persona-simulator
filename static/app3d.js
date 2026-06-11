import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ============================================================
   Persona Simulator — 3D (low-poly procedural characters)
   Reuses the same /api/personas + /api/simulate (SSE) backend
   and the same detail drawer as the 2D view.
   ============================================================ */

const COLS_BY_MODE = { consumers: 10, investors: 5 };
const SPACING = 1.5;          // world units between characters
const VERDICT_COLOR = { buy: 0x16a34a, skeptical: 0xd97706, ignore: 0x94a3b8 };
const TILE_A = 0xe9e4d6, TILE_B = 0xe1dccd;
const EMOTE = { buy: '✓', skeptical: '?', ignore: '✕', thinking: '···' };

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
const TRAITS = [
  ['openness', 'Openness'], ['conscientiousness', 'Conscientious'],
  ['extraversion', 'Extraversion'], ['agreeableness', 'Agreeableness'],
  ['neuroticism', 'Neuroticism'],
];

/* ---------- Character colour palettes (shared with 2D) ---------- */
const SKIN  = [0xf3cdab, 0xe8b48d, 0xd49a6a, 0xb87a48, 0x915b34, 0x6d4326];
const HAIR  = [0x2b2620, 0x4a3526, 0x6f4a2b, 0xa9762f, 0xc9a13b, 0xd8d2c8, 0x9b3a2e, 0x3a3f4a];
const SHIRT = [0x3b82f6, 0xef4444, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899,
               0x14b8a6, 0x6366f1, 0xf97316, 0x0ea5e9, 0x84cc16, 0xe11d48];
const PANTS = [0x2f3a4a, 0x3b3b46, 0x5a4a3a, 0x414756, 0x2d2d33, 0x46506a];
const hash = (n) => ((n * 2654435761) >>> 0);
const pick = (arr, seed) => arr[seed % arr.length];

/* ---------- App state ---------- */
const state = {
  mode: 'consumers',
  personas: [],
  byId: new Map(),     // id -> { persona, group, tile, emote, result, baseY, phase }
  selectedId: null,
  running: false,
  es: null,
};

const $ = (s) => document.querySelector(s);
const wrap = $('#canvas-wrap');
const hint = $('#hint');

/* ---------- Three.js setup ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();

let camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
const camDir = new THREE.Vector3(1, 0.92, 1).normalize();

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.minPolarAngle = 0.35;
controls.maxPolarAngle = 1.28;
controls.minZoom = 0.5;
controls.maxZoom = 2.2;

/* lighting */
scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc8b8, 0.85));
const sun = new THREE.DirectionalLight(0xfff4e2, 1.05);
sun.position.set(6, 12, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
sun.shadow.camera.top = 16; sun.shadow.camera.bottom = -16;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 60;
sun.shadow.bias = -0.0004;
scene.add(sun);

/* ground (soft warm plane under the tiles to catch shadows) */
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(26, 64),
  new THREE.MeshStandardMaterial({ color: 0xeae5da, roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.06;
ground.receiveShadow = true;
scene.add(ground);

/* groups that get rebuilt per mode */
let world = new THREE.Group();
scene.add(world);

/* shared geometries (cheap, reused across all characters) */
const GEO = {
  tile: new THREE.BoxGeometry(SPACING * 0.94, 0.12, SPACING * 0.94),
  legs: new THREE.CylinderGeometry(0.17, 0.19, 0.34, 8),
  body: new THREE.CapsuleGeometry(0.2, 0.34, 4, 10),
  head: new THREE.SphereGeometry(0.2, 16, 14),
  hair: new THREE.SphereGeometry(0.205, 16, 12),
};

/* ---------- Emote sprite textures (✓ ? ✕ ···) cached ---------- */
const emoteCache = new Map();
function emoteTexture(symbol, hex) {
  const key = symbol + hex;
  if (emoteCache.has(key)) return emoteCache.get(key);
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  // white rounded bubble
  ctx.fillStyle = '#fff';
  roundRect(ctx, 10, 8, s - 20, s - 34, 26);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(s / 2 - 12, s - 24); ctx.lineTo(s / 2 + 12, s - 24); ctx.lineTo(s / 2, s - 6);
  ctx.closePath(); ctx.fill();
  // symbol
  ctx.fillStyle = hex;
  ctx.font = 'bold 64px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(symbol, s / 2, s / 2 - 4);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  emoteCache.set(key, tex);
  return tex;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
const EMOTE_HEX = { buy: '#16a34a', skeptical: '#d97706', ignore: '#64748b', thinking: '#8a909b' };

/* ---------- Build a low-poly character ---------- */
function makeCharacter(persona) {
  const h = hash(persona.id + 7);
  const skin = pick(SKIN, h), hair = pick(HAIR, h >> 3);
  const shirt = pick(SHIRT, h >> 6), pants = pick(PANTS, h >> 9);

  const g = new THREE.Group();
  const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0.0 });

  const legs = new THREE.Mesh(GEO.legs, mat(pants)); legs.position.y = 0.17;
  const body = new THREE.Mesh(GEO.body, mat(shirt)); body.position.y = 0.6;
  const head = new THREE.Mesh(GEO.head, mat(skin)); head.position.y = 1.02;
  const hairM = new THREE.Mesh(GEO.hair, mat(hair));
  hairM.position.y = 1.06; hairM.scale.set(1, 0.7, 1);
  for (const m of [legs, body, head, hairM]) { m.castShadow = true; g.add(m); }

  g.userData.id = persona.id;
  g.userData.bodyMat = body.material;
  return g;
}

/* ---------- Build / rebuild the room for a mode ---------- */
async function buildRoom() {
  const mode = state.mode;
  const cols = COLS_BY_MODE[mode];
  const res = await fetch(`/api/personas?set=${mode}&n=100`);
  state.personas = await res.json();
  const n = state.personas.length;
  const rows = Math.ceil(n / cols);

  const hh = SET_LABELS[mode].hint;
  hint.querySelector('p').textContent = hh[0];
  hint.querySelectorAll('p')[1].textContent = hh[1];

  scene.remove(world);
  disposeGroup(world);
  world = new THREE.Group();
  scene.add(world);
  state.byId.clear();

  const gridW = (cols - 1) * SPACING;
  const gridD = (rows - 1) * SPACING;

  state.personas.forEach((persona, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = col * SPACING - gridW / 2;
    const z = row * SPACING - gridD / 2;

    const tile = new THREE.Mesh(
      GEO.tile,
      new THREE.MeshStandardMaterial({ color: (col + row) % 2 ? TILE_A : TILE_B, roughness: 0.95 })
    );
    tile.position.set(x, 0, z);
    tile.receiveShadow = true;
    tile.userData.id = persona.id;
    world.add(tile);

    const group = makeCharacter(persona);
    group.position.set(x, 0, z);
    world.add(group);

    const emote = new THREE.Sprite(new THREE.SpriteMaterial({
      map: emoteTexture(EMOTE.thinking, EMOTE_HEX.thinking), transparent: true, depthTest: false,
    }));
    emote.scale.set(0.6, 0.6, 0.6);
    emote.position.set(x, 1.75, z);
    emote.visible = false;
    emote.renderOrder = 10;
    world.add(emote);

    state.byId.set(persona.id, {
      persona, group, tile, emote, result: null,
      baseY: 0, phase: (hash(persona.id) % 628) / 100,
    });
  });

  frameCamera(gridW, gridD);
}

function frameCamera(gridW, gridD) {
  const radius = Math.max(gridW, gridD) * 0.5 + 2.5;
  const aspect = wrap.clientWidth / wrap.clientHeight;
  camera.left = -radius * aspect; camera.right = radius * aspect;
  camera.top = radius; camera.bottom = -radius;
  camera.near = 0.1; camera.far = 200;
  camera.position.copy(camDir).multiplyScalar(60);
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  controls.target.set(0, 0.4, 0);
  controls.update();
}

function disposeGroup(grp) {
  // Materials are created per instance, so free them on rebuild. Geometries (GEO.*)
  // and emote textures are shared/cached and must NOT be disposed here.
  grp.traverse((o) => {
    const m = o.material;
    if (!m) return;
    (Array.isArray(m) ? m : [m]).forEach((mm) => mm.dispose?.());
  });
}

/* ---------- Simulation over SSE ---------- */
function pitch(idea) {
  if (state.running) return;
  state.running = true;
  $('#pitch-btn').disabled = true;
  $('#idea').disabled = true;
  hint.classList.add('hidden');
  $('#progress').hidden = false;
  $('#progress-bar').style.width = '0%';

  state.byId.forEach((e) => {
    e.result = null;
    e.tile.material.color.setHex((tileBase(e)));
    e.tile.material.emissive.setHex(0x000000);
    setEmote(e, 'thinking');
  });
  resetTally();
  if (state.selectedId) refreshDrawer();

  const es = new EventSource(`/api/simulate?set=${state.mode}&n=100&idea=${encodeURIComponent(idea)}`);
  state.es = es;
  es.addEventListener('result', (ev) => {
    const d = JSON.parse(ev.data);
    applyResult(d);
    setTally(d.counts);
    $('#progress-bar').style.width = d.done + '%';
  });
  es.addEventListener('failed', (ev) => {
    const e = state.byId.get(JSON.parse(ev.data).id);
    if (e) e.emote.visible = false;
  });
  es.addEventListener('done', finish);
  es.addEventListener('error', (ev) => {
    if (ev.data) { try { alert(JSON.parse(ev.data).message); } catch {} }
    finish();
  });
}

function tileBase(e) {
  const i = state.personas.indexOf(e.persona);
  const cols = COLS_BY_MODE[state.mode];
  const col = i % cols, row = Math.floor(i / cols);
  return (col + row) % 2 ? TILE_A : TILE_B;
}

function applyResult(d) {
  const e = state.byId.get(d.id);
  if (!e) return;
  e.result = { decision: d.decision, reason: d.reason };
  const col = VERDICT_COLOR[d.decision];
  e.tile.material.color.setHex(col);
  e.tile.material.emissive.setHex(col);
  e.tile.material.emissiveIntensity = 0.35;
  e.jump = 0.0001;                 // trigger a little hop
  setEmote(e, d.decision);
  setTimeout(() => { if (state.selectedId !== d.id) e.emote.visible = false; }, 2800);
  if (state.selectedId === d.id) refreshDrawer();
}

function setEmote(e, kind) {
  e.emote.material.map = emoteTexture(EMOTE[kind], EMOTE_HEX[kind]);
  e.emote.material.needsUpdate = true;
  e.emote.visible = true;
}

function finish() {
  if (state.es) { state.es.close(); state.es = null; }
  state.running = false;
  $('#pitch-btn').disabled = false;
  $('#idea').disabled = false;
  $('#progress-bar').style.width = '100%';
  setTimeout(() => { $('#progress').hidden = true; }, 600);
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

/* ---------- Picking (raycaster) ---------- */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downXY = null;

renderer.domElement.addEventListener('pointerdown', (e) => { downXY = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downXY) return;
  const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]);
  downXY = null;
  if (moved > 6) return;                 // it was an orbit drag, not a click
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(world.children, true);
  for (const hit of hits) {
    let o = hit.object;
    while (o && o.userData.id === undefined) o = o.parent;
    if (o && o.userData.id !== undefined) { openDrawer(o.userData.id); return; }
  }
});

/* ---------- Drawer (same content as 2D view) ---------- */
function openDrawer(id) {
  state.selectedId = id;
  state.byId.forEach((e, eid) => {
    e.group.visible = true;
    e.group.scale.setScalar(eid === id ? 1.18 : 1);
    e.group.traverse((o) => { if (o.material && o.material.opacity !== undefined) {
      o.material.transparent = eid !== id; o.material.opacity = eid === id ? 1 : 0.5;
    }});
    if (eid === id && e.result) e.emote.visible = true;
  });
  refreshDrawer();
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  const scrim = $('#drawer-scrim'); scrim.hidden = false;
  requestAnimationFrame(() => scrim.classList.add('show'));
}
function closeDrawer() {
  state.selectedId = null;
  state.byId.forEach((e) => {
    e.group.scale.setScalar(1);
    e.group.traverse((o) => { if (o.material && o.material.opacity !== undefined) {
      o.material.transparent = false; o.material.opacity = 1;
    }});
  });
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  const scrim = $('#drawer-scrim'); scrim.classList.remove('show');
  setTimeout(() => { scrim.hidden = true; }, 300);
}
function refreshDrawer() {
  const e = state.byId.get(state.selectedId);
  if (!e) return;
  const p = e.persona, r = e.result;
  const vl = SET_LABELS[state.mode].verdict;
  const verdict = r
    ? `<div class="d-verdict ${r.decision}">${vl[r.decision]}</div>`
    : `<div class="d-verdict pending">${state.running ? 'Thinking…' : 'No verdict yet'}</div>`;
  const quote = r
    ? `<p class="d-quote ${r.decision}">“${esc(r.reason)}”</p>`
    : `<p class="d-quote">No verdict yet. Pitch an idea to hear their take.</p>`;
  $('#drawer-body').innerHTML = (state.mode === 'investors')
    ? investorBody(p, verdict, quote) : consumerBody(p, verdict, quote);
}
function consumerBody(p, verdict, quote) {
  const ocean = TRAITS.map(([k, l]) => `
    <div class="d-trait"><label>${l}</label>
      <div class="track"><div class="fill" style="width:${p.ocean[k]}%"></div></div>
      <span class="val">${p.ocean[k]}</span></div>`).join('');
  const tags = (a) => (a || []).map((v) => `<span class="d-tag">${esc(v)}</span>`).join('');
  return `${verdict}
    <h2 class="d-name">${esc(p.name)}</h2>
    <p class="d-sub">${p.age} · ${esc(p.gender)} · ${esc(p.country)}</p>${quote}
    <div class="d-section-title">Profile</div>
    <div class="d-meta">
      <div><span>Occupation</span><b>${esc(p.job)}</b></div>
      <div><span>Income</span><b>$${Number(p.income_usd_per_year).toLocaleString()}/yr</b></div>
    </div>
    <div class="d-section-title">Personality (OCEAN)</div><div class="d-ocean">${ocean}</div>
    <div class="d-section-title">Values</div><div class="d-tags">${tags(p.values)}</div>
    <div class="d-section-title">Pain points</div><div class="d-tags">${tags(p.pain_points)}</div>
    <div class="d-section-title">Buying behavior</div>
    <p class="d-sub" style="margin:0">${esc(p.buying_behavior)}</p>`;
}
function investorBody(p, verdict, quote) {
  return `${verdict}
    <h2 class="d-name">${esc(p.name)}</h2>
    <p class="d-sub">${esc(p.role)} · ${esc(p.firm)}</p>${quote}
    <div class="d-section-title">Focus</div><p class="d-sub" style="margin:0 0 6px">${esc(p.focus)}</p>
    <div class="d-section-title">Thesis</div><p class="d-sub" style="margin:0">${esc(p.thesis)}</p>
    <div class="d-section-title">Invests when</div><p class="d-sub" style="margin:0">${esc(p.looks_for)}</p>
    <div class="d-section-title">Passes when</div><p class="d-sub" style="margin:0">${esc(p.passes_when)}</p>`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

/* ---------- Render loop ---------- */
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  state.byId.forEach((e) => {
    let y = 0;
    if (state.running && !e.result) {
      y = Math.sin(t * 3 + e.phase) * 0.05;       // gentle "thinking" bob
    }
    if (e.jump !== undefined) {                    // one-shot hop on verdict
      e.jump += 0.06;
      y = Math.max(y, Math.sin(e.jump * Math.PI) * 0.35);
      if (e.jump >= 1) delete e.jump;
    }
    e.group.position.y = y;
  });
  controls.update();
  renderer.render(scene, camera);
}

/* ---------- Resize ---------- */
function resize() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  renderer.setSize(w, h);
  const cols = COLS_BY_MODE[state.mode];
  const rows = Math.ceil(state.personas.length / cols);
  frameCamera((cols - 1) * SPACING, (rows - 1) * SPACING);
}
window.addEventListener('resize', resize);

/* ---------- Wiring ---------- */
$('#pitch-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const idea = $('#idea').value.trim();
  if (idea) pitch(idea);
});
$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer-scrim').addEventListener('click', closeDrawer);
document.querySelectorAll('#modes button').forEach((b) =>
  b.addEventListener('click', () => switchMode(b.dataset.mode)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

resize();
await buildRoom();
resize();
animate();
