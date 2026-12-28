// The part on a real desk, through the phone camera, with nothing printed.
//
// Three routes, best first. WebXR hit-test puts the part on a surface the phone
// has actually found (Android Chrome). Where that module does not exist (iPhone
// Safari) the camera feed is the background and the phone's tilt turns the view:
// that holds while you turn in place and drifts if you walk, and the screen says
// so instead of pretending. If the camera cannot be opened at all, a photo of
// the desk is the background and the part is placed on it.
//
// The part is always the part: the same geometry the model panel draws, in its
// own millimetres, so a 40 mm cube measures 40 mm on the desk.
import * as THREE from 'three';
import { T } from './i18n.js';

const MM = 0.001;
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const EYE = 0.45;     // the phone held over a desk, for the routes that cannot know
const VFOV = 60;      // the same guess for every camera

let open = false;
let host = null, ui = null, onDone = null;
let renderer = null, scene = null, camera = null, holder = null, ruler = null;
let stream = null, photoUrl = null, raf = 0, mode = '';
let xr = { session: null, source: null, reticle: null };

const ZEE = new THREE.Vector3(0, 0, 1);
const Q0 = new THREE.Quaternion();
const Q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const euler = new THREE.Euler();

export function arIsOpen() { return open; }

// the same file the desk view hands to Quick Look, for anyone who wants it
// without opening AR
export async function usdzFor(geos) { return makeUsdz(geos); }

/* ---------- the mode ---------- */

export async function openAR(opts) {
  if (open) return;
  open = true;
  host = opts.host;
  onDone = opts.onClose || null;
  ui = buildUI(opts);
  host.classList.add('ar-on');
  // on a phone the panel sits below the fold: bring it up before the camera does
  try { host.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) {}

  renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.xr.enabled = true;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(VFOV, 1, 0.02, 60);
  camera.position.set(0, EYE, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8578, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(0.7, 1.8, 0.6);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(-0.8, 0.9, -0.6);
  scene.add(fill);

  holder = makeHolder(opts.geos);
  scene.add(holder);
  ruler = makeRuler();
  holder.add(ruler);

  resize();
  ui.ro = new ResizeObserver(resize);
  ui.ro.observe(host);
  window.addEventListener('orientationchange', resize);

  if (await startXR()) return;
  if (isIOS()) { startQuickLook(opts.geos); return; }
  if (await startLive()) return;
  startPhoto();
}

export function closeAR() {
  if (!open) return;
  open = false;
  cancelAnimationFrame(raf);
  raf = 0;
  if (renderer) { try { renderer.setAnimationLoop(null); } catch (e) {} }
  if (xr.session) { const s = xr.session; xr.session = null; try { s.end(); } catch (e) {} }
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  window.removeEventListener('deviceorientation', onOrient, true);
  window.removeEventListener('orientationchange', resize);
  if (ui) {
    if (ui.ro) ui.ro.disconnect();
    if (ui.root && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
  }
  if (renderer) { try { renderer.dispose(); } catch (e) {} }
  if (photoUrl) { try { URL.revokeObjectURL(photoUrl); } catch (e) {} }
  if (host) host.classList.remove('ar-on');
  renderer = null; scene = null; camera = null; holder = null; ruler = null; ui = null; host = null;
  mode = ''; photoUrl = null;
  xr = { session: null, source: null, reticle: null };
  if (onDone) { const f = onDone; onDone = null; f(); }
}

/* ---------- the part, in metres, standing on the floor ---------- */

const texCache = new Map();
function loadTex(url) {
  if (texCache.has(url)) return Promise.resolve(texCache.get(url));
  return new Promise((res, rej) => {
    new THREE.TextureLoader().load(url, (t) => {
      if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      texCache.set(url, t);
      res(t);
    }, undefined, rej);
  });
}

function makeHolder(geos) {
  const outer = new THREE.Group();
  const inner = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xEDE8DF, roughness: 0.5, metalness: 0.04,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const em = new THREE.LineBasicMaterial({ color: 0x14181C, transparent: true, opacity: 0.55 });
  geos.forEach((geo) => {
    if (geo.userData && geo.userData.decal) {
      const mm = new THREE.MeshBasicMaterial({ transparent: true });
      loadTex(geo.userData.decal).then((t) => { mm.map = t; mm.needsUpdate = true; }).catch(() => {});
      inner.add(new THREE.Mesh(geo, mm));
      return;
    }
    inner.add(new THREE.Mesh(geo, mat));
    inner.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), em));
  });
  inner.scale.setScalar(MM);
  const box = new THREE.Box3().setFromObject(inner);
  inner.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  outer.add(inner);
  outer.visible = false;
  return outer;
}

