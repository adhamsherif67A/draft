// Solids asked for in words, drawn the way an engineering drawing draws them.
//
// The flat path in drawai.js is for plates: one outline, one thickness. This
// path is for things that stand up — a cube, a box, a triangular prism, a
// pyramid, a cylinder, and one solid stacked on another. Nothing here is a
// picture of a solid: every line is projected from real corners on 30 degree
// axes, so the drawing and the numbers cannot disagree.
//
// The sentence is read here, not by a model: the words and the numbers are
// enough, and the answer is the same every time, offline. If the sentence does
// not name a solid with numbers that can be built, the caller gets a refusal
// rather than a guess.

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };

export function plain(text) {
  return String(text || '')
    .replace(/[٠-٩]/g, (d) => AR_DIGITS[d] || d)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function numbersAfter(segment) {
  const out = [];
  const re = /(\d+(?:[.,]\d+)?)/g;
  let m;
  while ((m = re.exec(segment))) out.push(Number(m[1].replace(',', '.')));
  return out;
}

// Each rule: the words that name the solid, in English and in Egyptian Arabic.
const RULES = [
  { shape: 'tri', re: /triangular\s*prism|triangle\s*prism|prism\s*triangle|منشور\s*مثلث|مثلثي|قاعده\s*مثلث/ },
  { shape: 'prism', re: /rectangular\s*prism|prism|\bbox\b|cuboid|منشور|صندوق|بوكس/ },
  { shape: 'cube', re: /cube|مكعب/ },
  { shape: 'pyramid', re: /pyramid|هرم/ },
  { shape: 'cyl', re: /cylinder|اسطوان|أسطوان/ }
];

// Where a later solid sits on an earlier one.
const ONTOP = /on top|on top of|stacked|above|فوق|على\s*ال|مركب/;

// The order the words appear in, so "a cube and a prism on top" reads left to right.
function findShapes(text) {
  const hits = [];
  RULES.forEach((rule) => {
    const re = new RegExp(rule.re.source, 'gi');
    let m;
    while ((m = re.exec(text))) hits.push({ shape: rule.shape, at: m.index, end: m.index + m[0].length });
  });
  hits.sort((a, b) => a.at - b.at);
  // "triangular prism" also matches the plain prism rule: keep the longer, earlier match
  const kept = [];
  hits.forEach((h) => {
    const clash = kept.some((k) => h.at < k.end && k.at < h.end);
    if (!clash) kept.push(h);
  });
  return kept.sort((a, b) => a.at - b.at);
}

function sizeFrom(shape, nums) {
  const n = nums.filter((v) => Number.isFinite(v) && v > 0);
  if (!n.length) return null;
  const round = (v) => Math.round(v);
  if (shape === 'cube') return { a: round(n[0]), b: round(n[0]), h: round(n[0]) };
  if (shape === 'prism') return { a: round(n[0]), b: round(n[1] != null ? n[1] : n[0]), h: round(n[2] != null ? n[2] : Math.max(10, round(n[0] / 2))) };
  if (shape === 'tri') return { a: round(n[0]), b: round(n[1] != null ? n[1] : n[0]), h: round(n[2] != null ? n[2] : n[0]) };
  if (shape === 'pyramid') return { a: round(n[0]), b: round(n[0]), h: round(n[1] != null ? n[1] : n[0]) };
  if (shape === 'cyl') return { a: round(n[0]), b: round(n[0]), h: round(n[1] != null ? n[1] : n[0]) };
  return null;
}

const NAME = {
  cube: { en: 'Cube', ar: 'مكعب' },
  prism: { en: 'Box', ar: 'منشور' },
  tri: { en: 'Triangular prism', ar: 'منشور مثلث' },
  pyramid: { en: 'Pyramid', ar: 'هرم' },
  cyl: { en: 'Cylinder', ar: 'أسطوانة' }
};

/**
 * Read a sentence into a stack of solids, or refuse it.
 * Returns { solids, say } or { refuse }.
 */
export function parseSolids(text) {
  const t = plain(text);
  if (!t) return { refuse: 'Say what the solid is and its size first.' };
  const hits = findShapes(t);
  if (!hits.length) return { refuse: 'That sentence does not name a solid I can build. Say a cube, a box, a triangular prism, a pyramid or a cylinder, with its numbers in mm.' };

  const solids = [];
  let inherited = null;
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const next = hits[i + 1] ? hits[i + 1].at : t.length;
    const segment = t.slice(h.end, next);
    let size = sizeFrom(h.shape, numbersAfter(segment));
    // "a cube 40 and a triangular prism on top": the second solid has no
    // numbers of its own, so it is sized from the one it stands on. That is
    // said out loud in the plan, never done quietly.
    let inheritedFrom = false;
    if (!size && inherited) { size = { ...inherited }; inheritedFrom = true; }
    if (!size) return { refuse: 'The ' + NAME[h.shape].en.toLowerCase() + ' has no size in that sentence. Say it in millimetres, like "' + (h.shape === 'cube' ? 'cube 40' : 'cylinder 30 by 60') + '".' };
    solids.push({ shape: h.shape, ...size, inherited: inheritedFrom });
    inherited = { ...size };
  }

  if (solids.length > 4) return { refuse: 'That is more solids than I can stack in one drawing. Say two, or draw them one at a time.' };

  // Stack them: each solid stands on the one before it when the sentence says so,
  // otherwise they stand side by side on the same ground.
  let z = 0;
  let x = 0;
  solids.forEach((s, i) => {
    const between = i === 0 ? '' : t.slice(hits[i - 1].end, hits[i].at);
    const after = t.slice(hits[i].end, i + 1 < hits.length ? hits[i + 1].at : t.length);
    const stacks = i > 0 && (ONTOP.test(between) || ONTOP.test(after));
    if (stacks) { s.x = solids[i - 1].x; s.y = solids[i - 1].y; s.z = z; z += s.h; }
    else if (i === 0) { s.x = 0; s.y = 0; s.z = 0; z = s.h; }
    else { s.x = x; s.y = 0; s.z = 0; x += s.a + Math.max(10, Math.round(s.a * 0.35)); }
    s.stack = stacks;
  });

  const say = solids.map((s) => {
    const nm = NAME[s.shape].en;
    const dims = s.shape === 'cyl' ? ('⌀' + s.a + ' × ' + s.h) : (s.a + ' × ' + s.b + ' × ' + s.h);
    return nm + ' ' + dims + ' mm' + (s.inherited ? ' (sized from the solid below)' : '');
  }).join(', then ');

  return { solids, say };
}

