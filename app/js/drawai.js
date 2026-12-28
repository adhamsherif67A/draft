// Drawings asked for in words.
//
// The model is asked for one flat outline as an SVG, never for a picture of a
// drawing: an SVG is real geometry, so the same tracer that reads a photograph
// can read it, and the same checker still measures the part it becomes.
//
// The figure is shown the way a technical drawing carries itself: cropped to its
// own bounding box, scaled to fill the panel, with the overall width, height and
// thickness dimensioned in the app's ink. The dimensions are drawn here from the
// size the model declared, not by the model, so they cannot disagree with it.
//
// Nothing becomes 3D unless the outline traces. If it does not, the screen says
// so and there is no 3D button to press.

import { askProxy } from './proxy.js';
import { parseSolids } from './solids.js';
import { traceProfile } from './outline.js';

const SYSTEM = [
  'You draw mechanical parts as flat 2D outlines for a technical drawing.',
  'Answer with ONE SVG only:',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 500"> ... </svg>',
  'Rules for the SVG: black stroke only (stroke="black" stroke-width="3"), fill="none",',
  'one closed outer outline, any holes as extra closed subpaths in the same path with fill-rule="evenodd",',
  'no text, no dimension lines, no hatching, no gradients, no <style>, no <image>.',
  'Draw the outline as large as the viewBox allows, with a 60 unit margin, and keep its proportions true to the size asked for.',
  'After the SVG, on its own line, write exactly: SIZE: <width> x <height> x <thickness> mm',
  'The SIZE numbers must be the numbers the request gave, in millimetres, unchanged. If the request says 80 by 40 by 6, write SIZE: 80 x 40 x 6 mm.',
  'Never scale them to the viewBox and never multiply them by ten. If the request gives no numbers at all, leave the SIZE line out.',
  'Flat parts are the normal case and you always draw them: plates, brackets of any outline (including L, U and T shapes), parts with slots or holes, gussets, flanges seen flat, simple levers.',
  'Only answer CANNOT when the part genuinely cannot be one flat outline: something revolved (a shaft, a pulley, a cylinder), a thread, an assembly of several parts, a free-form curved surface, or a shape the request leaves undefined.',
  'Never answer CANNOT for a flat bracket, plate or slotted part.',
  'answer with exactly one line: CANNOT: <one short reason in Egyptian Arabic, no more than 12 words>.',
  'Never invent a part that does not match what was asked for.'
].join('\n');

const ALLOWED = new Set(['svg', 'g', 'path', 'polygon', 'polyline', 'line', 'circle', 'rect', 'ellipse']);
let last = null;   // { shape, figure, L, H, T, profile }

function cleanSvg(raw) {
  const text = String(raw || '');
  const start = text.indexOf('<svg');
  const end = text.indexOf('</svg>');
  if (start < 0 || end < 0) return null;
  const slice = text.slice(start, end + 6);
  const doc = new DOMParser().parseFromString(slice, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg || doc.querySelector('parsererror')) return null;
  const walk = (node) => {
    [...node.children].forEach((el) => {
      const name = el.tagName.toLowerCase();
      if (!ALLOWED.has(name)) { el.remove(); return; }
      [...el.attributes].forEach((a) => {
        const n = a.name.toLowerCase();
        if (n.startsWith('on') || n === 'href' || n === 'style' || n === 'class') el.removeAttribute(a.name);
      });
      // A technical figure is an outline, never a filled shape: the tracer reads
      // ink, and a solid fill would read as a blot instead of a contour.
      el.setAttribute('fill', 'none');
      el.setAttribute('stroke', 'currentColor');
      el.setAttribute('stroke-width', '2');
      walk(el);
    });
  };
  walk(svg);
  [...svg.attributes].forEach((a) => { if (a.name.toLowerCase().startsWith('on')) svg.removeAttribute(a.name); });
  svg.setAttribute('fill', 'none');
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', '0 0 900 500');
  return svg.outerHTML;
}