// A line on the desk a hundred millimetres long, drawn to the same scale as the
// part: the one size cue that does not depend on trusting the screen.
function makeRuler() {
  const g = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: 0xC2410C });
  const line = (a, b) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), mat);
  g.add(line(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, 0, 0)));
  g.add(line(new THREE.Vector3(0, 0, -0.01), new THREE.Vector3(0, 0, 0.01)));
  g.add(line(new THREE.Vector3(0.1, 0, -0.01), new THREE.Vector3(0.1, 0, 0.01)));
  g.position.set(-0.05, 0.0015, 0.09);
  g.visible = false;
  return g;
}

function makeReticle() {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.055, 0.07, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xC2410C, transparent: true, opacity: 0.9 })
  );
  m.matrixAutoUpdate = false;
  m.visible = false;
  return m;
}

/* ---------- route one: WebXR, a surface the phone has found ---------- */

async function startXR() {
  if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
  let ok = false;
  try { ok = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { ok = false; }
  if (!ok) return false;
  let session = null;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: ui.root }
    });
  } catch (e) { return false; }

  mode = 'xr';
  ui.mode.textContent = T('Real size, on the surface the phone found.');
  ui.hint.textContent = T('Point the phone at the desk, then tap to place the part.');
  ui.note.textContent = T('Tracking the surface the phone found: the part stays where you put it as you walk around.');
  ui.video.style.display = 'none';
  ui.photo.style.display = 'none';

  xr.reticle = makeReticle();
  scene.add(xr.reticle);
  xr.session = session;

  try {
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    const viewer = await session.requestReferenceSpace('viewer');
    xr.source = await session.requestHitTestSource({ space: viewer });
  } catch (e) {
    try { session.end(); } catch (err) {}
    xr.session = null;
    return false;
  }

  session.addEventListener('select', () => {
    if (!xr.reticle || !xr.reticle.visible) return;
    holder.position.setFromMatrixPosition(xr.reticle.matrix);
    holder.visible = true;
    ruler.visible = true;
    ui.hint.textContent = T('Placed. Tap somewhere else to move it.');
  });
  session.addEventListener('end', () => { xr.session = null; closeAR(); });
  renderer.setAnimationLoop(onXRFrame);
  return true;
}

function onXRFrame(t, frame) {
  const ref = renderer.xr.getReferenceSpace();
  if (xr.source && ref && xr.reticle) {
    const hits = frame.getHitTestResults(xr.source);
    if (hits.length) {
      const pose = hits[0].getPose(ref);
      if (pose) {
        xr.reticle.visible = true;
        xr.reticle.matrix.fromArray(pose.transform.matrix);
      }
    } else {
      xr.reticle.visible = false;
    }
  }
  renderer.render(scene, camera);
}

/* ---------- route two: an iPhone, through AR Quick Look ---------- */

// Safari on iOS has no WebXR at all. What it does have is ARKit behind AR Quick
// Look: a USDZ file, opened from a link, tracked for real, nothing installed.
const isIOS = () => {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
};

// the geometry as plain arrays, which is what the file writer takes
function meshesFromGeos(geos) {
  return geos.map((g) => {
    const pos = g.getAttribute('position');
    const idx = g.getIndex();
    return {
      positions: new Float32Array(pos.array),
      index: idx ? new Uint32Array(idx.array) : null
    };
  });
}

// The file AR Quick Look opens. three.js's exporter is the default: it is the
// one that is known to work in Quick Look, and it writes the normals and the
// package structure Apple expects. Ours stays behind a flag for comparison:
// add ?usdz=own to the URL.
async function makeUsdz(geos) {
  const v = (window.__BUILD || '0');
  let own = false;
  try { own = /[?&]usdz=own/.test(location.search) || localStorage.getItem('draft.usdz') === 'own'; } catch (e) {}
  if (own) {
    const { usdzBlob } = await import('./usdz.js?v=' + v);
    return usdzBlob(meshesFromGeos(geos), { name: 'part' });
  }
  const { USDZExporter } = await import('../vendor/three-addons/exporters/USDZExporter.js?v=' + v);
  const g = new THREE.Group();
  // a warm, lightly machined finish: what lands on the table should read as a
  // real object, and the material travels into the USDZ with the geometry
  const mat = new THREE.MeshStandardMaterial({ color: 0xE3D6BE, roughness: 0.38, metalness: 0.22 });
  for (const geo of geos) {
    const gg = geo.clone();
    gg.computeVertexNormals();
    if (geo.userData && geo.userData.decal) {
      const t = await loadTex(geo.userData.decal);
      g.add(new THREE.Mesh(gg, new THREE.MeshStandardMaterial({ map: t, roughness: 0.62, metalness: 0 })));
    } else {
      g.add(new THREE.Mesh(gg, mat));
    }
  }
  g.scale.setScalar(MM);
  const box = new THREE.Box3().setFromObject(g);
  g.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  g.updateMatrixWorld(true);
  const bytes = await new USDZExporter().parseAsync(g, { quickLookCompatible: true });
  return new Blob([bytes], { type: 'model/vnd.usdz+zip' });
}

