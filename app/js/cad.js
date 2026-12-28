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

let built = false;
let renderer, scene, camera, controls, group;
let meshes = [];
let solids = [];
let plate = null;
let log = null, input = null, status = null, params = null, arBtn = null;

const $ = (s) => document.querySelector(s);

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

function build(text) {
  const read = parseSolids(text);
  if (!read || !read.solids) {
    // a plate is not a solid: the flat path reads it, and it is a part all the same
    const flat = parseDescription(text);
    if (flat && flat.L) { buildFlat(flat, text); return; }
    const why = (read && read.refuse) ? read.refuse : T('That sentence does not name a solid I can build.');
    say('app', T(why));
    return;
  }
  plate = null;
  solids = read.solids.map((s) => ({ ...s }));
  paintModel();
  paintParams();
  // the assumptions, said out loud, one per line
  const lines = solids.map((s) => {
    const name = T((SOLID_NAME[s.shape] && SOLID_NAME[s.shape].en) || 'Part');
    const size = s.shape === 'cyl'
      ? 'Ø' + s.a + ' × ' + s.h + ' mm'
      : s.a + ' × ' + s.b + ' × ' + s.h + ' mm';
    const note = s.inherited ? T(' (sized from the solid under it)') : '';
    const stack = s.stack ? T(' standing on the one below') : '';
    return name + ' ' + size + note + stack;
  });
  say('app', T('Built it:') + ' ' + lines.join('; ') + '.');
  say('app', T('Change any number under the model and it follows. Nothing is asked again.'));
  if (status) {
    status.textContent = T('Built from your sentence.') + ' ' + total();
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
    const base = T((SOLID_NAME[s.shape] && SOLID_NAME[s.shape].en) || 'Part');
    // with more than one solid the rows have to say which solid they belong to
    const tag = !many ? '' : (solids.length === 2 ? T(i === 0 ? 'Base' : 'Top') : '#' + (i + 1));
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
