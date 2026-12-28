// The chat-and-viewer build screen.
//
// One sentence on the left builds the part; the part stands on the right with
// its numbers under it, every one of them a control. Changing a number here
// rebuilds the drawing's own geometry — the same solidGeometry the drawing
// screen uses — so the two screens can never disagree about a part.
//
// The reader is the local one in solids.js: no model is asked, nothing is sent
// anywhere, and the same sentence gives the same part every time.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { parseSolids, SOLID_NAME } from './solids.js';
import { solidGeometry, makeShape, parseDescription } from './draw.js';
import { T, getLang } from './i18n.js';
import { askProxy } from './proxy.js';

let built = false;
let renderer, scene, camera, controls, group;
let meshes = [];
let paused = false;
let solids = [];
let plate = null;
let log = null, input = null, status = null, params = null, arBtn = null;

const $ = (s) => document.querySelector(s);
const M = (en, ar) => (getLang() === 'ar' ? ar : en);

export function initCad() {
  if (built) return;
  built = true;
  log = $('#cadx-log');
  input = $('#cadx-input');
  status = $('#cadx-status');
  params = $('#cadx-params');
  arBtn = $('#cadx-ar');
  const canvas = $('#cadx-gl');
  const open = $('#cadx-open');
  const close = $('#cadx-close');

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 8000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8578, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.8, 1.5, 0.9);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1, 0.6, -0.8);
    scene.add(fill);
    group = new THREE.Group();
    scene.add(group);
    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.5;
    const ro = new ResizeObserver(resize);
    ro.observe($('#cadx-view'));
    resize();
    loop();
  } catch (e) {
    const host = $('#cadx-view');
    if (host) host.classList.add('no-gl');
    console.warn('cad view', e);
  }

  const send = () => {
    const text = (input.value || '').trim();
    if (!text) return;
    input.value = '';
    say('you', text);
    build(text);
  };
  $('#cadx-send').addEventListener('click', send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  open && open.addEventListener('click', () => openSheet(true));
  close && close.addEventListener('click', () => openSheet(false));
  arBtn && arBtn.addEventListener('click', openAR);
  const stlBtn = $('#cadx-stl');
  if (stlBtn) stlBtn.addEventListener('click', () => {
    if (!solids.length && !plate) return;
    save(new Blob([stlBytes(geosNow())], { type: 'model/stl' }), 'part.stl');
  });
  const usdzBtn = $('#cadx-usdz');
  if (usdzBtn) usdzBtn.addEventListener('click', async () => {
    if (!solids.length && !plate) return;
    try {
      const ar = await import('./ar.js?v=' + (window.__BUILD || '0'));
      const blob = await ar.usdzFor(geosNow());
      save(blob, 'part.usdz');
    } catch (e) { console.warn('usdz', e); }
  });

  if (!solids.length && !plate) {
    say('app', M('Say what the part is and its numbers, or take an example below.',
      'قول الجزء وأرقامه، أو خد مثال من اللي تحت.'));
  }
  paintExamples();
}

/* A logo is artwork, not geometry: the part stays a real solid and the picture
   is a thin disc on its top face, so the coin can be printed and the logo can
   travel into the AR file with it. */
let decal = null;
let decalTex = null;

async function applyLogo(url) {
  decal = url;
  decalTex = null;
  paintModel();
  if (status) { status.textContent = T('The logo is on the face of the coin.') + ' ' + isoDims(); status.classList.add('ok'); }
  const again = await import('./ar.js?v=' + (window.__BUILD || '0')).catch(() => null);
  if (again && again.arIsOpen && again.arIsOpen()) { again.closeAR(); await openAR(); }
}

function decalGeo() {
  const s = solids[0];
  if (!s || !decal) return null;
  const r = Math.min(s.a, s.b) * 0.40;
  const g = new THREE.CircleGeometry(r, 72);
  g.rotateX(-Math.PI / 2);
  g.translate(s.x + s.a / 2, s.z + s.h + 0.25, s.y + s.b / 2);
  g.userData.decal = decal;
  return g;
}

function openSheet(on) {
  const sheet = $('#cadx');
  if (!sheet) return;
  sheet.classList.toggle('on', !!on);
  document.documentElement.classList.toggle('cadx-lock', !!on);
  if (on) setTimeout(resize, 30);
}