async function startQuickLook(geos) {
  mode = 'quicklook';
  ui.root.classList.add('ar--ql');
  ui.video.style.display = 'none';
  ui.photo.style.display = 'none';
  ui.shot.style.display = 'none';
  ui.mode.textContent = T('Real AR, AR Quick Look.');
  ui.hint.textContent = T('Tap the part to stand it on your desk.');
  ui.note.textContent = T('Apple\'s own AR, tracked by the phone. The size is the part\'s own.');

  // a picture of this part, for the link that opens it. Artwork on the part has
  // to be decoded before that picture is taken, or the coin shows up blank.
  await Promise.all(geos.map((g) => (g.userData && g.userData.decal ? loadTex(g.userData.decal) : null)).filter(Boolean)).catch(() => {});
  let poster = '';
  try {
    holder.visible = true;
    // the ruler is a size cue for the camera, not part of the part: keeping it
    // out of the picture's frame is what stops a small object reading as a speck
    const wasRuler = ruler ? ruler.visible : false;
    if (ruler) ruler.visible = false;
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z) * 0.5 || 0.02;
    const dist = (r / Math.tan((camera.fov * Math.PI / 180) / 2)) * 1.18;
    if (ruler) ruler.visible = wasRuler;
    scene.background = new THREE.Color(0xF4F5F6);
    camera.position.copy(centre.clone().add(new THREE.Vector3(0.58, 0.52, 0.78).normalize().multiplyScalar(dist)));
    camera.lookAt(centre);
    renderer.render(scene, camera);
    poster = ui.canvas.toDataURL('image/png');
    scene.background = null;
    holder.visible = false;
  } catch (e) { console.warn('poster', e); }
  ui.canvas.style.display = 'none';

  let url = '';
  try {
    const blob = await makeUsdz(geos);
    url = URL.createObjectURL(blob);
    photoUrl = url;   // released when the panel closes
  } catch (e) {
    ui.hint.textContent = T('The AR file could not be made here.');
    console.warn('usdz', e);
    return;
  }

  // Apple opens AR from this link and nothing else: rel="ar", an image inside it
  const a = document.createElement('a');
  a.className = 'ar-ql';
  a.rel = 'ar';
  a.href = url;
  const img = document.createElement('img');
  img.src = poster || '';
  img.alt = T('See it on your desk');
  a.appendChild(img);
  a.addEventListener('click', () => { ui.hint.textContent = T('Opening AR… if nothing happens, use the file link below.'); });
  ui.root.insertBefore(a, ui.foot);

  const dl = document.createElement('a');
  dl.className = 'ar-dl';
  dl.href = url;
  dl.download = 'part.usdz';
  dl.textContent = T('Save the AR file');
  ui.root.insertBefore(dl, ui.foot);
}

/* ---------- route two: the camera feed and the phone's tilt ---------- */

async function startLive() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
  let s = null;
  try {
    s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  } catch (e) { return false; }
  stream = s;
  mode = 'live';
  ui.video.srcObject = s;
  ui.video.style.display = 'block';
  ui.photo.style.display = 'none';
  try { await ui.video.play(); } catch (e) {}
  ui.mode.textContent = T('Camera preview, not AR.');
  ui.hint.textContent = T('Tilt the phone down at the desk and tap to place the part.');
  ui.note.textContent = T("Uses the phone's tilt, not its position: it holds as you turn, and drifts if you walk or turn far.");
  await askTilt();
  bindPointer();
  loop();
  return true;
}

async function askTilt() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') {
        ui.note.textContent = T('The phone would not share its tilt, so the view will not turn with it. The part still stands at its real size.');
      }
    }
  } catch (e) {}
  window.addEventListener('deviceorientation', onOrient, true);
  // until the phone reports a tilt, look down at a desk the way a hand holds it
  camera.rotation.set(-0.62, 0, 0, 'YXZ');
}

function onOrient(e) {
  if (e.alpha == null && e.beta == null && e.gamma == null) return;
  const a = THREE.MathUtils.degToRad(e.alpha || 0);
  const b = THREE.MathUtils.degToRad(e.beta || 0);
  const g = THREE.MathUtils.degToRad(e.gamma || 0);
  const scr = THREE.MathUtils.degToRad((screen.orientation && screen.orientation.angle) || window.orientation || 0);
  euler.set(b, a, -g, 'YXZ');
  camera.quaternion.setFromEuler(euler);
  camera.quaternion.multiply(Q1);
  camera.quaternion.multiply(Q0.setFromAxisAngle(ZEE, -scr));
}

