import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { parseDims, mergeSpecs, describe, toSTL, verifyPart, EXAMPLE } from './geometry.js';
import { traceProfile, selfIntersects } from './outline.js';
import { savePart, parts } from './parts.js';
import { askProxy } from './proxy.js';
import { parseSolids, isoSvg, SOLID_NAME } from './solids.js';
import { T } from './i18n.js';

let renderer, scene, camera, controls, group, ground, mesh, edges;
let typedSpec = null, readSpec = null, shapeOverride = null, unit = 'mm';
let spec = { ...EXAMPLE, from: { L: 'example', H: 'example', T: 'example', n: 'example', d: 'example' } };
let ocrWorker = null, lastImage = null, dark = false;
let profile = null;          // { points:[[x,y]...] in px, width, height, corners }
let vectorHoles = null;      // cut-outs in the same units as profile.points, when the part came from a figure
let profileNote = '';        // what the reader did, in plain words
let refused = '';            // set when the photo cannot be trusted
let sawPhoto = false;
let savedL = 0;   // the width of a part reopened from the history

const $ = (s) => document.querySelector(s);

export function initDraw() {
  const go = $('#cad-go');
  if (go) go.addEventListener('click', runDescribe);
  const desc = $('#cad-desc');
  if (desc) desc.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runDescribe(); } });
  const clr = $('#draw-clear');
  if (clr) clr.addEventListener('click', clearDrawing);
  // the part on a real desk: its own module, loaded on the click, so the
  // drawing path never waits for a camera
  const cadOpen = $('#cadx-open');
  if (cadOpen) cadOpen.addEventListener('click', async () => {
    try {
      const m = await import('./cad.js?v=' + (window.__BUILD || '0'));
      m.initCad();
      document.getElementById('cadx').classList.add('on');
      document.documentElement.classList.add('cadx-lock');
    } catch (e) { console.warn('chat build', e); toast('The build screen could not load.'); }
  });
  const arBtn = $('#ar-open');
  if (arBtn) arBtn.addEventListener('click', async () => {
    let ar;
    try { ar = await import('./ar.js?v=' + (window.__BUILD || '0')); } catch (e) { toast('The desk view could not load.'); return; }
    if (ar.arIsOpen()) { ar.closeAR(); arBtn.classList.remove('on'); return; }
    const part = partForAR();
    if (!part) { toast(T('Build a part first.')); return; }
    arBtn.classList.add('on');
    // the panel's own canvas stops showing while AR has the panel: one part, one picture
    const gl = $('#gl');
    if (gl) gl.style.visibility = 'hidden';
    ar.openAR({
      host: $('#model-stage'),
      geos: part.geos,
      dims: part.dims,
      onClose: () => { arBtn.classList.remove('on'); if (gl) gl.style.visibility = ''; }
    });
  });
  // a drawing keeps its prompts: open the screen and the stack comes back with it
  sanitizeStack();
  paintStack();
  if (drawStack.prompts.length) { try { replayStack(''); } catch (e) { console.warn('stack replay', e); } }
  paintParams();
  const canvas = $('#gl');
  // A laptop without graphics acceleration cannot make a WebGL context, and the
  // constructor throws. That must not take the rest of the tool with it: the
  // photo, the trace, the size and the STL do not need the 3D view.
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  } catch (e) {
    renderer = null;
    const stage = $('#model-stage');
    if (stage) {
      const off = document.createElement('div');
      off.className = 'gl-off';
      off.textContent = 'This browser will not draw the 3D view: it needs graphics acceleration. The drawing, the size and the STL still work.';
      stage.insertBefore(off, stage.firstChild);
    }
    console.warn('webgl unavailable', e);
  }

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 8000);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8578, 1.15);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(0.8, 1.5, 0.9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -400; key.shadow.camera.right = 400;
  key.shadow.camera.top = 400; key.shadow.camera.bottom = -400;
  key.shadow.camera.near = 1; key.shadow.camera.far = 3000; key.shadow.bias = -0.0015;
  key.shadow.radius = 3;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(-1, 0.6, -0.8);
  scene.add(fill);

  ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.2 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  group = new THREE.Group();
  scene.add(group);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.55;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.35;
  canvas.addEventListener('pointerdown', () => { controls.autoRotate = false; });
  canvas.addEventListener('wheel', (e) => { if (e.ctrlKey) return; controls.autoRotate = false; }, { passive: true });

  const ro = new ResizeObserver(() => resize());
  ro.observe($('#model-stage'));
  resize();
  build();

  // reopening a saved part: its outline and size come back exactly as they were
  try {
    const openId = localStorage.getItem('draft.openPart');
    if (openId) {
      localStorage.removeItem('draft.openPart');
      const saved = parts().find(p => p.id === openId);
      if (saved && saved.profile && saved.profile.length > 2) {
        profile = { points: saved.profile, width: Math.max(1, Math.max(...saved.profile.map(q => q[0])) - Math.min(...saved.profile.map(q => q[0]))), height: Math.max(1, Math.max(...saved.profile.map(q => q[1])) - Math.min(...saved.profile.map(q => q[1]))), corners: saved.profile.length };
        savedL = saved.L;
        profileNote = `Reopened “${saved.name}” — its outline and size are as you saved them.`;
        recompute();
      }
    }
  } catch (e) { console.warn('reopen', e); }

  // typed line
  const input = $('#dims-input');
  input.addEventListener('input', () => {
    typedSpec = input.value.trim() ? parseDims(input.value, unit) : null;
    recompute();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });

  $('#unit-sel').addEventListener('change', (e) => {
    unit = e.target.value;
    if (input.value.trim()) typedSpec = parseDims(input.value, unit);
    recompute();
  });

  $('#shape-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    [...$('#shape-seg').children].forEach(x => x.classList.toggle('on', x === b));
    shapeOverride = b.dataset.shape;
    profile = null;
    recompute();
  });

  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadImage(f);
  });

  const stage = $('#draw-stage');
  ['dragenter', 'dragover'].forEach(ev => stage.addEventListener(ev, (e) => {
    e.preventDefault(); $('#dropzone').style.display = 'flex'; $('#dropzone').classList.add('over');
  }));
  ['dragleave', 'drop'].forEach(ev => stage.addEventListener(ev, (e) => {
    e.preventDefault(); $('#dropzone').classList.remove('over');
    if (ev === 'dragleave' && e.relatedTarget && stage.contains(e.relatedTarget)) return;
    if (!$('#draw-img').src.endsWith('drawing-example.svg')) $('#dropzone').style.display = 'none';
  }));
  stage.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) loadImage(f);
  });

  $('#btn-read').addEventListener('click', () => {
    if (lastImage) runOCR();
    else toast('Add a photo first, or type the numbers.');
  });

  $('#btn-stl').addEventListener('click', download);

  $('#draw-img').addEventListener('click', () => $('#file-input').click());
  updateCaption();
}

function resize() {
  const el = $('#model-stage');
  if (!el) return;
  let w = el.clientWidth, h = el.clientHeight;
  if (w < 8 || h < 8) { const r = el.getBoundingClientRect(); w = Math.round(r.width) || 400; h = Math.round(r.height) || 300; }
  if (renderer) {
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  frame();
}

function frame() {
  // one part, or a stack of solids: fit whatever is actually in the scene
  const obj = mesh || (group && group.children.length ? group : null);
  if (!obj) return;
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) * 0.5 || 50;
  const dist = r / Math.tan((camera.fov * Math.PI / 180) / 2) * 1.62;
  const dir = new THREE.Vector3(0.62, 0.72, 0.66).normalize();
  camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
  camera.lookAt(center);
  controls.target.copy(center);
  controls.update();
  ground.position.y = box.min.y - 1.2;
}