/* ---------- the drawing ---------- */

// The classic isometric projection: x runs down-right, y down-left, z straight up.
function project(p) {
  return {
    x: (p.x - p.y) * COS30,
    y: (p.x + p.y) * SIN30 - p.z
  };
}

function boxCorners(s) {
  const c = [];
  [0, 1].forEach((ix) => [0, 1].forEach((iy) => [0, 1].forEach((iz) => {
    c.push({ x: s.x + ix * s.a, y: s.y + iy * s.b, z: s.z + iz * s.h, ix, iy, iz });
  })));
  return c;
}

function depthOf(p) { return p.x + p.y + p.z; }

function boxEdges(s) {
  const c = boxCorners(s);
  const at = (ix, iy, iz) => c.find((p) => p.ix === ix && p.iy === iy && p.iz === iz);
  const edges = [];
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([ix, iy], i, arr) => {
    const n = arr[(i + 1) % arr.length];
    edges.push({ a: at(ix, iy, 0), b: at(n[0], n[1], 0) });
    edges.push({ a: at(ix, iy, 1), b: at(n[0], n[1], 1) });
  });
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([ix, iy]) => edges.push({ a: at(ix, iy, 0), b: at(ix, iy, 1) }));
  return edges;
}

// An edge is hidden when it is not on the near side of its own solid, and also
// when it runs inside the solid it stands on.
function markHidden(edges, s, below) {
  const corners = boxCorners(s);
  const far = corners.reduce((a, b) => (depthOf(a) <= depthOf(b) ? a : b));
  edges.forEach((e) => {
    const touchesFar = (e.a.ix === far.ix && e.a.iy === far.iy && e.a.iz === far.iz) ||
      (e.b.ix === far.ix && e.b.iy === far.iy && e.b.iz === far.iz);
    const mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2, z: (e.a.z + e.b.z) / 2 };
    const insideBelow = (below || []).some((b) => mid.x > b.x + 0.5 && mid.x < b.x + b.a - 0.5 &&
      mid.y > b.y + 0.5 && mid.y < b.y + b.b - 0.5 && mid.z > b.z + 0.5 && mid.z < b.z + b.h - 0.5);
    e.hidden = touchesFar || insideBelow;
  });
  return edges;
}

function circlePoints(cx, cy, r, z, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t), z });
  }
  return pts;
}

function pathOf(points) {
  return points.map((p, i) => {
    const q = project(p);
    return (i ? 'L ' : 'M ') + q.x.toFixed(2) + ' ' + q.y.toFixed(2);
  }).join(' ');
}