function readSize(text) {
  const m = /SIZE\s*:\s*([\d.]+)\s*[x×]\s*([\d.]+)\s*[x×]\s*([\d.]+)/i.exec(String(text || ''));
  if (!m) return null;
  const L = Math.round(Number(m[1])), H = Math.round(Number(m[2])), T = Math.round(Number(m[3]));
  if (![L, H, T].every((v) => Number.isFinite(v) && v > 0)) return null;
  if (L < 5 || L > 2000 || H < 5 || H > 2000 || T < 1 || T > 500) return null;
  return { L, H, T };
}

function readCannot(text) {
  const m = /CANNOT\s*:\s*(.+)/i.exec(String(text || ''));
  return m ? m[1].trim().slice(0, 160) : null;
}

export function initDrawAI() {
  const form = document.querySelector('#ai-form');
  if (!form) return;
  const edit = document.querySelector('#ai-size-edit');
  if (edit) {
    edit.addEventListener('input', () => {
      if (!last || !last.shape) return;
      const size = readSizeEditor();
      if (!size) return;
      last.size = size;
      const fig = last.box ? dimensioned(last.shape, last.box, size) : last.shape;
      showFigure(fig);
      const cap = document.querySelector('#ai-size');
      if (cap) cap.textContent = `${size.L} × ${size.H} × ${size.T} mm`;
      const vec = vectorFromSvg(last.shape, size);
      if (vec) { last.vector = vec; last.profile = null; }
    });
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); ask(); });
  const to3d = document.querySelector('#ai-3d');
  if (to3d) to3d.addEventListener('click', makePart);
  const photo = document.querySelector('#ai-photo');
  if (photo) photo.addEventListener('click', () => { const b = document.querySelector('#draws-new'); if (b) b.click(); });
}

function note(msg, tone) {
  const n = document.querySelector('#ai-note');
  if (!n) return;
  n.textContent = msg || '';
  n.classList.toggle('bad', tone === 'bad');
  n.classList.toggle('ok', tone === 'ok');
}

/* Crop the figure to what is actually drawn on it, then scale that to the panel:
   a 90 mm bracket must fill the page, not sit as a mark in the middle of it. */
function cropToContent(svgText, margin) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-9999px;top:0;width:900px;height:600px';
  host.innerHTML = svgText;
  document.body.appendChild(host);
  const svg = host.querySelector('svg');
  let box = null;
  try { box = svg.getBBox(); } catch (e) { box = null; }
  host.remove();
  if (!box || !(box.width > 1) || !(box.height > 1)) return { svg: svgText, box: null };
  const pad = margin == null ? Math.max(box.width, box.height) * 0.18 : margin;
  const view = [box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2];
  const out = svgText.replace(/viewBox="[^"]*"/, `viewBox="${view.map((v) => Math.round(v * 100) / 100).join(' ')}"`);
  return { svg: out, box: { x: box.x, y: box.y, w: box.width, h: box.height }, view };
}

/* The dimensions are the app's own: arrows and numbers in the same ink, drawn
   from the size the model declared. */
function dimensioned(svgText, box, size, strokeWidth) {
  if (!box) return svgText;
  const { x, y, w, h } = box;
  const pad = Math.max(w, h) * 0.18;
  const tick = Math.max(w, h) * 0.035;
  const gap = pad * 0.55;
  const fs = Math.max(w, h) * 0.055;
  const ink = 'currentColor';
  const sw = strokeWidth || Math.max(w, h) * 0.0035;
  const x0 = x, x1 = x + w, y0 = y, y1 = y + h;
  const by = y1 + gap;          // the width dimension sits under the figure
  const rx = x1 + gap;          // the height dimension sits to its right
  const arrow = (ax, ay, dx, dy) => {
    const len = tick * 1.15;
    const a = Math.atan2(dy, dx);
    const p1 = [ax - len * Math.cos(a - 0.42), ay - len * Math.sin(a - 0.42)];
    const p2 = [ax - len * Math.cos(a + 0.42), ay - len * Math.sin(a + 0.42)];
    return `<path d="M ${p1[0]} ${p1[1]} L ${ax} ${ay} L ${p2[0]} ${p2[1]}" />`;
  };
  const parts = [];
  // overall width
  parts.push(`<path d="M ${x0} ${by} H ${x1}" />`);
  parts.push(`<path d="M ${x0} ${y1} V ${by + tick * 0.6} M ${x1} ${y1} V ${by + tick * 0.6}" />`);
  parts.push(arrow(x0, by, 1, 0), arrow(x1, by, -1, 0));
  parts.push(`<text x="${(x0 + x1) / 2}" y="${by + fs * 1.15}" text-anchor="middle" font-size="${fs}" fill="${ink}" stroke="none">${size.L}</text>`);
  // overall height
  parts.push(`<path d="M ${rx} ${y0} V ${y1}" />`);
  parts.push(`<path d="M ${x1} ${y0} H ${rx + tick * 0.6} M ${x1} ${y1} H ${rx + tick * 0.6}" />`);
  parts.push(arrow(rx, y0, 0, 1), arrow(rx, y1, 0, -1));
  parts.push(`<text x="${rx + fs * 0.35}" y="${(y0 + y1) / 2}" font-size="${fs}" fill="${ink}" stroke="none" dominant-baseline="middle">${size.H}</text>`);
  // thickness, stated rather than drawn: it is the one number a flat outline cannot show
  parts.push(`<text x="${x0}" y="${y0 - fs * 0.7}" font-size="${fs * 0.86}" fill="${ink}" stroke="none">t = ${size.T} mm</text>`);
  const overlay = `<g class="ai-dims" fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round">${parts.join('')}</g>`;
  return svgText.replace('</svg>', overlay + '</svg>');
}