export function makeShape(spec) {
  const { L, H, T, n, d } = spec;
  const shape = new THREE.Shape();
  const hx = L / 2, hy = H / 2;
  if (spec.profile && spec.profile.length > 2) {
    spec.profile.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
    shape.closePath();
    // Cut-outs that came with the outline (a plate with holes, a slotted bracket)
    // are cut through the same extrusion. A photographed profile has none.
    if (Array.isArray(spec.holes)) {
      for (const h of spec.holes) {
        if (!Array.isArray(h) || h.length < 3) continue;
        const path = new THREE.Path();
        h.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        path.closePath();
        shape.holes.push(path);
      }
    }
    return shape;
  }
  if (spec.shape === 'bracket') {
    const t = Math.min(T, Math.min(L, H) * 0.6);
    shape.moveTo(-hx, -hy);
    shape.lineTo(hx, -hy);
    shape.lineTo(hx, -hy + t);
    shape.lineTo(-hx + t, -hy + t);
    shape.lineTo(-hx + t, hy);
    shape.lineTo(-hx, hy);
    shape.closePath();
  } else {
    shape.moveTo(-hx, -hy);
    shape.lineTo(hx, -hy);
    shape.lineTo(hx, hy);
    shape.lineTo(-hx, hy);
    shape.closePath();
  }
  if (n > 0 && d > 0) {
    const rad = Math.min(d / 2, Math.min(L, H) * 0.35);
    for (let i = 0; i < n; i++) {
      const path = new THREE.Path();
      let cx, cy;
      if (spec.shape === 'bracket') {
        const t = Math.min(T, Math.min(L, H) * 0.6);
        cx = -hx + (L * (i + 1)) / (n + 1);
        cy = -hy + t / 2;
      } else {
        cx = -hx + (L * (i + 1)) / (n + 1);
        cy = 0;
      }
      path.absarc(cx, cy, rad, 0, Math.PI * 2, true);
      shape.holes.push(path);
    }
  }
  return shape;
}

// Show a part that came from somewhere other than the trace (OpenSCAD code).
function showGeometry(geo) {
  if (mesh) { group.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (edges) { group.remove(edges); edges.geometry.dispose(); edges = null; }
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.52, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  const em = new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 });
  edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), em);
  group.add(edges);
  frame();
}

/* A description typed in the box is built here, on this laptop, by the same
   geometry code the drawing path uses: no model, no download, no network.
   It reads the shapes this app actually makes — plates, brackets, discs and
   rings — and refuses the rest out loud instead of guessing. */
const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
const WORDS = {
  'أربع': 4, 'اربع': 4, 'أربعة': 4, 'اربعة': 4, 'خمس': 5, 'خمسة': 5, 'ست': 6, 'ستة': 6,
  'تلات': 3, 'ثلاث': 3, 'تلاتة': 3, 'ثلاثة': 3, 'اتنين': 2, 'اثنين': 2, 'تون': 2, 'واحد': 1,
  'four': 4, 'five': 5, 'six': 6, 'three': 3, 'two': 2, 'one': 1
};