/* Ready-made parts, one tap each. They are sentences, not saved models: the
   reader builds them the same way it builds anything typed by hand, so the rows
   can take them apart afterwards. */
const EXAMPLES = [
  { en: 'the AAST logo, on a coin', ar: 'شعار الأكاديمية على عملة', say: 'a cylinder 60 by 6', logo: 'assets/aastmt-logo.jpg' },
  { en: 'a lamp: base, stem and shade', ar: 'لمبة: قاعدة وساق وأباجورة', say: 'a cylinder 90 by 8 and a cylinder 24 by 130 on top and a pyramid 130 by 60 on top' },
  { en: 'a plate with four holes', ar: 'بلتة بأربع خروم', say: 'a plate 80 by 40 by 6 with four 5 mm holes in the corners' },
  { en: 'a stepped block', ar: 'بلوك بدرج', say: 'a cube 50 and a triangular prism 50 by 50 by 40 on top' },
  { en: 'a column on a base', ar: 'عمود على قاعدة', say: 'a cylinder 60 by 10 and a cylinder 30 by 90 on top' }
];

function paintExamples() {
  const host = $('#cadx-ex');
  if (!host) return;
  host.innerHTML = '<span class="cadx-exl">' + M('Examples', 'أمثلة') + '</span>' +
    EXAMPLES.map((x, i) => '<button class="cadx-exb" type="button" data-ex="' + i + '">' + M(x.en, x.ar || x.en) + '</button>').join('');
  host.querySelectorAll('[data-ex]').forEach((b) => {
    b.addEventListener('click', async () => {
      const x = EXAMPLES[Number(b.dataset.ex)];
      if (!x) return;
      input.value = x.say;
      say('you', x.say);
      await build(x.say);
      if (x.logo) await applyLogo(x.logo);
      // one tap, one part, and the desk view is already open under the thumb.
      // Apple's Quick Look still needs his own tap on the picture, so the panel
      // comes up with that picture ready instead of pretending to launch it.
      if (!solids.length && !plate) return;
      if (!(await arIsOpenNow())) await openAR();
      const view = $('#cadx-view');
      if (view) { try { view.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }
    });
  });
}

async function arIsOpenNow() {
  try { const ar = await import('./ar.js?v=' + (window.__BUILD || '0')); return ar.arIsOpen(); } catch (e) { return false; }
}

/* ---------- the conversation ---------- */

function say(who, text) {
  const row = document.createElement('div');
  row.className = 'cadx-row ' + (who === 'you' ? 'cadx-you' : 'cadx-datum');
  const who_ = document.createElement('span');
  who_.className = 'cadx-who';
  who_.textContent = who === 'you' ? T('You') : T('Datum');
  const body = document.createElement('p');
  body.className = 'cadx-say';
  body.textContent = text;
  row.appendChild(who_);
  row.appendChild(body);
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return row;
}

function solidName(shape) {
  const n = SOLID_NAME[shape];
  if (!n) return M('Part', 'قطعة');
  return getLang() === 'ar' ? n.ar : n.en;
}

const SPEC_SYSTEM = [
  'You turn one sentence into one part for a small CAD tool.',
  'Answer with JSON only, no prose and no code fence.',
  '{"ok":true,"shape":"cube|box|plate|cylinder|prism|pyramid","a":number,"b":number,"h":number,"holes":{"n":number,"d":number,"layout":"corners|center|line"},"assumptions":["short line", "..."]}',
  'or {"ok":false,"reason":"why not"}.',
  'Everything in millimetres. A missing unit means millimetres: never refuse for a missing unit.',
  'a is length, b is width or depth, h is height or thickness. A plate is a flat part: a by b by h.',
  'If the sentence contradicts itself, take the most sensible reading and say what you took in assumptions.',
  'Only give holes when the sentence asks for them: n how many, d diameter in mm, layout where they sit.'
].join(' ');

async function fromModel(text) {
  const system = SPEC_SYSTEM + ' Write every assumption line in ' +
    (getLang() === 'ar' ? 'Egyptian Arabic, the way an engineer here would say it.' : 'English.') +
    ' The numbers inside them stay numerals.';
  const r = await askProxy({ system, question: text, temperature: 0, maxOutputTokens: 300, timeoutMs: 15000 });
  if (!r || !r.ok || !r.text) return null;
  const m = String(r.text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let o = null;
  try { o = JSON.parse(m[0]); } catch (e) { return null; }
  if (!o || o.ok === false) return null;
  const num = (v, lo, hi, dflt) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : dflt;
  };
  const shape = String(o.shape || '').toLowerCase();
  const a = num(o.a, 1, 2000, null);
  const b = num(o.b, 1, 2000, null);
  const h = num(o.h, 1, 2000, null);
  if (!a || !b || !h) return null;
  const holes = o.holes && Number(o.holes.n) > 0 && Number(o.holes.d) > 0
    ? { n: Math.min(20, Math.round(Number(o.holes.n))), d: Math.min(500, Math.round(Number(o.holes.d))) }
    : null;
  const assumptions = Array.isArray(o.assumptions) ? o.assumptions.filter((x) => typeof x === 'string').slice(0, 4) : [];
  if (shape === 'plate') return { kind: 'plate', plate: { L: a, H: b, T: h, n: holes ? holes.n : 0, d: holes ? holes.d : 0, shape: 'plate' }, assumptions };
  const map = { cube: 'cube', box: 'prism', prism: 'prism', cylinder: 'cyl', pyramid: 'pyramid' };
  const t = map[shape];
  if (!t) return null;
  return { kind: 'solid', solids: [{ shape: t, a, b: (t === 'cyl' || t === 'pyramid') ? a : b, h, x: 0, y: 0, z: 0, stack: false }], assumptions };
}

function fromLocal(text) {
  const read = parseSolids(text);
  if (read && read.solids) {
    return { kind: 'solid', solids: read.solids.map((s) => ({ ...s })), assumptions: [] };
  }
  const flat = parseDescription(text);
  if (flat && flat.L) {
    return { kind: 'plate', plate: { L: Math.round(flat.L), H: Math.round(flat.H), T: Math.round(flat.T), n: flat.n || 0, d: flat.d || 0, shape: 'plate' }, assumptions: [] };
  }
  return null;
}

async function build(text) {
  decal = null; decalTex = null;
  const pending = say('app', M('Reading it…', 'بقراها…'));
  let part = null, via = 'model';
  try { part = await fromModel(text); } catch (e) { part = null; }
  if (!part) { via = 'local'; part = fromLocal(text); }
  if (pending && pending.parentNode) pending.parentNode.removeChild(pending);
  if (!part) {
    say('app', M('I could not read that as a part. Try "cube 40" or "a plate 80 by 40 by 6".',
      'مش قادر أقراها كقطعة. جرّب "مكعب 40" أو "بلتة 80 في 40 في 6".'));
    if (status) { status.textContent = M('Not built.', 'ما اتبناش.'); status.classList.remove('ok'); }
    return;
  }
  // a hole wider than the part cannot be cut: keep the part buildable and say so
  if (part.kind === 'plate' && part.plate.d) {
    const room = Math.min(part.plate.L, part.plate.H);
    if (part.plate.d >= room) {
      const fixed = Math.max(1, Math.round(room * 0.5));
      part.assumptions = (part.assumptions || []).concat([
        M('a hole of Ø' + part.plate.d + ' mm does not fit a ' + part.plate.L + ' × ' + part.plate.H + ' mm plate, so it is Ø' + fixed + ' mm',
          'خرم قطر ' + part.plate.d + ' مم مش داخل في بلتة ' + part.plate.L + ' × ' + part.plate.H + ' مم، فخليته ' + fixed + ' مم')
      ]);
      part.plate.d = fixed;
    }
  }
  if (part.kind === 'plate') {
    plate = part.plate; solids = [];
    paintFlat(); paintParams();
    const holes = plate.n && plate.d ? M(' · ' + plate.n + ' holes Ø' + plate.d + ' mm', ' · ' + plate.n + ' خروم قطر ' + plate.d + ' مم') : '';
    say('app', M('Built it: plate ' + plate.L + ' × ' + plate.H + ' × ' + plate.T + ' mm' + holes + '.',
      'اتبنى: بلتة ' + plate.L + ' × ' + plate.H + ' × ' + plate.T + ' مم' + holes + '.'));
  } else {
    plate = null; solids = part.solids.map((s) => ({ ...s }));
    paintModel(); paintParams();
    const lines = solids.map((s) => {
      const size = s.shape === 'cyl'
        ? 'Ø' + s.a + ' × ' + s.h + ' mm'
        : s.a + ' × ' + s.b + ' × ' + s.h + ' mm';
      const note = s.inherited ? M(' (sized from the solid under it)', ' (مقاسه من اللي تحته)') : '';
      const stack = s.stack ? M(' standing on the one below', ' واقف على اللي تحته') : '';
      return solidName(s.shape) + ' ' + size + note + stack;
    });
    say('app', M('Built it: ', 'اتبنى: ') + lines.join('; ') + '.');
  }
  if (part.assumptions && part.assumptions.length) {
    const assumed = part.assumptions.map((a) => String(a).replace(/\.+$/, '')).join('; ');
    say('app', M('What I assumed: ', 'اللي افترضته: ') + assumed + '.');
  }
  say('app', M('Change any number under the model and it follows. Nothing is asked again.',
    'غيّر أي رقم تحت الموديل وهو يتبعه. ما بيسألش تاني.'));
  if (status) {
    status.textContent = (via === 'model'
      ? M('Read by the model.', 'اتقريت بالموديل.')
      : M('Read offline, on this device.', 'اتقريت على الجهاز، من غير نت.'))
      + ' ' + isoDims();
    status.classList.add('ok');
  }
}

/* A plate, a bracket, anything the flat path reads: one outline pushed to a
   thickness, with holes if the sentence named them. */
function buildFlat(got, text) {
  plate = { L: Math.round(got.L), H: Math.round(got.H), T: Math.round(got.T), n: got.n || 0, d: got.d || 0, shape: 'plate' };
  solids = [];
  paintFlat();
  paintParams();
  const holes = plate.n && plate.d ? ' · ' + plate.n + ' × Ø' + plate.d + ' mm' : '';
  say('app', T('Built it:') + ' ' + T('plate') + ' ' + plate.L + ' × ' + plate.H + ' × ' + plate.T + ' mm' + holes + '.');
  say('app', T('Change any number under the model and it follows. Nothing is asked again.'));
  if (status) { status.textContent = T('Built from your sentence.') + ' ' + isoDims(); status.classList.add('ok'); }
}

// the flat path hands back an outline, not a solid: this pushes it to a
// thickness and stands it on the floor, the same way the drawing screen does
function flatGeometry(spec) {
  const shape = makeShape(spec);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: spec.T, bevelEnabled: false, curveSegments: 40, steps: 1 });
  geo.rotateX(-Math.PI / 2);
  const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute('position'));
  geo.translate(0, -box.min.y, 0);
  return geo;
}

