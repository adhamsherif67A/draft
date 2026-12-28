// The try-it on the home screen.
//
// It is the build screen's own reader and its own geometry, in a smaller view:
// nothing here is a picture of a part or a looping animation pretending to be
// one. The module is loaded late (see the small loader in index.html) so the
// home screen paints first and a phone is not made to pay for three.js up front.
import * as THREE from 'three';
import { previewPart, openBuildWith } from './cad.js';
import { getLang } from './i18n.js';

// The sentence a chip fills in is the sentence the reader actually reads. Where
// the reader reads Arabic, the chip fills Arabic. Where it does not (it has no
// word for a prism), the chip says so and fills the English one, rather than
// handing an Arabic speaker a sentence that quietly builds the wrong part.
const CHIPS = [
  { en: 'the AAST logo, on a coin', ar: 'شعار الأكاديمية على عملة', say: 'a cylinder 60 by 6', sayAr: 'اسطوانة 60 في 6', logo: 'assets/aastmt-logo.jpg' },
  { en: 'a plate with four holes', ar: 'بلتة بأربع خروم', say: 'a plate 80 by 40 by 6 with four 5 mm holes in the corners', sayAr: 'بلتة 80 في 40 في 6 بأربع خروم 5 مم' },
  { en: 'a stepped block', ar: 'بلوك بدرج', say: 'a cube 50 and a triangular prism 50 by 50 by 40 on top' },
  { en: 'a lamp', ar: 'لمبة', say: 'a cylinder 90 by 8 and a cylinder 24 by 130 on top and a pyramid 130 by 60 on top', sayAr: 'اسطوانة 90 في 8 واسطوانة 24 في 130 فوقها وهرم 130 في 60 فوقها' }
];

const DEFAULT = CHIPS[0].say;
const DEFAULT_LOGO = CHIPS[0].logo;

let root = null, canvas = null, renderer = null, scene = null, camera = null, group = null;
let meshes = [];
let timer = 0;
let current = '';
let currentLogo = '';
let ready = false;

const L = (en, ar) => (getLang() === 'ar' ? ar : en);

export function initTry() {
  if (ready) return;
  ready = true;
  root = document.getElementById('tryit');
  if (!root) return;
  canvas = root.querySelector('#try-gl');
  const input = root.querySelector('#try-in');
  const chips = root.querySelector('#try-chips');
  const dim = root.querySelector('#try-dim');
  const openBtn = root.querySelector('#try-open');
  const buildBtn = root.querySelector('#try-build');
  const label = root.querySelector('#try-k');

  const paintLabels = () => {
    if (label) label.textContent = L('Try it now · it builds on this device', 'جرّبها دلوقتي · بتتبني على الجهاز ده');
    if (buildBtn) buildBtn.textContent = L('Build', 'ابنها');
    if (openBtn) openBtn.textContent = L('Take it to the build screen, with AR', 'خدها على شاشة البناء، ومعاها الـ AR');
    const note = root.querySelector('#try-note');
    if (note) note.textContent = L('Type a sentence and the part appears as you type: no upload, no account, the same reader the build screen uses.',
      'اكتب جملة والقطعة تظهر وانت بتكتب: من غير رفع ومن غير حساب، بنفس القارئ اللي في شاشة البناء.');
    if (input) input.placeholder = L('a plate 80 by 40 by 6 with four holes', 'بلتة 80 في 40 في 6 بأربع خروم');
    if (chips) {
      chips.innerHTML = '';
      CHIPS.forEach((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'try-chip';
        const ar = getLang() === 'ar';
        b.textContent = ar ? (c.sayAr ? c.ar : c.ar + ' · مثال بالإنجليزي') : c.en;
        b.addEventListener('click', () => {
          const sentence = (getLang() === 'ar' && c.sayAr) ? c.sayAr : c.say;
          input.value = sentence;
          build(sentence, c.logo);
        });
        chips.appendChild(b);
      });
      // if the box is holding a chip's sentence, it follows the language too
      if (input) {
        const hit = CHIPS.find((c) => c.say === input.value || (c.sayAr && c.sayAr === input.value));
        if (hit) input.value = (getLang() === 'ar' && hit.sayAr) ? hit.sayAr : hit.say;
      }
    }
  };
  paintLabels();
  // the home screen's language toggle rewrites the page: keep these labels with it
  new MutationObserver(paintLabels).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(30, 1.4, 0.1, 8000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8578, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.8, 1.5, 0.9);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1, 0.6, -0.8);
    scene.add(fill);
    group = new THREE.Group();
    scene.add(group);
    new ResizeObserver(resize).observe(root.querySelector('.try-v'));
    resize();
  } catch (e) {
    root.classList.add('no-gl');
    console.warn('try view', e);
  }

  const run = () => {
    const text = (input.value || '').trim() || DEFAULT;
    build(text);
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(run, 320);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  if (buildBtn) buildBtn.addEventListener('click', run);
  if (openBtn) openBtn.addEventListener('click', () => {
    const text = (input.value || '').trim() || current || DEFAULT;
    openBuildWith(text, { ar: true, logo: currentLogo });
  });

  build(DEFAULT, DEFAULT_LOGO);
}

function resize() {
  if (!renderer) return;
  const host = root.querySelector('.try-v');
  const w = host.clientWidth, h = host.clientHeight;
  if (w < 8 || h < 8) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  draw();
}

async function build(text, logo) {
  if (!ready || !group) return;
  let got = null;
  try { got = await previewPart(text, { logo }); } catch (e) { got = null; }
  const dim = root.querySelector('#try-dim');
  if (!got) {
    if (dim) dim.textContent = L('Cannot read that as a part yet.', 'مش قادر أقراها كقطعة لسه.');
    return;
  }
  current = text;
  currentLogo = logo || '';
  meshes.forEach((m) => { group.remove(m); try { m.geometry.dispose(); } catch (e) {} });
  meshes = [];
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x3a3a3e : 0xe9e5dd, roughness: 0.5, metalness: 0.06,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const em = new THREE.LineBasicMaterial({ color: dark ? 0xEDE6DA : 0x1B2A41, transparent: true, opacity: 0.6 });
  got.geos.forEach((geo) => {
    if (geo.userData && geo.userData.decal) {
      const mm = new THREE.MeshBasicMaterial({ transparent: true });
      // the artwork arrives after the first render: draw again when it lands,
      // or the coin sits there with a blank face
      const t = new THREE.TextureLoader().load(geo.userData.decal, () => { mm.needsUpdate = true; draw(); });
      if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      mm.map = t;
      const dm = new THREE.Mesh(geo, mm);
      group.add(dm); meshes.push(dm);
      return;
    }
    const m = new THREE.Mesh(geo, mat);
    group.add(m); meshes.push(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), em);
    group.add(e); meshes.push(e);
  });
  frame();
  // a size is Latin digits and a multiplication sign: isolate it or Arabic
  // reads it backwards
  if (dim) dim.textContent = '\u2066' + got.dims + '\u2069';
}

function frame() {
  if (!group || !group.children.length) return;
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) * 0.5 || 50;
  const dist = (r / Math.tan((camera.fov * Math.PI / 180) / 2)) * 1.75;
  const dir = new THREE.Vector3(0.62, 0.7, 0.68).normalize();
  camera.position.copy(centre.clone().add(dir.multiplyScalar(dist)));
  camera.lookAt(centre);
  draw();
}

function draw() {
  if (renderer && scene && camera) renderer.render(scene, camera);
}
