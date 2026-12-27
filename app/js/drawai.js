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
    last = { shape, size };
    if (!size) { note('الرسمة وصلت من غير مقاس، فمش هينفع تتحول لـ 3D. صوّرها من تاب الرسم.', 'bad'); return; }
    // Trace now, quietly, so the 3D button only appears when it can actually work.
    const raster = await svgToImage(shape);
    const profile = traceProfile(raster.img);
    if (profile && profile.ok && profile.points && profile.points.length >= 4) {
      last.profile = profile;
      last.figure = raster.dataUrl;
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
  if (!last || !last.profile || !last.size) { note('مفيش جزء ينفع يتحول لـ 3D من الرسمة دي.', 'bad'); return; }
  const btn = document.querySelector('#ai-3d');
  if (btn) btn.disabled = true;
  try {
    const { queueTracedProfile } = await import('./draw.js');
    queueTracedProfile(last.profile, last.size, last.figure);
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