// A dimension line with an oblique tick at each end, the way a drawing carries
// it, and the number that was actually said. The line is offset in the plane of
// the paper, so it stands clear of the solid instead of crossing it.
function dim(a, b, label, off) {
  const pa = project(a), pb = project(b);
  const ax = pa.x + off.x, ay = pa.y + off.y;
  const bx = pb.x + off.x, by = pb.y + off.y;
  const tick = Math.hypot(bx - ax, by - ay) * 0.045;
  const t1 = 'M ' + (ax - tick).toFixed(2) + ' ' + (ay + tick).toFixed(2) + ' L ' + (ax + tick).toFixed(2) + ' ' + (ay - tick).toFixed(2);
  const t2 = 'M ' + (bx - tick).toFixed(2) + ' ' + (by + tick).toFixed(2) + ' L ' + (bx + tick).toFixed(2) + ' ' + (by - tick).toFixed(2);
  return {
    lines: ['M ' + ax.toFixed(2) + ' ' + ay.toFixed(2) + ' L ' + bx.toFixed(2) + ' ' + by.toFixed(2), t1, t2],
    text: { x: (ax + bx) / 2 + off.x * 0.55, y: (ay + by) / 2 + off.y * 0.55, label }
  };
}

/**
 * The isometric drawing of a stack of solids, as one SVG string.
 * Visible edges solid, hidden edges dashed, dimensions with the real numbers.
 */