/* The figure's own geometry, read as geometry: every subpath of the SVG becomes a
   closed polygon, the biggest one is the outline and the rest are cut-outs. This
   is why a plate with holes keeps its holes: nothing is traced from a picture. */
function samplePath(el) {
  let len = 0;
  try { len = el.getTotalLength(); } catch (e) { return []; }
  if (!(len > 0)) return [];
  const n = Math.max(24, Math.min(240, Math.round(len / 5)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const p = el.getPointAtLength((len * i) / n);
    pts.push([p.x, p.y]);
  }
  return pts;
}

function areaOf(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

// Ramer-Douglas-Peucker: 200 sampled points make a slow, noisy mesh; 30 straight
// ones say the same thing.
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = -1, idx = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const den = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      const d = Math.abs((px - ax) * dy - (py - ay) * dx) / den;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) { keep[idx] = true; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function vectorFromSvg(svgText, size) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-9999px;top:0;width:1200px;height:800px';
  host.innerHTML = svgText;
  document.body.appendChild(host);
  const svg = host.querySelector('svg');
  const polys = [];
  try {
    [...svg.querySelectorAll('path, polygon, polyline, rect, circle, ellipse')].forEach((el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'path') {
        const d = el.getAttribute('d') || '';
        const subs = d.split(/(?=M)/i).map((x) => x.trim()).filter(Boolean);
        subs.forEach((sub) => {
          const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          tmp.setAttribute('d', sub);
          svg.appendChild(tmp);
          const pts = samplePath(tmp);
          tmp.remove();
          if (pts.length > 3) polys.push(pts);
        });
      } else {
        const pts = samplePath(el);
        if (pts.length > 3) polys.push(pts);
      }
    });
  } finally {
    host.remove();
  }
  if (!polys.length) return null;
  const ranked = polys.map((p, i) => [Math.abs(areaOf(p)), i]).sort((a, b) => b[0] - a[0]);
  const outer = polys[ranked[0][1]];
  const outerArea = ranked[0][0];
  const holes = polys.filter((p, i) => i !== ranked[0][1] && Math.abs(areaOf(p)) > outerArea * 0.0008);
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const bw = maxX - minX, bh = maxY - minY;
  if (!(bw > 0.5 && bh > 0.5)) return null;
  const kx = size.L / bw, ky = size.H / bh;
  // SVG y runs down, a part's y runs up
  const toPart = (p) => [(p[0] - minX) * kx, (maxY - p[1]) * ky];
  const tol = Math.max(bw, bh) * 0.004;
  let profile = simplify(outer, tol).map(toPart);
  let cut = holes.map((h) => simplify(h, tol).map(toPart)).filter((h) => h.length >= 3);
  // Simplifying can drop the very point that touched the edge, which would leave
  // the part a millimetre short of the size that was asked for. Fit it back.
  const px = profile.map((p) => p[0]), py = profile.map((p) => p[1]);
  const pminX = Math.min(...px), pminY = Math.min(...py);
  const pw = Math.max(...px) - pminX, ph = Math.max(...py) - pminY;
  if (pw > 0.01 && ph > 0.01) {
    const fx = size.L / pw, fy = size.H / ph;
    const fit = (p) => [(p[0] - pminX) * fx, (p[1] - pminY) * fy];
    profile = profile.map(fit);
    cut = cut.map((h) => h.map(fit));
  }
  return { profile, holes: cut, L: size.L, H: size.H, T: size.T };
}