function plainText(t) {
  return String(t || '')
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => AR_DIGITS[c] || c)
    .replace(/[\u060C\u061B]/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function poly(cx, cy, r, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

/* The description in numbers. Everything it cannot read is left out, and the
   caller refuses when there is not enough to make a real part. */
export function parseDescription(text) {
  let t = plainText(text);
  if (!t) return null;
  const N = '(\\d+(?:[.,]\\d+)?)';
  const num = (x) => Number(String(x).replace(',', '.'));
  const grab = (re) => { const m = t.match(re); return m ? num(m[1]) : null; };

  const isRing = /حلقة|حلقه|رينج|ring|washer/.test(t);
  const isCircle = isRing || /دايرة|دائرة|قرص|circle|disc|disk/.test(t);
  const isBracket = /براكيت|bracket|زاوية|angle/.test(t);
  const shape = isCircle ? 'circle' : (isBracket ? 'bracket' : 'plate');

  // the holes are read first and taken out of the text, so "قطر 5" there is not
  // mistaken for the part's own diameter
  const holeRe = new RegExp('(?:خرم|خرمين|خوارم|hole|holes)[^0-9,،]{0,16}?(?:قطر|dia|ø|of)?\\s*' + N);
  const holeRe2 = new RegExp(N + '\\s*(?:mm|مم)?\\s*(?:قطر\\s*)?(?:خرم|خرمين|خوارم|holes?|dia\\.?(?!meter))');
  const dHole = grab(holeRe2) != null ? grab(holeRe2) : grab(holeRe);
  if (dHole != null) { t = t.replace(holeRe, ' ').replace(holeRe2, ' '); }

  const Tbefore = grab(new RegExp('(?:سمك|thickness|thick|\\bt\\b)\\s*[=:]?\\s*' + N));
  const Tafter = grab(new RegExp(N + '\\s*(?:mm|مم)?\\s*(?:thick|thickness|سمك)'));
  const T = Tbefore != null ? Tbefore : Tafter;
  const dRadius = grab(new RegExp('(?:نصف قطر|radius)[^0-9,،]{0,10}?' + N));
  const dOuterBefore = grab(new RegExp('(?:قطر|diameter|dia\\.?|ø|across)[^0-9,،]{0,10}?' + N));
  const dOuterAfter = grab(new RegExp(N + '\\s*(?:mm|مم)?\\s*(?:across|diameter|dia\\.?|قطر)'));
  const dOuter = dOuterBefore != null ? dOuterBefore : dOuterAfter;
  const triple = t.match(new RegExp(N + '\\s*(?:في|by|x|×)\\s*' + N + '\\s*(?:في|by|x|×)\\s*' + N));
  const pair = t.match(new RegExp(N + '\\s*(?:في|by|x|×)\\s*' + N));
  const nWord = Object.keys(WORDS).find((w) => t.includes(w));

  // "a circle radius 90 with another radius 60 inside it" is a ring: the second
  // radius is the hole, never something to leave out.
  const radii = [];
  { const re = new RegExp('(?:نصف قطر|radius)[^0-9,،]{0,10}?' + N, 'g'); let m; while ((m = re.exec(t))) radii.push(num(m[1])); }
  let L = null, H = null, d = 0, n = 0;
  if (isCircle) {
    const outer = radii.length ? radii[0] * 2 : (dRadius ? dRadius * 2 : dOuter);
    if (!outer) return null;
    L = H = Math.round(outer);
    if (isRing || radii.length >= 2) {
      if (radii.length >= 2) {
        const inner = Math.round(radii[1] * 2);
        if (!(inner > 0.5 && inner < L - 0.5)) return null;
        d = inner;
        n = 1;
        let thick = T;
        if (thick == null && triple) thick = num(triple[3]);
        if (thick == null) return null;
        return { shape, L, H, T: Math.round(thick), d, n };
      }
      const rest = (t.match(new RegExp(N, 'g')) || []).map(num).filter((v) => v > 0 && v !== outer && v !== T && v !== (dRadius || 0));
      const inner = rest.length ? rest[0] : outer / 2;
      if (!(inner > 0.5 && inner < outer - 0.5)) return null;
      d = Math.round(inner);
      n = 1;
    }
  } else {
    if (triple) { L = Math.round(num(triple[1])); H = Math.round(num(triple[2])); }
    else if (pair) { L = Math.round(num(pair[1])); H = Math.round(num(pair[2])); }
    else if (dOuter) { L = H = Math.round(dOuter); }
    if (!L || !H) return null;
    if (dHole && dHole !== L && dHole !== H) { d = Math.round(dHole); n = nWord ? WORDS[nWord] : 4; }
  }
  let thick = T;
  if (thick == null && triple) thick = num(triple[3]);
  if (thick == null) return null;
  if (!(L >= 5 && L <= 2000 && H >= 5 && H <= 2000 && thick >= 1 && thick <= 500)) return null;
  return { shape, L, H, T: Math.round(thick), d, n };
}

/* The panel beside the model shows the part that was described, drawn from the
   same numbers it was built from, so it is never an unrelated example drawing. */
function paintPlan(got) {
  const host = $('#draw-plan');
  const img = $('#draw-img');
  const label = $('#draw-src');
  if (label) label.textContent = 'From your description';
  if (img) img.style.display = 'none';
  const drop = $('#dropzone');
  if (drop) drop.style.display = 'none';
  if (!host) return;
  const W = 440, H = 320, pad = 52;
  const k = Math.min((W - 2 * pad) / got.L, (H - 2 * pad) / got.H);
  const w = got.L * k, h = got.H * k;
  const x0 = (W - w) / 2, y0 = (H - h) / 2;
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.4" style="color:var(--ink)">';
  if (got.shape === 'circle') {
    const cx = W / 2, cy = H / 2;
    svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (w / 2) + '"/>';
    if (got.d) svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (got.d / 2) * k + '"/>';
  } else {
    svg += '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '"/>';
    if (got.n > 0 && got.d > 0) {
      const r = (got.d / 2) * k, inset = Math.max(r * 1.8, 4 * k);
      if (got.n >= 4) {
        [[x0 + inset, y0 + inset], [x0 + w - inset, y0 + inset], [x0 + w - inset, y0 + h - inset], [x0 + inset, y0 + h - inset]]
          .forEach(([x, y]) => { svg += '<circle cx="' + x + '" cy="' + y + '" r="' + r + '"/>'; });
      } else {
        for (let i = 0; i < got.n; i++) {
          const x = x0 + inset + (i * (w - 2 * inset)) / Math.max(1, got.n - 1);
          svg += '<circle cx="' + x + '" cy="' + (y0 + h / 2) + '" r="' + r + '"/>';
        }
      }
    }
  }
  svg += '<path d="M ' + x0 + ' ' + (y0 + h + 24) + ' H ' + (x0 + w) + '" stroke-width="0.9"/>';
  svg += '<text x="' + (x0 + w / 2) + '" y="' + (y0 + h + 42) + '" text-anchor="middle" font-size="15" fill="currentColor" stroke="none">' + got.L + '</text>';
  svg += '<path d="M ' + (x0 + w + 24) + ' ' + y0 + ' V ' + (y0 + h) + '" stroke-width="0.9"/>';
  svg += '<text x="' + (x0 + w + 40) + '" y="' + (y0 + h / 2) + '" font-size="15" fill="currentColor" stroke="none">' + got.H + '</text>';
  svg += '<text x="' + x0 + '" y="' + (y0 - 18) + '" font-size="14" fill="currentColor" stroke="none">t = ' + got.T + ' mm</text>';
  svg += '</svg>';
  host.innerHTML = svg;
  host.hidden = false;
}

/* A photo or a traced figure takes the panel back. */
function clearPlan() {
  const host = $('#draw-plan');
  if (host) { host.hidden = true; host.innerHTML = ''; }
  const img = $('#draw-img');
  if (img) img.style.display = '';
}

/* The sentence goes to the model, and the model answers with numbers only. The
   part is then built here from those numbers by the same geometry code the rest
   of the app uses, so what comes out is exactly what was written down — the
   model never draws and never chooses a size. */
const SPEC_RULES = [
  'You turn one sentence about a mechanical part into numbers for a CAD app.',
  'Answer with ONE JSON object and nothing else, no prose, no code fence.',
  '{"ok":true,"shape":"ring"|"disc"|"plate"|"bracket","L":number,"H":number,"T":number,"d":number,"n":number}',
  'shape "disc": a round plate; L and H are both its diameter.',
  'shape "ring": a disc with a concentric hole; L and H are the outer diameter, d is the hole diameter.',
  'shape "plate": a rectangle L by H, optionally with n holes of diameter d.',
  'shape "bracket": an L-shaped bracket, L by H.',
  'T is the thickness in millimetres. If the sentence gives no thickness, use 6.',
  'All numbers are millimetres taken from the sentence and unchanged: a radius of 90 is a diameter of 180, a radius of 60 is a hole of 120.',
  'Use 0 for d and n when there are no holes.',
  'Never invent a shape or a number the sentence does not describe.',
  'Two circles, one inside the other, are a ring: the outer radius becomes the outer diameter and the inner radius becomes the hole diameter. A washer is a ring.',
  'A single circle is a disc. A rectangle is a plate. An L is a bracket. These four are always buildable, so never refuse them.',
  'If the sentence describes something this app cannot make, answer {"ok":false,"reason":"<short reason in Egyptian Arabic, 12 words at most>"}.'
].join('\n');

function specNumbers(o) {
  const num = (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const shape = String(o.shape || '').toLowerCase();
  if (!['ring', 'disc', 'plate', 'bracket'].includes(shape)) return null;
  let L = num(o.L), H = num(o.H), T = num(o.T), d = num(o.d) || 0, n = num(o.n) || 0;
  if (T == null) T = 6;
  if (shape === 'disc' || shape === 'ring') { if (L == null && H != null) L = H; if (H == null && L != null) H = L; }
  if (!(L >= 5 && L <= 2000 && H >= 5 && H <= 2000 && T >= 1 && T <= 500)) return null;
  if (d < 0 || d > Math.min(L, H) - 1) return null;
  if (shape === 'ring' && !(d > 1)) return null;
  if (shape === 'plate' && n > 0 && !(d > 0)) return null;
  if (n > 20) return null;
  return {
    shape: shape === 'ring' ? 'circle' : shape, L: Math.round(L), H: Math.round(H),
    T: Math.round(T), d: Math.round(d), n: Math.round(n)
  };
}

async function specFromWords(text) {
  const r = await askProxy({ system: SPEC_RULES, question: text, temperature: 0, maxOutputTokens: 300, timeoutMs: 15000 });
  if (!r || !r.ok || !r.text) throw new Error('no-answer');
  const m = String(r.text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no-json');
  let o = null;
  try { o = JSON.parse(m[0]); } catch (e) { throw new Error('bad-json'); }
  if (o && o.ok === false) return { refuse: String(o.reason || '').trim() || 'مش قادر أحوّل الجملة دي لأبعاد دقيقة.' };
  const got = specNumbers(o);
  if (!got) return { refuse: 'The model did not give usable numbers for that, so nothing was built.' };
  return { got };
}

/* Everything a built part needs, in one place, whichever route read the words. */
function applySpec(got) {
  profile = null;
  vectorHoles = null;
  typedSpec = { L: got.L, H: got.H, T: got.T, n: 0, d: 0 };
  shapeOverride = got.shape === 'circle' ? 'plate' : got.shape;
  const cx = got.L / 2, cy = got.H / 2;
  if (got.shape === 'circle') {
    // a disc is a polygon outline: the same shape code, the same STL
    profile = { points: poly(cx, cy, got.L / 2, 72), width: got.L, height: got.H, corners: 72, vector: true };
    vectorHoles = got.d ? [poly(cx, cy, got.d / 2, 72)] : null;
  } else if (got.shape === 'plate' && got.n > 0 && got.d > 0) {
    // a plate with holes goes down the same outline-and-cut-outs path the
    // drawing uses, which is the one that is checked and exported every day
    const rect = [[0, 0], [got.L, 0], [got.L, got.H], [0, got.H]];
    const r = got.d / 2;
    const inset = Math.max(r * 1.8, 4);
    const pts = [];
    if (got.n >= 4) {
      pts.push([inset, inset], [got.L - inset, inset], [got.L - inset, got.H - inset], [inset, got.H - inset]);
    } else {
      for (let i = 0; i < got.n; i++) pts.push([inset + (i * (got.L - 2 * inset)) / Math.max(1, got.n - 1), cy]);
    }
    profile = { points: rect, width: got.L, height: got.H, corners: 4, vector: true };
    vectorHoles = pts.map(([x, y]) => poly(x, y, r, 40));
  }
  recompute();
  if (refused) return { ok: false, why: refused };
  paintPlan(got);
  return { ok: true, L: spec.L, H: spec.H, T: spec.T };
}

/* ---------- the prompt stack ----------
   A drawing is not a one-shot render: it keeps every prompt that made it, in
   order, as editable lines. Edit line 1 of 3 and the drawing rebuilds with 2
   and 3 still applied. The stack is saved with the app, so a drawing survives
   a reload the way a lecture does. */
const STACK_KEY = 'draft.drawstack';

function loadStack() {
  try {
    const raw = JSON.parse(localStorage.getItem(STACK_KEY) || 'null');
    if (raw && Array.isArray(raw.prompts)) return raw;
  } catch (e) {}
  return { at: null, prompts: [] };
}
let drawStack = loadStack();

function saveStack() {
  drawStack.at = new Date().toISOString();
  try { localStorage.setItem(STACK_KEY, JSON.stringify(drawStack)); } catch (e) {}
}

const escAttr = (t) => String(t || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/* Two lines that say the same thing are one line: a stack saved before this
   rule existed is cleaned the moment it is read, so old duplicates go too. */
const promptKey = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
function sanitizeStack() {
  const seen = new Set();
  const out = [];
  drawStack.prompts.forEach((p) => {
    const k = promptKey(p && p.t);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(p);
  });
  if (out.length !== drawStack.prompts.length) {
    drawStack.prompts = out;
    saveStack();
  }
}

function paintStack() {
  const host = $('#draw-stack'), list = $('#dstack-list'), n = $('#dstack-n');
  if (!host || !list) return;
  host.hidden = !drawStack.prompts.length;
  if (n) n.textContent = drawStack.prompts.length === 1 ? '1 ' + T('prompt') : drawStack.prompts.length + ' ' + T('prompts, in order');
  list.innerHTML = drawStack.prompts.map((p, i) =>
    '<li class="dstack-i"><span class="n">' + (i + 1) + '</span>' +
    '<input class="t" data-stack-edit="' + i + '" value="' + escAttr(p.t) + '" spellcheck="false" ' +
    'aria-label="Prompt ' + (i + 1) + '">' +
    '<button class="x" data-stack-del="' + i + '" type="button" aria-label="Remove prompt ' + (i + 1) + '">×</button></li>').join('');

  list.querySelectorAll('[data-stack-edit]').forEach((inp) => {
    const commit = () => {
      const i = Number(inp.dataset.stackEdit);
      const v = inp.value.trim();
      if (!v || !drawStack.prompts[i] || drawStack.prompts[i].t === v) return;
      drawStack.prompts[i].t = v;
      saveStack();
      replayStack(T('Edited prompt {n}').replace('{n}', i + 1));
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); inp.blur(); } });
    inp.addEventListener('blur', commit);
  });
  list.querySelectorAll('[data-stack-del]').forEach((b) => b.addEventListener('click', () => {
    drawStack.prompts.splice(Number(b.dataset.stackDel), 1);
    saveStack();
    replayStack(T('Removed a prompt'));
  }));
}

// Replay the whole stack. A prompt with no numbers of its own is sized from the
// solid it stands on, and the line under the box says so.
function replayStack(why) {
  const solidsAll = [];
  drawStack.prompts.forEach((p) => {
    let read = parseSolids(p.t);
    if (!read.solids && solidsAll.length) {
      const last = solidsAll[solidsAll.length - 1];
      read = parseSolids(p.t + ' ' + last.a + ' by ' + last.b + ' by ' + last.h);
    }
    if (!read.solids) return;
    const base = solidsAll.length ? Math.max(...solidsAll.map((x) => x.z + x.h)) : 0;
    read.solids.forEach((so) => solidsAll.push({ ...so, z: so.z + base }));
  });
  paintStack();
  if (!solidsAll.length) {
    const status = $('#cad-status');
    if (status) {
      status.textContent = 'This drawing has no solid prompts left. Type a solid and press Build it.';
      status.classList.remove('ok');
    }
    return;
  }
  applySolids({ solids: solidsAll, say: solidsAll.map((s) => {
    const nm = (SOLID_NAME[s.shape] || { en: 'Solid' }).en;
    return nm + ' ' + (s.shape === 'cyl' ? '⌀' + s.a + ' × ' + s.h : s.a + ' × ' + s.b + ' × ' + s.h) + ' mm';
  }).join(', then ') });
  const status = $('#cad-status');
  if (status) {
    status.textContent = '';
    const tick = document.createElement('span');
    tick.className = 'tick';
    tick.textContent = '✓';
    status.appendChild(tick);
    const nP = drawStack.prompts.length;
    const rebuilt = T(nP === 1 ? 'Rebuilt from 1 prompt, in order.' : 'Rebuilt from {n} prompts, in order.').replace('{n}', nP);
    status.appendChild(document.createTextNode(' ' + (why ? why + '. ' : '') + rebuilt));
    status.classList.add('ok');
  }
}

/* ---------- solids, and stacks of solids ----------
   A cube, a box, a triangular prism, a pyramid, a cylinder, or one standing on
   another. The sentence is read on this laptop, the drawing is a real isometric
   projection, and the 3D view is built from the same numbers: nothing here is a
   picture pretending to be a solid. */
let solidStack = null;

function prismGeometry(base, depth, height) {
  // a triangle lying flat, extruded straight up: the prism stands on the face
  // below it instead of leaning through it
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(base, 0);
  shape.lineTo(base / 2, depth);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  return g;
}

export function solidGeometry(s) {
  if (s.shape === 'cyl') {
    const g = new THREE.CylinderGeometry(s.a / 2, s.a / 2, s.h, 48);
    g.translate(s.x + s.a / 2, s.z + s.h / 2, s.y + s.b / 2);
    return g;
  }
  if (s.shape === 'pyramid') {
    const g = new THREE.ConeGeometry((s.a / Math.SQRT2), s.h, 4, 1);
    g.rotateY(Math.PI / 4);
    g.translate(s.x + s.a / 2, s.z + s.h / 2, s.y + s.b / 2);
    return g;
  }
  if (s.shape === 'tri') {
    // a hair above the face it stands on, so the two coplanar faces cannot
    // flicker against each other in the view
    const g = prismGeometry(s.a, s.b, s.h);
    g.translate(s.x, s.z + 0.05, s.y + s.b);
    return g;
  }
  const g = new THREE.BoxGeometry(s.a, s.h, s.b);
  g.translate(s.x + s.a / 2, s.z + s.h / 2, s.y + s.b / 2);
  return g;
}

let solidMeshes = [];

function buildSolids(solids) {
  clearModel();
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.52, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const em = new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 });
  solids.forEach((s) => {
    const geo = solidGeometry(s);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
    solidMeshes.push(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), em);
    group.add(e);
    solidMeshes.push(e);
  });
  markModel(true);
  frame();
}