export function isoSvg(solids) {
  // the size of the whole figure first, so the dimension offsets can be
  // proportional: a 40 mm cube and a 400 mm box are drawn the same way
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  solids.forEach((s) => {
    const pts = s.shape === 'cyl'
      ? [...circlePoints(s.x + s.a / 2, s.y + s.b / 2, s.a / 2, s.z), ...circlePoints(s.x + s.a / 2, s.y + s.b / 2, s.a / 2, s.z + s.h)]
      : boxCorners(s);
    pts.forEach((p) => {
      const q = project(p);
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
      minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
    });
  });
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const off = span * 0.13;        // how far a dimension line stands off the part

  const parts = [];
  const dims = [];
  const below = [];

  solids.forEach((s) => {
    if (s.shape === 'cyl') {
      const cx = s.x + s.a / 2, cy = s.y + s.b / 2, r = s.a / 2;
      const top = circlePoints(cx, cy, r, s.z + s.h);
      const bot = circlePoints(cx, cy, r, s.z);
      parts.push({ d: pathOf(top) + ' Z', hidden: false });
      const proj = bot.map(project);
      let minI = 0, maxI = 0;
      proj.forEach((p, k) => { if (p.x < proj[minI].x) minI = k; if (p.x > proj[maxI].x) maxI = k; });
      const farHalf = [];
      for (let k = minI; k !== maxI; k = (k + 1) % bot.length) farHalf.push(bot[k]);
      farHalf.push(bot[maxI]);
      const nearHalf = [];
      for (let k = maxI; k !== minI; k = (k + 1) % bot.length) nearHalf.push(bot[k]);
      nearHalf.push(bot[minI]);
      if (farHalf.length > 1) parts.push({ d: pathOf(farHalf), hidden: true });
      if (nearHalf.length > 1) parts.push({ d: pathOf(nearHalf), hidden: false });
      const pMin = project(bot[minI]), pMax = project(bot[maxI]);
      const tMin = project(top[minI]), tMax = project(top[maxI]);
      parts.push({ d: 'M ' + pMin.x + ' ' + pMin.y + ' L ' + tMin.x + ' ' + tMin.y, hidden: false });
      parts.push({ d: 'M ' + pMax.x + ' ' + pMax.y + ' L ' + tMax.x + ' ' + tMax.y, hidden: false });
      if (s.z === 0) dims.push(dim({ x: s.x, y: s.y + s.b, z: s.z }, { x: s.x + s.a, y: s.y + s.b, z: s.z }, '⌀' + s.a, { x: 0, y: off }));
      dims.push(dim({ x: s.x + s.a, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z + s.h }, String(s.h), { x: off, y: 0 }));
    } else if (s.shape === 'pyramid') {
      const base = [
        { x: s.x, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z },
        { x: s.x + s.a, y: s.y + s.b, z: s.z }, { x: s.x, y: s.y + s.b, z: s.z }
      ];
      const apex = { x: s.x + s.a / 2, y: s.y + s.b / 2, z: s.z + s.h };
      const far = base.reduce((a, b) => (depthOf(a) <= depthOf(b) ? a : b));
      base.forEach((p, i) => {
        const q = base[(i + 1) % base.length];
        parts.push({ d: pathOf([p, q]), hidden: p === far || q === far });
        parts.push({ d: pathOf([p, apex]), hidden: false });
      });
      if (s.z === 0) dims.push(dim({ x: s.x, y: s.y + s.b, z: s.z }, { x: s.x + s.a, y: s.y + s.b, z: s.z }, String(s.a), { x: 0, y: off }));
      dims.push(dim({ x: s.x + s.a, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z + s.h }, String(s.h), { x: off, y: 0 }));
    } else if (s.shape === 'tri') {
      // the triangle lies flat on the face below and rises straight up: three
      // base edges, three top edges, three uprights, and the far side dashed
      const base = [
        { x: s.x, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z },
        { x: s.x + s.a / 2, y: s.y + s.b, z: s.z }
      ];
      const top = base.map((p) => ({ ...p, z: s.z + s.h }));
      const far = base.reduce((a, b) => (depthOf(a) <= depthOf(b) ? a : b));
      base.forEach((p, i) => {
        const q2 = base[(i + 1) % base.length];
        parts.push({ d: pathOf([p, q2]), hidden: p === far || q2 === far });
      });
      top.forEach((p, i) => {
        const q2 = top[(i + 1) % top.length];
        parts.push({ d: pathOf([p, q2]), hidden: false });
      });
      base.forEach((p, i) => {
        parts.push({ d: pathOf([p, top[i]]), hidden: p === far });
      });
      if (s.z === 0) dims.push(dim({ x: s.x, y: s.y + s.b, z: s.z }, { x: s.x + s.a, y: s.y + s.b, z: s.z }, String(s.a), { x: 0, y: off }));
      dims.push(dim({ x: s.x + s.a, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z + s.h }, String(s.h), { x: off, y: 0 }));
    } else {
      const edges = markHidden(boxEdges(s), s, below);
      edges.forEach((e) => parts.push({ d: pathOf([e.a, e.b]), hidden: e.hidden }));
      if (s.z === 0) dims.push(dim({ x: s.x, y: s.y + s.b, z: s.z }, { x: s.x + s.a, y: s.y + s.b, z: s.z }, String(s.a), { x: 0, y: off }));
      dims.push(dim({ x: s.x + s.a, y: s.y, z: s.z }, { x: s.x + s.a, y: s.y, z: s.z + s.h }, String(s.h), { x: off, y: 0 }));
      if (s.shape === 'prism' && s.b !== s.a) {
        dims.push(dim({ x: s.x, y: s.y, z: s.z }, { x: s.x, y: s.y + s.b, z: s.z }, String(s.b), { x: -off * 0.8, y: 0 }));
      }
    }
    if (s.shape !== 'cyl') below.push(s);
  });

  const allPts = [];
  parts.forEach((p) => {
    const nums = p.d.match(/-?\d+(?:\.\d+)?/g) || [];
    for (let i = 0; i < nums.length; i += 2) allPts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
  });
  dims.forEach((d) => {
    if (d.text) allPts.push({ x: d.text.x, y: d.text.y });
    d.lines.forEach((l) => {
    const nums = l.match(/-?\d+(?:\.\d+)?/g) || [];
      for (let i = 0; i < nums.length; i += 2) allPts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
    });
  });
  if (!allPts.length) return '';
  const x0 = Math.min(...allPts.map((p) => p.x)), x1 = Math.max(...allPts.map((p) => p.x));
  const y0 = Math.min(...allPts.map((p) => p.y)), y1 = Math.max(...allPts.map((p) => p.y));
  const m = span * 0.12;   // room for the numbers, which are centred on their line
  const vb = [x0 - m, y0 - m, (x1 - x0) + 2 * m, (y1 - y0) + 2 * m];
  const font = Math.max(5, span * 0.062);

  let svg = '<svg viewBox="' + vb.map((v) => v.toFixed(2)).join(' ') + '" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" fill="none" ' +
    'stroke="currentColor" style="color:var(--ink)" stroke-linecap="round" stroke-linejoin="round">';
  parts.forEach((p) => {
    svg += '<path d="' + p.d + '" stroke-width="' + (span * 0.005).toFixed(3) + '"' +
      (p.hidden ? ' stroke-dasharray="' + (span * 0.032).toFixed(2) + ' ' + (span * 0.02).toFixed(2) + '" opacity=".55"' : '') + '/>';
  });
  dims.forEach((d) => d.lines.forEach((l) => {
    svg += '<path d="' + l + '" stroke-width="' + (span * 0.0035).toFixed(3) + '" opacity=".85"/>';
  }));
  dims.forEach((d) => {
    svg += '<text x="' + d.text.x.toFixed(2) + '" y="' + d.text.y.toFixed(2) +
      '" text-anchor="middle" font-size="' + font.toFixed(2) + '" font-family="IBM Plex Mono,monospace" ' +
      'fill="currentColor" stroke="none">' + d.text.label + '</text>';
  });
  svg += '</svg>';
  return svg;
}

export const SOLID_NAME = NAME;