/* ---------- route three: a photo of the desk ---------- */

function startPhoto() {
  mode = 'photo';
  ui.video.style.display = 'none';
  ui.photo.style.display = 'block';
  ui.shot.style.display = 'block';
  ui.mode.textContent = T('A photo of the desk, not AR.');
  ui.hint.textContent = T('Take a photo of the desk, then tap where the part should stand.');
  ui.note.textContent = T("Placed on your photo. The size is the part's own; the distance and angle are a guess.");
  camera.rotation.set(-0.8, 0, 0, 'YXZ');
  ui.shot.addEventListener('click', () => ui.file.click());
  ui.file.addEventListener('change', () => {
    const f = ui.file.files && ui.file.files[0];
    if (!f) return;
    if (photoUrl) { try { URL.revokeObjectURL(photoUrl); } catch (e) {} }
    photoUrl = URL.createObjectURL(f);
    ui.photo.style.backgroundImage = 'url("' + photoUrl + '")';
    ui.shot.textContent = T('Use another photo');
    bindPointer();
    loop();
  });
}

/* ---------- placing it by hand, on the feed or on the photo ---------- */

function bindPointer() {
  if (ui.canvas.__arBound) return;
  ui.canvas.__arBound = true;
  ui.canvas.style.touchAction = 'none';
  let down = false;
  ui.canvas.addEventListener('pointerdown', (e) => { down = true; placeAt(e); });
  ui.canvas.addEventListener('pointermove', (e) => { if (down) placeAt(e); });
  window.addEventListener('pointerup', () => { down = false; });
}

function placeAt(ev) {
  const rect = ui.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ndc = new THREE.Vector2(
    ((ev.clientX - rect.left) / rect.width) * 2 - 1,
    -((ev.clientY - rect.top) / rect.height) * 2 + 1
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3();
  if (!ray.ray.intersectPlane(FLOOR, hit)) { ui.hint.textContent = T('Tilt the phone down at the desk and tap.'); return; }
  // the tap gives the direction; the distance is kept within a desk's reach, so
  // a part does not land across the room as a speck
  const dx = hit.x - camera.position.x;
  const dz = hit.z - camera.position.z;
  const far = Math.hypot(dx, dz);
  if (far < 0.02) { ui.hint.textContent = T('Tilt the phone down at the desk and tap.'); return; }
  const want = Math.min(1.15, Math.max(0.32, far));
  hit.set(camera.position.x + (dx / far) * want, 0, camera.position.z + (dz / far) * want);
  holder.position.copy(hit);
  holder.visible = true;
  ruler.visible = true;
  ui.hint.textContent = T('Placed. Drag to move it, and turn to look around it.');
}

function loop() {
  raf = requestAnimationFrame(loop);
  if (renderer && scene && camera) renderer.render(scene, camera);
}

function resize() {
  if (!host || !renderer || !camera) return;
  const w = host.clientWidth || 400;
  const h = host.clientHeight || 300;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (mode !== 'xr' && scene) renderer.render(scene, camera);
}

/* ---------- the screen over the panel ---------- */

function buildUI(opts) {
  const root = document.createElement('div');
  root.className = 'ar';
  root.innerHTML =
    '<video class="ar-video" playsinline muted autoplay></video>' +
    '<div class="ar-photo"></div>' +
    '<canvas class="ar-canvas"></canvas>' +
    '<div class="ar-top"><span class="ar-hint"></span>' +
    '<button class="ar-x" type="button"></button></div>' +
    '<button class="ar-shot" type="button"></button>' +
    '<input class="ar-file" type="file" accept="image/*" capture="environment" hidden>' +
    '<div class="ar-foot"><span class="ar-mode"></span><span class="ar-dims"></span>' +
    '<span class="ar-note"></span></div>';
  host.appendChild(root);
  const q = (s) => root.querySelector(s);
  const ui = {
    root,
    video: q('.ar-video'),
    photo: q('.ar-photo'),
    canvas: q('.ar-canvas'),
    hint: q('.ar-hint'),
    mode: q('.ar-mode'),
    dims: q('.ar-dims'),
    note: q('.ar-note'),
    foot: q('.ar-foot'),
    shot: q('.ar-shot'),
    file: q('.ar-file'),
    ro: null
  };
  q('.ar-x').textContent = T('Back to 3D');
  ui.shot.textContent = T('Take a photo of the desk');
  ui.shot.style.display = 'none';
  ui.dims.textContent = T('Real size') + ' · ' + '\u2066' + (opts.dims || '') + '\u2069';
  q('.ar-x').addEventListener('click', () => closeAR());
  return ui;
}
