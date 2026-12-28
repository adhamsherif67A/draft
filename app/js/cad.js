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

  if (!solids.length) {
    say('app', T('Say what the part is and its numbers, like "cube 40" or "a plate 80 by 40 by 6".'));
  }
}

function openSheet(on) {
  const sheet = $('#cadx');
  if (!sheet) return;
  sheet.classList.toggle('on', !!on);
  document.documentElement.classList.toggle('cadx-lock', !!on);
  if (on) setTimeout(resize, 30);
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
    say('app', M('What I assumed: ', 'اللي افترضته: ') + part.assumptions.join('; ') + '.');
  }
  say('app', M('Change any number under the model and it follows. Nothing is asked again.',
    'غيّر أي رقم تحت الموديل وهو يتبعه. ما بيسألش تاني.'));
  if (status) {
    status.textContent = (via === 'model'
      ? M('Read by the model.', 'اتقريت بالموديل.')
      : M('Read offline, on this device.', 'اتقريت على الجهاز، من غير نت.'))
      + ' ' + total();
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
  if (status) { status.textContent = T('Built from your sentence.') + ' ' + total(); status.classList.add('ok'); }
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
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.52, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const m = new THREE.Mesh(geo, mat);
  group.add(m); meshes.push(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24),
    new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 }));
  group.add(e); meshes.push(e);
  frame();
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

function paintParams() {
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
      el.addEventListener('input', () => setPlate(el.dataset.p, Number(el.value)));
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
    el.addEventListener('input', () => setParam(el.dataset.k, Number(el.dataset.i), Number(el.value)));
  });
  if (arBtn) arBtn.disabled = false;
}

function setParam(k, i, raw) {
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
  paintParams();
  if (status) { status.textContent = T('Edited by hand.') + ' ' + total(); status.classList.add('ok'); }
}

function setPlate(k, raw) {
  if (!plate || !Number.isFinite(raw)) return;
  const v = Math.max(k === 'n' ? 0 : 1, Math.round(raw));
  plate[k] = v;
  if (k === 'n' && !plate.d) plate.d = 5;
  if (k === 'd' && !plate.n) plate.n = 4;
  paintFlat();
  paintParams();
  if (status) { status.textContent = T('Edited by hand.') + ' ' + total(); status.classList.add('ok'); }
}

/* ---------- the part, in AR ---------- */

async function openAR() {
  if (!solids.length && !plate) return;
  const ar = await import('./ar.js?v=' + (window.__BUILD || '0'));
  if (ar.arIsOpen()) { ar.closeAR(); return; }
  const geos = plate ? [flatGeometry(plate)] : solids.map((s) => solidGeometry({ ...s }));
  ar.openAR({
    host: $('#cadx-view'),
    geos,
    dims: total(),
    onClose: () => {}
  });
}