function renderSizeEditor(size) {
  const box = document.querySelector('#ai-size-edit');
  if (!box) return;
  box.hidden = !size;
  if (!size) return;
  ['L', 'H', 'T'].forEach((k) => {
    const el = box.querySelector('[data-dim="' + k + '"]');
    if (el) el.value = size[k];
  });
}

function readSizeEditor() {
  const box = document.querySelector('#ai-size-edit');
  if (!box || box.hidden) return null;
  const get = (k) => {
    const el = box.querySelector('[data-dim="' + k + '"]');
    return el ? Number(el.value) : NaN;
  };
  const L = get('L'), H = get('H'), T = get('T');
  if (![L, H, T].every((v) => Number.isFinite(v) && v > 0)) return null;
  if (L < 5 || L > 2000 || H < 5 || H > 2000 || T < 1 || T > 500) return null;
  return { L: Math.round(L), H: Math.round(H), T: Math.round(T) };
}

function showFigure(svg) {
  const fig = document.querySelector('#ai-figure');
  const empty = document.querySelector('#ai-empty');
  if (empty) empty.hidden = !!svg;
  if (!fig) return;
  fig.innerHTML = svg || '';
  fig.hidden = !svg;
}

async function ask() {
  const input = document.querySelector('#ai-input');
  const q = (input && input.value || '').trim();
  if (!q) { note('اكتب الأول عايز ترسم إيه.', 'bad'); return; }
  // A solid or a stack of solids is read on this laptop by the same builder the
  // drawing tool uses. That builder lives on the drawing screen, so the sentence
  // is handed over and built there rather than refused as "not a flat part".
  const asSolid = parseSolids(q);
  if (asSolid && asSolid.solids) {
    const desc = document.getElementById('cad-desc');
    if (desc && window.__show) {
      desc.value = q;
      desc.dispatchEvent(new Event('input', { bubbles: true }));
      window.__show('draw');
      let tries = 0;
      const t = setInterval(() => {
        const g = document.getElementById('cad-go');
        const ready = window.__drawTheme && document.getElementById('screen-draw').classList.contains('on');
        if (g && ready) { clearInterval(t); g.click(); }
        else if (++tries > 40) clearInterval(t);
      }, 120);
      note('Solid parts are built on the drawing screen — opening it with your sentence.', 'ok');
      return;
    }
  }
  const btn = document.querySelector('#ai-form button[type="submit"]');
  const to3d = document.querySelector('#ai-3d');
  if (btn) btn.disabled = true;
  if (to3d) { to3d.disabled = true; to3d.hidden = true; }
  last = null;
  showFigure(null);
  note('بترسم…');
  try {
    const r = await askProxy({ system: SYSTEM, question: q, temperature: 0.2, maxOutputTokens: 1200, timeoutMs: 20000 });
    if (!r || !r.ok || !r.text) throw new Error(r && r.status ? 'proxy-' + r.status : 'proxy-unreachable');
    const cannot = readCannot(r.text);
    if (cannot) { note('مش هقدر أرسمها كده: ' + cannot + ' — صوّرها من تاب الرسم بالكاميرا.', 'bad'); return; }
    const cleaned = cleanSvg(r.text);
    const size = readSize(r.text);
    if (!cleaned) { note('الرد جه من غير رسمة صالحة. صوّرها من تاب الرسم بدل كده.', 'bad'); return; }
    const cropped = cropToContent(cleaned);
    const shape = cropped.svg;
    const figure = size && cropped.box ? dimensioned(shape, cropped.box, size) : shape;
    showFigure(figure);
    const cap = document.querySelector('#ai-size');
    if (cap) cap.textContent = size ? `${size.L} × ${size.H} × ${size.T} mm` : 'no size given';
    renderSizeEditor(size);
    last = { shape, box: cropped.box, size };
    if (!size) { note('الرسمة وصلت من غير مقاس، فمش هينفع تتحول لـ 3D. صوّرها من تاب الرسم.', 'bad'); return; }
    // Work out now whether this can become a part, so the 3D button only appears
    // when it can actually work.
    const vec = vectorFromSvg(shape, size);
    let usable = false;
    if (vec) {
      last.vector = vec;
      // the drawing panel shows the dimensioned figure; the geometry came from the bare one
      last.figure = (await svgToImage(figure)).dataUrl;
      usable = true;
    } else {
      const raster = await svgToImage(shape);
      const profile = traceProfile(raster.img);
      if (profile && profile.ok && profile.points && profile.points.length >= 4) {
        last.profile = profile;
        last.figure = raster.dataUrl;
        usable = true;
      }
    }
    if (usable) {
      if (to3d) { to3d.disabled = false; to3d.hidden = false; }
      note('رسمة جاهزة. لو شكلها صح، حوّلها لـ 3D.', 'ok');
    } else {
      note('الرسمة دي هتفضل 2D: التراسر بيقرا الحد الخارجي بس، ومقدرش يقراها هنا. صوّرها من تاب الرسم لو عندك ورق.', 'bad');
    }
  } catch (e) {
    const why = String((e && e.message) || e);
    note(why === 'proxy-timeout' || why.indexOf('proxy') === 0
      ? 'مفيش اتصال بالموديل دلوقتي. جرّب تاني، أو صوّر الورقة من تاب الرسم.'
      : 'مش عارف أوصل للموديل (' + why + ').', 'bad');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function makePart() {
  if (last) {
    const typed = readSizeEditor();
    if (typed && (!last.size || typed.L !== last.size.L || typed.H !== last.size.H || typed.T !== last.size.T)) {
      last.size = typed;
      const vec = vectorFromSvg(last.shape, typed);
      if (vec) { last.vector = vec; last.profile = null; }
    }
  }
  if (!last || !last.size || (!last.vector && !last.profile)) { note('مفيش جزء ينفع يتحول لـ 3D من الرسمة دي.', 'bad'); return; }
  const btn = document.querySelector('#ai-3d');
  if (btn) btn.disabled = true;
  try {
    const draw = await import('./draw.js');
    if (last.vector) draw.queueVectorPart(last.vector, last.figure);
    else draw.queueTracedProfile(last.profile, last.size, last.figure);
    const open = document.querySelector('#ai-open');
    note('فتحتلك الجزء في تاب الرسم — المقاس اللي القايسه والـ STL هناك.', 'ok');
    if (open) { open.hidden = false; open.click(); }
  } catch (e) {
    note('مش عارف أفتح تاب الرسم: ' + String((e && e.message) || e), 'bad');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// The tracer reads ink on paper, so the figure is drawn onto white paper at a
// size that keeps the strokes a few pixels wide before it is traced. An SVG put
// straight into an <img> has a transparent ground, which reads as an empty page.
function svgToImage(svgText) {
  return new Promise((resolve, reject) => {
    const ink = svgText.replace(/currentColor/g, '#111111').replace(/stroke-width="[^"]*"/g, 'stroke-width="3"');
    const blob = new Blob([ink], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const src = new Image();
    src.onerror = () => { URL.revokeObjectURL(url); reject(new Error('svg-unreadable')); };
    src.onload = () => {
      URL.revokeObjectURL(url);
      const box = /viewBox="\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(ink);
      const vw = box ? Number(box[3]) : 900;
      const vh = box ? Number(box[4]) : 500;
      const scale = Math.min(4, Math.max(1, 1400 / Math.max(vw, vh)));
      const c = document.createElement('canvas');
      c.width = Math.round(vw * scale);
      c.height = Math.round(vh * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(src, 0, 0, c.width, c.height);
      const out = new Image();
      out.onload = () => resolve({ img: out, dataUrl: out.src });
      out.onerror = () => reject(new Error('svg-raster-failed'));
      out.src = c.toDataURL('image/png');
    };
    src.src = url;
  });
}