function paintFlat() {
  if (!group || !plate) return;
  meshes.forEach((m) => { group.remove(m); try { m.geometry.dispose(); } catch (e) {} });
  meshes = [];
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const geo = flatGeometry(plate);
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xE3D6BE, roughness: 0.38, metalness: 0.22,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const m = new THREE.Mesh(geo, mat);
  group.add(m); meshes.push(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24),
    new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 }));
  group.add(e); meshes.push(e);
  frame();
}

function isoDims() {
  // the size is Latin digits in an Arabic sentence: isolate it or it reads back to front
  return '\u2066' + total() + '\u2069';
}

function total() {
  if (plate) return plate.L + ' × ' + plate.H + ' × ' + plate.T + ' mm';
  if (!solids.length) return '';
  const minX = Math.min(...solids.map((s) => s.x));
  const maxX = Math.max(...solids.map((s) => s.x + s.a));
  const maxY = Math.max(...solids.map((s) => s.y + s.b));
  const top = Math.max(...solids.map((s) => s.z + s.h));
  return Math.round(maxX - minX) + ' × ' + Math.round(maxY) + ' × ' + Math.round(top) + ' mm';
}

/* ---------- the model ---------- */

function paintModel() {
  if (!group) return;
  meshes.forEach((m) => { group.remove(m); try { m.geometry.dispose(); } catch (e) {} });
  meshes = [];
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.52, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const em = new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 });
  solids.forEach((s) => {
    const geo = solidGeometry(s);
    const m = new THREE.Mesh(geo, mat);
    group.add(m); meshes.push(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), em);
    group.add(e); meshes.push(e);
  });
  const dg = decalGeo();
  if (dg) {
    if (!decalTex) {
      decalTex = new THREE.TextureLoader().load(decal);
      if ('colorSpace' in decalTex) decalTex.colorSpace = THREE.SRGBColorSpace;
      decalTex.anisotropy = 4;
    }
    const dm = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({
      map: decalTex, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    }));
    group.add(dm); meshes.push(dm);
  }
  frame();
}