/* What the desk view needs: the same geometry the panel draws, in millimetres,
   and the part's own measurements for the label beside it. */
export function partForAR() {
  if (solidStack && solidStack.length) {
    const minX = Math.min(...solidStack.map((s) => s.x));
    const maxX = Math.max(...solidStack.map((s) => s.x + s.a));
    const maxY = Math.max(...solidStack.map((s) => s.y + s.b));
    const top = Math.max(...solidStack.map((s) => s.z + s.h));
    return {
      geos: solidStack.map((s) => solidGeometry({ ...s })),
      dims: fmt(maxX - minX) + ' \u00d7 ' + fmt(maxY) + ' \u00d7 ' + fmt(top) + ' mm'
    };
  }
  if (mesh && mesh.geometry) {
    const s = spec || {};
    return { geos: [mesh.geometry.clone()], dims: fmt(s.L) + ' \u00d7 ' + fmt(s.H) + ' \u00d7 ' + fmt(s.T) + ' mm' };
  }
  return null;
}

function applySolids(read) {
  const solids = read.solids;
  solidStack = solids;
  profile = null; vectorHoles = null; shapeOverride = null; refused = '';
  const minX = Math.min(...solids.map((s) => s.x));
  const maxX = Math.max(...solids.map((s) => s.x + s.a));
  const maxY = Math.max(...solids.map((s) => s.y + s.b));
  const top = Math.max(...solids.map((s) => s.z + s.h));
  spec = { L: Math.round(maxX - minX), H: Math.round(maxY), T: Math.round(top), n: 0, d: 0, shape: 'plate',
    from: { L: 'typed', H: 'typed', T: 'typed' } };
  lastCheck = { ok: true, at: new Date().toISOString() };

  // the drawing
  const host = $('#draw-plan');
  if (host) { host.innerHTML = isoSvg(solids); host.hidden = false; }
  const img = $('#draw-img');
  if (img) img.style.display = 'none';
  const drop = $('#dropzone');
  if (drop) drop.style.display = 'none';
  const label = $('#draw-src');
  if (label) label.textContent = 'Isometric, from your sentence';

  updateCaption();
  try { buildSolids(solids); } catch (e) { console.warn('solids view', e); }
  paintParams();
  return { ok: true, say: read.say };
}

/* ---------- the parameters of the part on screen ----------
   The sentence builds the part once. After that the numbers are the part's own:
   every row here is one of them, and changing it redraws the figure and the
   solid at once. Nothing goes back to the model, because nothing needs to. */

const PARAM_ROWS = {
  a: { en: 'length', ar: 'الطول' },
  b: { en: 'width', ar: 'العرض' },
  h: { en: 'height', ar: 'الارتفاع' }
};

function restackSolids() {
  const solids = solidStack;
  if (!solids || !solids.length) return;
  let z = 0, x = 0;
  solids.forEach((s, i) => {
    if (i === 0) { s.x = 0; s.y = 0; s.z = 0; z = s.h; return; }
    if (s.stack) { s.x = solids[i - 1].x; s.y = solids[i - 1].y; s.z = z; z += s.h; return; }
    s.x = x; s.y = 0; s.z = 0; x += s.a + Math.max(10, Math.round(s.a * 0.35));
  });
}

function specFromSolids() {
  const solids = solidStack;
  if (!solids || !solids.length) return;
  const minX = Math.min(...solids.map((s) => s.x));
  const maxX = Math.max(...solids.map((s) => s.x + s.a));
  const maxY = Math.max(...solids.map((s) => s.y + s.b));
  const top = Math.max(...solids.map((s) => s.z + s.h));
  spec = { L: Math.round(maxX - minX), H: Math.round(maxY), T: Math.round(top), n: 0, d: 0,
    shape: 'plate', from: { L: 'typed', H: 'typed', T: 'typed' } };
}

function paintParams(from) {
  const host = $('#param-panel');
  const rows = $('#param-rows');
  if (!host || !rows) return;
  const items = [];
  if (solidStack && solidStack.length) {
    const many = solidStack.length > 1;
    solidStack.forEach((s, i) => {
      const base = (SOLID_NAME[s.shape] && SOLID_NAME[s.shape].en) || 'Part';
      const tag = !many ? '' : (solidStack.length === 2 ? T(i === 0 ? 'Base' : 'Top') : '#' + (i + 1));
      const name = tag ? tag + ' · ' + base : base;
      ['a', 'b', 'h'].forEach((k) => {
        if (s.shape === 'cyl' && k === 'b') return;          // a cylinder is round: one width
        items.push({ i, k, name, label: PARAM_ROWS[k].en, v: s[k], max: 300 });
      });
    });
  } else if (spec && spec.L) {
    items.push({ i: -1, k: 'L', name: '', label: 'length', v: spec.L, max: 600 });
    items.push({ i: -1, k: 'H', name: '', label: 'height', v: spec.H, max: 600 });
    items.push({ i: -1, k: 'T', name: '', label: 'thickness', v: spec.T, max: 200 });
    // holes are a row only when the part has them: a zero is not a dimension
    const holes = spec.holes && spec.holes.length ? spec.holes.length : (spec.n || 0);
    if (holes && spec.d) {
      items.push({ i: -1, k: 'd', name: '', label: 'hole Ø', v: spec.d, max: 100 });
      items.push({ i: -1, k: 'n', name: '', label: 'holes', v: holes, max: 12 });
    }
  }
  if (!items.length) { host.hidden = true; rows.innerHTML = ''; return; }
  host.hidden = false;
  rows.innerHTML = items.map((it) => {
    const id = 'p' + it.k + it.i;
    return '<label class="prow" for="' + id + '">' +
      '<span class="pl">' + (it.name ? T(it.name) + ' · ' : '') + T(it.label) + '</span>' +
      '<input class="pv" id="' + id + '" type="number" inputmode="decimal" min="0" step="1" ' +
        'data-k="' + it.k + '" data-i="' + it.i + '" value="' + it.v + '">' +
      '<input class="pr" type="range" min="1" max="' + it.max + '" step="1" ' +
        'data-k="' + it.k + '" data-i="' + it.i + '" value="' + Math.min(it.max, it.v) + '">' +
      '<span class="pu">mm</span></label>';
  }).join('');
  rows.querySelectorAll('input').forEach((el) => {
    el.addEventListener('input', () => applyParam(el.dataset.k, Number(el.dataset.i), Number(el.value), el));
  });
  if (from && from.classList && from.classList.contains('pv')) {
    const again = rows.querySelector('input.pv[data-k="' + from.dataset.k + '"][data-i="' + from.dataset.i + '"]');
    if (again && again !== from) { try { again.focus({ preventScroll: true }); again.setSelectionRange(again.value.length, again.value.length); } catch (e) {} }
  }
}