function frame() {
  if (!group || !group.children.length) return;
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) * 0.5 || 50;
  const dist = (r / Math.tan((camera.fov * Math.PI / 180) / 2)) * 1.62;
  const dir = new THREE.Vector3(0.62, 0.72, 0.66).normalize();
  camera.position.copy(centre.clone().add(dir.multiplyScalar(dist)));
  camera.lookAt(centre);
  controls.target.copy(centre);
  controls.update();
}

function resize() {
  const el = $('#cadx-view');
  if (!el || !renderer) return;
  const w = el.clientWidth, h = el.clientHeight;
  if (w < 8 || h < 8) return;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function loop() {
  requestAnimationFrame(loop);
  if (paused) return;
  if (controls) controls.update();
  if (renderer && scene && camera) renderer.render(scene, camera);
}

/* ---------- the numbers, under the model ---------- */

function restack() {
  let z = 0, x = 0;
  solids.forEach((s, i) => {
    if (i === 0) { s.x = 0; s.y = 0; s.z = 0; z = s.h; return; }
    if (s.stack) { s.x = solids[i - 1].x; s.y = solids[i - 1].y; s.z = z; z += s.h; return; }
    s.x = x; s.y = 0; s.z = 0; x += s.a + Math.max(10, Math.round(s.a * 0.35));
  });
}

const ROWS = { a: 'length', b: 'width', h: 'height' };

function paintParams(from) {
  if (!params) return;
  if (!solids.length && !plate) { params.innerHTML = ''; if (arBtn) arBtn.disabled = true; return; }
  if (plate) {
    const rows = [
      { k: 'L', label: 'length', v: plate.L },
      { k: 'H', label: 'height', v: plate.H },
      { k: 'T', label: 'thickness', v: plate.T }
    ];
    if (plate.n && plate.d) {
      rows.push({ k: 'd', label: 'hole Ø', v: plate.d });
      rows.push({ k: 'n', label: 'holes', v: plate.n });
    }
    params.innerHTML = rows.map((r) => {
      const id = 'cxp' + r.k;
      return '<label class="prow" for="' + id + '">' +
        '<span class="pl">' + T(r.label) + '</span>' +
        '<input class="pv" id="' + id + '" type="number" inputmode="decimal" min="0" step="1" data-p="' + r.k + '" value="' + r.v + '">' +
        '<input class="pr" type="range" min="1" max="' + (r.k === 'n' ? 12 : (r.k === 'T' ? 60 : 600)) + '" step="1" data-p="' + r.k + '" value="' + r.v + '">' +
        '<span class="pu">' + (r.k === 'n' ? '' : 'mm') + '</span></label>';
    }).join('');
    params.querySelectorAll('input').forEach((el) => {
      el.addEventListener('input', () => setPlate(el.dataset.p, Number(el.value), el));
    });
    if (arBtn) arBtn.disabled = false;
    return;
  }
  const items = [];
  const many = solids.length > 1;
  solids.forEach((s, i) => {
    const base = solidName(s.shape);
    // with more than one solid the rows have to say which solid they belong to
    const tag = !many ? '' : (solids.length === 2 ? M(i === 0 ? 'Base' : 'Top', i === 0 ? 'القاعدة' : 'اللي فوق') : '#' + (i + 1));
    const name = tag ? tag + ' · ' + base : base;
    ['a', 'b', 'h'].forEach((k) => {
      if (s.shape === 'cyl' && k === 'b') return;
      items.push({ i, k, name, label: ROWS[k], v: s[k] });
    });
  });
  params.innerHTML = items.map((it) => {
    const id = 'cx' + it.k + it.i;
    return '<label class="prow" for="' + id + '">' +
      '<span class="pl">' + it.name + ' · ' + T(it.label) + '</span>' +
      '<input class="pv" id="' + id + '" type="number" inputmode="decimal" min="1" step="1" ' +
        'data-k="' + it.k + '" data-i="' + it.i + '" value="' + it.v + '">' +
      '<input class="pr" type="range" min="1" max="300" step="1" ' +
        'data-k="' + it.k + '" data-i="' + it.i + '" value="' + Math.min(300, it.v) + '">' +
      '<span class="pu">mm</span></label>';
  }).join('');
  params.querySelectorAll('input').forEach((el) => {
    el.addEventListener('input', () => setParam(el.dataset.k, Number(el.dataset.i), Number(el.value), el));
  });
  if (from) {
    const again = params.querySelector('input[data-k="' + from.dataset.k + '"][data-i="' + (from.dataset.i || '') + '"]');
    if (again && again !== from && again.classList.contains('pv')) {
      try { again.focus({ preventScroll: true }); again.setSelectionRange(again.value.length, again.value.length); } catch (e) {}
    }
  }
  if (arBtn) arBtn.disabled = false;
}

/* The rows stay where they are while a hand is on them: only the numbers move.
   Rebuilding this markup under a drag replaces the slider mid-gesture and the
   drag dies after one step, which is exactly what a mouse drag was doing. */
function rowName(i) {
  const s = solids[i];
  if (!s) return '';
  const base = solidName(s.shape);
  const many = solids.length > 1;
  const tag = !many ? '' : (solids.length === 2 ? M(i === 0 ? 'Base' : 'Top', i === 0 ? 'القاعدة' : 'اللي فوق') : '#' + (i + 1));
  return tag ? tag + ' · ' + base : base;
}

function syncRow(pvSel, prSel, v, from, label) {
  if (!params) return;
  const pv = params.querySelector(pvSel);
  const pr = params.querySelector(prSel);
  if (pv && pv !== from) pv.value = v;
  if (pr) pr.value = Math.min(Number(pr.max) || 300, v);
  const node = pr || pv;
  const row = node && node.closest('.prow');
  const pl = row && row.querySelector('.pl');
  if (pl && label) pl.textContent = label;
}

function setParam(k, i, raw, from) {
  if (!Number.isFinite(raw)) return;
  const v = Math.max(1, Math.round(raw));
  const s = solids[i];
  if (!s) return;
  if (s.shape === 'cube' && v !== s[k]) s.shape = 'prism';
  s[k] = v;
  if (s.shape === 'cube') { s.a = s.b = s.h = v; }
  if ((s.shape === 'cyl' || s.shape === 'pyramid') && k === 'a') s.b = v;
  restack();
  paintModel();
  solids.forEach((s2, j) => {
    ['a', 'b', 'h'].forEach((k2) => {
      syncRow('input.pv[data-k="' + k2 + '"][data-i="' + j + '"]',
        'input.pr[data-k="' + k2 + '"][data-i="' + j + '"]',
        s2[k2], from, rowName(j) + ' · ' + T(ROWS[k2]));
    });
  });
  if (status) { status.textContent = T('Edited by hand.') + ' ' + isoDims(); status.classList.add('ok'); }
}

function setPlate(k, raw, from) {
  if (!plate || !Number.isFinite(raw)) return;
  const v = Math.max(k === 'n' ? 0 : 1, Math.round(raw));
  plate[k] = v;
  if (k === 'n' && !plate.d) plate.d = 5;
  if (k === 'd' && !plate.n) plate.n = 4;
  paintFlat();
  [['L', 'length'], ['H', 'height'], ['T', 'thickness'], ['d', 'hole Ø'], ['n', 'holes']].forEach((row) => {
    if (plate[row[0]] === undefined) return;
    syncRow('input.pv[data-p="' + row[0] + '"]', 'input.pr[data-p="' + row[0] + '"]', plate[row[0]], from, T(row[1]));
  });
  // a hole row that did not exist yet (holes set from nothing) needs its markup
  if (plate.d && !params.querySelector('input.pr[data-p="d"]')) paintParams(from);
  if (status) { status.textContent = T('Edited by hand.') + ' ' + isoDims(); status.classList.add('ok'); }
}

/* ---------- the files ---------- */

// the triangles on screen, as a binary STL: the file a printer or a slicer takes
function stlBytes(geos) {
  const tris = [];
  const v = new THREE.Vector3();
  geos.forEach((g) => {
    const pos = g.getAttribute('position');
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    const get = (i) => { const k = idx ? idx.getX(i) : i; return [pos.getX(k), pos.getY(k), pos.getZ(k)]; };
    for (let i = 0; i < n; i += 3) {
      const a = get(i), b = get(i + 1), c = get(i + 2);
      const ab = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const ac = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      const nr = ab.clone().cross(ac);
      if (nr.lengthSq() > 0) nr.normalize();
      tris.push([nr, a, b, c]);
    }
  });
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  let at = 84;
  tris.forEach(([nr, a, b, c]) => {
    [nr.x, nr.y, nr.z].forEach((f) => { dv.setFloat32(at, f, true); at += 4; });
    [a, b, c].forEach((p) => p.forEach((f) => { dv.setFloat32(at, f, true); at += 4; }));
    dv.setUint16(at, 0, true); at += 2;
  });
  return new Uint8Array(buf);
}

function geosNow() {
  if (plate) return [flatGeometry(plate)];
  const out = solids.map((s) => solidGeometry({ ...s }));
  const dg = decalGeo();
  if (dg) out.push(dg);
  return out;
}

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

/* ---------- the same reader, for the try-it on the home screen ---------- */

// The home block builds the part with this exact code path: the local reader
// first because it answers instantly, the model only when the local one cannot
// read the sentence. The geometry is solidGeometry, so the small view and the
// build screen can never show different parts.
export async function previewPart(text, opts) {
  const t = String(text || '').trim();
  if (!t) return null;
  let part = fromLocal(t);
  if (!part) { try { part = await fromModel(t); } catch (e) { part = null; } }
  if (!part) return null;
  if (part.kind === 'plate') {
    const p = part.plate;
    return { geos: [flatGeometry(p)], dims: p.L + ' × ' + p.H + ' × ' + p.T + ' mm' };
  }
  const ss = part.solids.map((x) => ({ ...x }));
  const geos = ss.map((x) => solidGeometry(x));
  if (opts && opts.logo && ss.length) geos.push(decalFor(ss[0], opts.logo));
  return { geos, dims: dimsOf(ss) };
}

// the artwork disc, built for any solid — the same one the build screen puts
// on the coin, so the small view and the sheet show the same object
function decalFor(s, url) {
  const r = Math.min(s.a, s.b) * 0.40;
  const g = new THREE.CircleGeometry(r, 72);
  g.rotateX(-Math.PI / 2);
  g.translate(s.x + s.a / 2, s.z + s.h + 0.25, s.y + s.b / 2);
  g.userData.decal = url;
  return g;
}

function dimsOf(ss) {
  if (!ss.length) return '';
  const minX = Math.min(...ss.map((s) => s.x));
  const maxX = Math.max(...ss.map((s) => s.x + s.a));
  const maxY = Math.max(...ss.map((s) => s.y + s.b));
  const top = Math.max(...ss.map((s) => s.z + s.h));
  return Math.round(maxX - minX) + ' × ' + Math.round(maxY) + ' × ' + Math.round(top) + ' mm';
}

// One button on the home screen: the same part, in the build screen, with the
// desk view already open.
export async function openBuildWith(text, opts) {
  initCad();
  openSheet(true);
  if (input) input.value = text || '';
  await build(text);
  if (opts && opts.logo) await applyLogo(opts.logo);
  if (opts && opts.ar && (solids.length || plate)) await openAR();
}

/* ---------- the part, in AR ---------- */

async function openAR() {
  if (!solids.length && !plate) return;
  const ar = await import('./ar.js?v=' + (window.__BUILD || '0'));
  if (ar.arIsOpen()) { ar.closeAR(); return; }
  // one part, one picture: the viewer stops drawing while AR has the panel, or
  // two copies of the same part end up on top of each other
  paused = true;
  const canvas = $('#cadx-gl');
  if (canvas) canvas.style.visibility = 'hidden';
  const geos = plate ? [flatGeometry(plate)] : solids.map((s) => solidGeometry({ ...s }));
  const dg = decalGeo();
  if (dg) geos.push(dg);
  ar.openAR({
    host: $('#cadx-view'),
    geos,
    dims: total(),
    onClose: () => {
      paused = false;
      if (canvas) canvas.style.visibility = '';
    }
  });
}