function applyParam(k, i, raw, from) {
  if (!Number.isFinite(raw)) return;
  const v = Math.max(k === 'n' ? 0 : 1, Math.round(raw));
  const st = $('#cad-status');
  if (solidStack && solidStack.length && i >= 0) {
    const s = solidStack[i];
    if (!s) return;
    // editing one side of a cube makes it a box: the numbers win over the word
    if (s.shape === 'cube' && v !== s[k]) s.shape = 'prism';
    s[k] = v;
    if (s.shape === 'cube') { s.a = s.b = s.h = v; }
    if ((s.shape === 'cyl' || s.shape === 'pyramid') && k === 'a') { s.b = v; }
    restackSolids();
    try { buildSolids(solidStack.map((q) => ({ ...q }))); } catch (e) { console.warn('params model', e); }
    const host = $('#draw-plan');
    if (host) host.innerHTML = isoSvg(solidStack);
    specFromSolids();
    updateCaption();
    if (st) { st.textContent = T('Edited by hand. The drawing and the model follow these numbers.'); st.classList.add('ok'); }
  } else if (spec) {
    typedSpec = { ...(typedSpec || {}), [k]: v };
    if (k === 'L' || k === 'H' || k === 'T') {
      const box = $('#dims-input');
      if (box) box.value = [typedSpec.L ?? spec.L, typedSpec.H ?? spec.H, typedSpec.T ?? spec.T].join(' × ');
    }
    recompute();
    if (st) { st.textContent = T('Edited by hand. The drawing and the model follow these numbers.'); st.classList.add('ok'); }
  }
  // the row that was not dragged follows the one that was; the field being typed
  // in keeps its focus and its caret
  paintParams(from);
}

function nudge(el) {
  if (!el) return;
  el.classList.remove('shake');
  void el.offsetWidth;   // restart the animation if it is already running
  el.classList.add('shake');
  setTimeout(() => el.classList.remove('shake'), 420);
}

/* One control that empties the drawing and its prompts, so the next part starts
   on a clean sheet. The x on a prompt line does the same thing one line at a
   time; this is the one someone can find at a stand. */
export function clearDrawing() {
  drawStack.prompts = [];
  saveStack();
  paintStack();
  solidStack = null; spec = null; profile = null; vectorHoles = null; shapeOverride = null; refused = '';
  clearPlan();
  const img = $('#draw-img');
  if (img) img.style.display = '';
  try { buildSolids([]); } catch (e) { console.warn('clear model', e); }
  const cap = $('#cap-dims');
  if (cap) cap.textContent = '';
  const d = $('#cad-desc');
  if (d) d.value = '';
  const st = $('#cad-status');
  if (st) {
    st.textContent = T('Clean sheet. Type a part and press Build it.');
    st.classList.remove('ok');
  }
  paintParams();
}

async function runDescribe() {
  const input = $('#cad-desc');
  const status = $('#cad-status');
  const desc = (input && input.value || '').trim();
  if (!desc) { if (status) status.textContent = 'Say what the part is first.'; return; }
  const say = (t, ok) => { if (status) { status.textContent = t; status.classList.toggle('ok', !!ok); } };
  // A solid, or a stack of solids, is read here: the words and the numbers are
  // enough, so this works offline and answers the same way every time.
  let asSolid = parseSolids(desc);
  // A sentence that carries its own numbers is a whole part: it starts a fresh
  // drawing rather than stacking on the one before it. A follow-up with no
  // numbers of its own ("a prism on top") is sized from the solid already
  // standing there, and only that kind is appended to the stack.
  const ownNumbers = !!(asSolid && asSolid.solids);
  if (!asSolid.solids && solidStack && solidStack.length) {
    const last = solidStack[solidStack.length - 1];
    asSolid = parseSolids(desc + ' ' + last.a + ' by ' + last.b + ' by ' + last.h);
  }
  if (asSolid && asSolid.solids) {
    const k = promptKey(desc);
    if (ownNumbers) {
      const only = drawStack.prompts.length === 1 && promptKey(drawStack.prompts[0].t) === k;
      if (!only) {
        drawStack.prompts = [{ t: desc, at: new Date().toISOString() }];
        saveStack();
      }
    } else if (!drawStack.prompts.some((p) => promptKey(p.t) === k)) {
      drawStack.prompts.push({ t: desc, at: new Date().toISOString() });
      saveStack();
    }
    replayStack('');
    return { ok: true };
    const got = applySolids(asSolid);
    if (status) {
      status.textContent = '';
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = '✓';
      status.appendChild(tick);
      status.appendChild(document.createTextNode(' Built from your sentence: ' + asSolid.say +
        (asSolid.solids.length > 1 ? '. Each solid is checked on its own; the join is drawn, not welded.' : '.')));
      status.classList.add('ok');
    }
    return got;
  }
  say('Reading the sentence…');
  let built = null, how = '', why = '';
  if (navigator.onLine !== false) {
    try {
      const r = await specFromWords(desc);
      if (r.got) { built = applySpec(r.got); how = 'the model'; }
      else why = r.refuse;
    } catch (e) { why = ''; }
  }
  if (!built || !built.ok) {
    // Offline, or the model gave nothing usable: the numbers in the sentence
    // itself are enough when they name a part the app can make exactly.
    const got = parseDescription(desc);
    if (got) { built = applySpec(got); how = 'the numbers in your sentence'; }
  }
  if (built && built.ok) {
    // a flat part is not a stack: the solids from the last sentence go
    solidStack = null;
    paintParams();
    // A finished part gets its own small check, so the eye sees it landed.
    if (status) {
      status.textContent = '';
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = '✓';
      status.appendChild(tick);
      status.appendChild(document.createTextNode(' Built from ' + how + ': ' +
        fmt(built.L) + ' × ' + fmt(built.H) + ' × ' + fmt(built.T) + ' mm, closed and checked.'));
      status.classList.add('ok');
    }
    return;
  }
  if (why) { say(why); nudge(input); return; }
  if (built && !built.ok) { say(built.why); nudge(input); return; }
  say('Could not read that as a part. Say the shape and its numbers, like "plate 80 by 40 by 6" or "a circle radius 90 with a circle radius 60 inside it".');
  nudge(input);
}

let lastCheck = null;

function build() {
  if (mesh) {
    group.remove(mesh); mesh.geometry.dispose();
    group.remove(edges); edges.geometry.dispose();
  }
  const shape = makeShape(spec);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: spec.T, bevelEnabled: false, curveSegments: 40, steps: 1 });
  geo.center();
  // Nothing is shown until the part proves itself: closed, manifold, and the
  // size it measures is the size that was asked for.
  const check = verifyPart(geo, spec, 1);
  lastCheck = check.ok ? { ok: true, at: new Date().toISOString() } : { ok: false, why: check.problems[0] };
  if (!check.ok) {
    clearModel();
    refused = T('The part did not come out right:') + ' ' + check.problems[0] + '.';
    updateCaption();
    return;
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.52, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const eg = new THREE.EdgesGeometry(geo, 24);
  const em = new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.62 });
  edges = new THREE.LineSegments(eg, em);
  edges.rotation.x = -Math.PI / 2;
  group.add(edges);
  markModel(true);
  frame();
}

// Numbers read off a page are only useful if they could all be real. One absurd
// value means the reading went wrong, so none of them are used.
function saneRead(r) {
  if (!r || !r.got) return null;
  const lim = { L: [5, 2000], H: [5, 2000], T: [1, 500], d: [1, 500], n: [1, 20] };
  for (const k of Object.keys(r.got)) {
    if (!r.got[k]) continue;
    const v = Number(r[k]);
    const l = lim[k];
    if (!l || !Number.isFinite(v) || v < l[0] || v > l[1]) return null;
  }
  return r;
}

function recompute() {
  spec = mergeSpecs({ typed: typedSpec, read: saneRead(readSpec), shape: shapeOverride });
  refused = '';
  profileNote = '';

  if (profile) {
    // A profile has to look like a part before anything is built from it.
    const pts = profile.points || [];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const bw = Math.max(...xs) - Math.min(...xs);
    const bh = Math.max(...ys) - Math.min(...ys);
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
    const maxPts = profile.vector ? 600 : 24;
    if (pts.length < 4 || pts.length > maxPts || bw < 10 || bh < 10 || aspect > 8 || selfIntersects(pts)) {
      profile = null;
      refused = 'Could not read this drawing — type the dimensions.';
    }
  }

  if (!refused && profile) {
    const src = spec.from || {};
    // A number read off the page only counts if it could be a real part.
    const readSane = Number.isFinite(spec.L) && spec.L >= 5 && spec.L <= 2000;
    const known = src.L === 'typed' || (src.L === 'read' && readSane);
    const target = known ? spec.L : (savedL || 100);
    const k = target / profile.width;
    const pts = profile.points.map(([x, y]) => [x * k, y * k]);
    if (vectorHoles) spec.holes = vectorHoles.map((h) => h.map(([x, y]) => [x * k, y * k]));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    spec.profile = pts;
    spec.shape = 'profile';
    spec.L = Math.round(Math.max(...xs) - Math.min(...xs));
    spec.H = Math.round(Math.max(...ys) - Math.min(...ys));
    const thickNote = (spec.from || {}).T === 'example' ? `, ${spec.T} mm thick until you set it` : '';
    profileNote = known
      ? `Part read from the drawing: ${profile.corners} corners, scaled by your ${spec.L} mm${thickNote}.`
      : `Part read from the drawing: ${profile.corners} corners. No usable size on the page, so it is shown ${spec.L} mm wide${thickNote} — type the real numbers and it rescales.`;
  } else if (!profile) {
    const src = spec.from || {};
    // Without a traced outline, only numbers the person typed may build a part.
    const typedOnly = (src.L === 'typed' || src.H === 'typed' || src.T === 'typed');
    if (sawPhoto && !typedOnly) {
      refused = 'Could not read this drawing — type the dimensions.';
    }
  }

  if (refused) {
    clearModel();
    updateCaption();
    paintParams();
    return;
  }

  try { localStorage.setItem('draft.lastPart', JSON.stringify({ L: spec.L, H: spec.H, T: spec.T, n: spec.n, d: spec.d, shape: spec.shape, profile: spec.profile || null })); } catch (e) {}
  build();
  updateCaption();
}

function clearModel() {
  if (mesh) { group.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (edges) { group.remove(edges); edges.geometry.dispose(); edges = null; }
  // A solid stack is several meshes, not one: every one of them goes, or the
  // old blocks stay in the viewport while the numbers underneath change.
  solidMeshes.forEach((o) => {
    group.remove(o);
    try { o.geometry.dispose(); } catch (e) {}
  });
  solidMeshes = [];
  const stage = $('#model-stage');
  if (stage) stage.classList.remove('has-part');
}

/* The panel's "nothing built yet" line belongs to an empty panel only. */
function markModel(has) {
  const stage = $('#model-stage');
  if (stage) stage.classList.toggle('has-part', !!has);
  const arBtn = $('#ar-open');
  if (arBtn) arBtn.disabled = !has;
}

function updateCaption() {
  const cap = $('#cap-dims');
  const sheet = $('#sheet-dims');
  const note = $('#read-note');
  if (refused) {
    if (cap) cap.textContent = 'Nothing built';
    if (sheet) sheet.textContent = '—';
    if (note) { note.textContent = refused; note.classList.remove('ok'); }
    return;
  }
  if (cap) cap.textContent = `${fmt(spec.L)} × ${fmt(spec.H)} × ${fmt(spec.T)} mm`;
  if (sheet) sheet.textContent = `${fmt(spec.L)} × ${fmt(spec.H)} × ${fmt(spec.T)}`;
  if (note) {
    const src = spec.from || {};
    const bits = [];
    const label = { L: T('length'), H: T('height'), T: T('thickness'), d: T('hole Ø'), n: T('holes') };
    const bySrc = { typed: [], read: [], example: [] };
    for (const k of ['L', 'H', 'T', 'd', 'n']) if (src[k]) bySrc[src[k]].push(label[k] + ' ' + spec[k]);
    if (bySrc.typed.length) bits.push(T('from your line:') + ' ' + bySrc.typed.join(', '));
    if (bySrc.read.length) bits.push(T('read from the drawing:') + ' ' + bySrc.read.join(', '));
    if (bySrc.example.length) bits.push(T('example values:') + ' ' + bySrc.example.join(', '));
    note.textContent = profileNote ? (profileNote + (bits.length ? ' · ' + bits.join(' · ') : '')) : bits.join(' · ');
    note.classList.toggle('ok', !!profileNote || bySrc.typed.length > 0 || bySrc.read.length > 0);
  }
}

const fmt = (n) => (Math.round(n * 100) / 100).toString();

function loadImage(file) {
  vectorHoles = null;
  clearPlan();
  const fr = new FileReader();
  fr.onload = () => {
    lastImage = fr.result;
    sawPhoto = true;
    const img = $('#draw-img');
    img.src = lastImage;
    $('#dropzone').style.display = 'none';
    $('#draw-src').textContent = 'Photo · ' + (file.name || 'camera').slice(0, 22);
    const trace = () => {
      try { profile = traceProfile(img); } catch (e) { profile = null; console.warn('outline', e); }
      recompute();
    };
    if (img.complete && img.naturalWidth) trace();
    else img.onload = trace;
    runOCR();
  };
  fr.readAsDataURL(file);
}

// Tesseract is only fetched when a drawing actually needs reading, so it is not
// part of the first load of the app.
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/tess/tesseract.min.js';
    s.onload = res;
    s.onerror = () => rej(new Error('ocr-unavailable'));
    document.head.appendChild(s);
  });
}

async function getWorker() {
  if (ocrWorker) return ocrWorker;
  await loadTesseract();
  if (!window.Tesseract) throw new Error('ocr-unavailable');
  ocrWorker = await window.Tesseract.createWorker('eng', 1, {
    workerPath: 'vendor/tess/worker.min.js',
    corePath: 'vendor/tess/',
    langPath: 'vendor/tess',
    gzip: true,
    logger: (m) => { if (m.status && m.status.includes('recognizing')) $('#read-note').textContent = 'Reading the drawing…'; }
  });
  return ocrWorker;
}

// Dimension numbers are small on a photographed page; give the reader a bigger,
// flatter copy before it looks for them.
function prepForOCR(src) {
  const img = $('#draw-img');
  const nw = img.naturalWidth || img.width || 800;
  const nh = img.naturalHeight || img.height || 600;
  const s = Math.min(2.4, 1600 / Math.max(nw, nh));
  const c = document.createElement('canvas');
  c.width = Math.round(nw * s); c.height = Math.round(nh * s);
  const ctx = c.getContext('2d');
  try { ctx.filter = 'grayscale(1) contrast(1.55) brightness(1.06)'; } catch (e) {}
  ctx.drawImage(img, 0, 0, c.width, c.height);
  try { return c.toDataURL('image/png'); } catch (e) { return src; }
}

function say(msg) { return profileNote ? profileNote + ' ' + msg : msg; }

async function runOCR() {
  if (!lastImage) return;
  const note = $('#read-note');
  note.textContent = 'Reading the drawing…';
  note.classList.remove('ok');
  try {
    const w = await getWorker();
    try { await w.setParameters({ tessedit_pageseg_mode: '11' }); } catch (e) {}
    const { data } = await w.recognize(prepForOCR(lastImage));
    const text = (data.text || '').replace(/\n/g, ' ');
    const parsed = parseDims(text, 'mm');
    const found = ['L', 'H', 'T', 'd'].filter(k => parsed.got && parsed.got[k]);
    if (!found.length) {
      readSpec = null;
      note.textContent = say('No numbers could be read off this drawing — type them below and the model follows you.');
      recompute();
      return;
    }
    if (!saneRead(parsed)) {
      readSpec = null;
      recompute();
      note.textContent = say('The numbers on the page could not be read with confidence, so none are used — type them below.');
      return;
    }
    readSpec = parsed;
    recompute();
    const readText = 'Numbers read from the page: ' + found.map(k => ({ L: 'length', H: 'height', T: 'thickness', d: 'hole Ø' }[k]) + ' ' + parsed[k]).join(', ');
    if (refused) {
      // the caption says nothing was built; the note must not claim a part was read
      note.classList.remove('ok');
      note.textContent = say(readText + ', but the outline could not be traced, so no part is built.');
      return;
    }
    note.classList.add('ok');
    note.textContent = say(readText + ' — type anything to correct it.');
  } catch (e) {
    note.textContent = say('Could not read the drawing here — type the numbers and it still builds.');
    console.warn('ocr', e);
  }
}

// A stack is exported as one mesh: every solid in the scene, in one file.
function mergedGeometry() {
  const parts = [];
  group.children.forEach((o) => {
    if (!o.isMesh || !o.geometry) return;
    o.updateMatrixWorld(true);
    const g = o.geometry.clone().toNonIndexed();
    g.applyMatrix4(o.matrixWorld);
    const pos = g.getAttribute('position');
    if (pos) parts.push(pos.array);
  });
  if (!parts.length) return null;
  const total = parts.reduce((n, a) => n + a.length, 0);
  const all = new Float32Array(total);
  let at = 0;
  parts.forEach((a) => { all.set(a, at); at += a.length; });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(all, 3));
  out.computeVertexNormals();
  return out;
}

function download() {
  if (spec && spec.profile && spec.profile.length > 2) {
    try { savePart({ ...spec, unit, check: lastCheck, exported: new Date().toISOString() }); } catch (e) { console.warn('save part', e); }
  }
  try {
    if (!mesh) {
      const merged = mergedGeometry();
      if (!merged) throw new Error('nothing in the scene');
      const blob = toSTL(merged);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `draft-stack-${fmt(spec.L)}x${fmt(spec.H)}x${fmt(spec.T)}mm.stl`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('STL saved · ' + a.download);
      return;
    }
    const geo = mesh.geometry.clone();
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    const blob = toSTL(geo);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `draft-part-${fmt(spec.L)}x${fmt(spec.H)}x${fmt(spec.T)}mm.stl`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('STL saved · ' + a.download);
  } catch (e) {
    toast('Could not build the file: ' + e.message);
  }
}

/* A drawing that was asked for in words arrives here: its outline came from the
   figure the model drew, its size from what was asked for. From this point it is
   the same part, the same checker and the same STL as a traced photograph. */
export function useTracedProfile(p, size, figure) {
  if (!p || !p.ok || !p.points || p.points.length < 4) return false;
  // The numbers the person gave are the truth. The figure the model drew decides
  // the shape, not the size: a sketch whose own proportions are off must not turn
  // into a part at the wrong size, so the outline is fitted to the size asked for
  // and the checker then measures it back against that.
  const pts = p.points || [];
  const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const bw = Math.max(...xs) - x0, bh = Math.max(...ys) - y0;
  if (size && size.L > 0 && size.H > 0 && bw > 1 && bh > 1) {
    const kx = size.L / bw, ky = size.H / bh;
    profile = { ...p, points: pts.map(([x, y]) => [(x - x0) * kx, (y - y0) * ky]), width: size.L, height: size.H };
  } else {
    profile = p;
  }
  shapeOverride = null;
  readSpec = null;
  typedSpec = { L: size.L, H: size.H, T: size.T, n: 0, d: 0 };
  sawPhoto = true;
  savedL = 0;
  if (figure) {
    lastImage = figure;
    const img = $('#draw-img');
    if (img) img.src = figure;
    const src = $('#draw-src');
    if (src) src.textContent = T('Drawn from your words');
    const drop = $('#dropzone');
    if (drop) drop.style.display = 'none';
  }
  recompute();
  return !refused && !!(spec && spec.profile);
}

/* The drawing screen loads on demand, so a part that arrives from the "ask for a
   drawing" screen waits here until the tracer is ready to take it. */
let pendingTraced = null;
let pendingVector = null;
export function queueTracedProfile(p, size, figure) { pendingTraced = { p, size, figure }; return true; }
export function queueVectorPart(v, figure) { pendingVector = { v, figure }; return true; }
export function applyQueuedProfile() {
  if (pendingVector) {
    const { v, figure } = pendingVector;
    pendingVector = null;
    return useVectorProfile(v, figure);
  }
  if (!pendingTraced) return false;
  const { p, size, figure } = pendingTraced;
  pendingTraced = null;
  return useTracedProfile(p, size, figure);
}

/* A part that came from a figure, with its cut-outs: the outline and the holes
   are already in millimetres and already the size that was asked for, so it goes
   to the same checker and the same STL without being traced from a picture. */
export function useVectorProfile(s, figure) {
  if (!s || !Array.isArray(s.profile) || s.profile.length < 3) return false;
  // A drawn figure is exact geometry, not a noisy trace: a circle legitimately
  // arrives as twenty-odd points, so it is not held to the traced-photo limit.
  profile = { points: s.profile, width: s.L, height: s.H, corners: s.profile.length, ok: true, vector: true };
  vectorHoles = Array.isArray(s.holes) ? s.holes : null;
  typedSpec = { L: s.L, H: s.H, T: s.T, n: 0, d: 0 };
  readSpec = null;
  shapeOverride = null;
  sawPhoto = true;
  savedL = 0;
  if (figure) {
    lastImage = figure;
    const img = $('#draw-img');
    if (img) img.src = figure;
    const src = $('#draw-src');
    if (src) src.textContent = T('Drawn from your words');
    const drop = $('#dropzone');
    if (drop) drop.style.display = 'none';
  }
  recompute();
  return !refused && !!(spec && spec.profile);
}

export function setDrawTheme(isDark) {
  dark = isDark;
  if (mesh) {
    mesh.material.color.set(isDark ? 0x3a3a3e : 0xece8e0);
    edges.material.color.set(isDark ? 0xEDE6DA : 0x1B2A41);
  }
}

export function tick() {
  if (!renderer) return;
  controls.update();
  renderer.render(scene, camera);
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), 2600);
}
