// Reads dimensions out of plain words, and writes the mesh out as STL.
export const UNIT = { mm: 1, cm: 10, in: 25.4 };
export const EXAMPLE = { L: 120, H: 80, T: 24, n: 2, d: 12, shape: 'plate' };

const WORDNUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, واحد: 1, اتنين: 2, اتنين: 2, تلاته: 3, تلاتة: 3, اربعه: 4, اربعة: 4, خمسه: 5, خمسة: 5, سته: 6, ستة: 6 };

function clean(t) {
  return (t || '')
    .replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c))
    .replace(/[۰-۹]/g, c => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c))
    .replace(/[×✕✖*]/g, 'x')
    .replace(/[⌀∅φΦ]/g, 'Ø')
    .replace(/[،؛]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function numAt(s, i) {
  const m = /^(\d+(?:[.,]\d+)?)\s*(mm|cm|inch|in|"|بوصه)?/i.exec(s.slice(i));
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.'));
  const u = (m[2] || '').toLowerCase();
  return { v, u, len: m[0].length };
}

// find "<number> <unit>" anywhere and return mm value
function toMm(v, u, fallback) {
  const unit = u && UNIT[u] ? UNIT[u] : (u === 'inch' || u === '"' ? 25.4 : (u === 'بوصه' ? 25.4 : fallback));
  return Math.round(v * unit * 1000) / 1000;
}

export function parseDims(text, unit = 'mm') {
  let s = clean(text);
  const out = { got: {} };
  if (!s) return out;
  const base = UNIT[unit] || 1;

  // convert every "<number><unit>" to millimetres first, so mixed units are just numbers afterwards
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*(mm|cm|inch|in|"|بوصه)/gi, (m, v, u) => String(toMm(parseFloat(String(v).replace(',', '.')), u.toLowerCase(), base)));
  s = s.replace(/\s+by\s+/gi, ' x ');

  const grab = (re, key) => {
    const m = re.exec(s);
    if (!m) return;
    const v = parseFloat(m[1].replace(',', '.'));
    if (!isFinite(v) || v <= 0) return;
    out[key] = Math.round(v * 1000) / 1000;
    out.got[key] = true;
  };

  grab(/\b(?:length|len|long|l|الطول|طول)\b[^0-9]{0,14}(\d+(?:[.,]\d+)?)/i, 'L');
  grab(/\b(?:width|w|العرض|عرض)\b[^0-9]{0,14}(\d+(?:[.,]\d+)?)/i, 'L2');
  grab(/\b(?:height|high|h|الارتفاع|ارتفاع)\b[^0-9]{0,14}(\d+(?:[.,]\d+)?)/i, 'H');
  grab(/\b(?:depth|thickness|thick|deep|t|السمك|سمك|العمق|عمق)\b[^0-9]{0,14}(\d+(?:[.,]\d+)?)/i, 'T');

  let n = null, d = null;
  const mPre = /(\d+|one|two|three|four|five|six|واحد|اتنين|تلاته|اربع|خمس|ست)\s*x\s*(?:Ø)?\s*(\d+(?:[.,]\d+)?)\s*(?:holes?|فتحات|ثقوب)/i.exec(s);
  if (mPre) {
    n = WORDNUM[mPre[1].toLowerCase()] || parseInt(mPre[1], 10);
    d = Math.round(parseFloat(mPre[2].replace(',', '.')) * 1000) / 1000;
  }
  const mPre2 = /(\d+)\s*x\s*Ø\s*(\d+(?:[.,]\d+)?)/i.exec(s);
  if (!d && mPre2) { n = parseInt(mPre2[1], 10); d = parseFloat(mPre2[2]); }
  const mCount = /(\d+|one|two|three|four|five|six|واحد|اتنين|تلاته|اربع|خمس|ست)\s*(?:x|Ø)?\s*(holes?|فتحات|خروم|ثقوب)/i.exec(s);
  if (!n && mCount) n = WORDNUM[mCount[1].toLowerCase()] || parseInt(mCount[1], 10);
  const mDia = /(?:Ø|dia\.?|diameter|قطر)\s*(\d+(?:[.,]\d+)?)/i.exec(s);
  if (mDia) d = Math.round(parseFloat(mDia[1].replace(',', '.')) * 1000) / 1000;
  if (!d) {
    const m2 = /(\d+|one|two|three|four|five|six)\s*(?:x|Ø)\s*(\d+(?:[.,]\d+)?)\s*(?:holes?|فتحات|ثقوب)/i.exec(s);
    if (m2) {
      n = n || WORDNUM[m2[1].toLowerCase()] || parseInt(m2[1], 10);
      d = Math.round(parseFloat(m2[2].replace(',', '.')) * 1000) / 1000;
    }
  }
  if (!d) {
    const m3 = /(?:holes?|فتحات|ثقوب)\D{0,8}(\d+(?:[.,]\d+)?)/i.exec(s);
    if (m3) { d = Math.round(parseFloat(m3[1].replace(',', '.')) * 1000) / 1000; n = n || 2; }
  }
  if (d) { out.d = d; out.got.d = true; }
  if (n) { out.n = Math.max(0, Math.min(12, n)); out.got.n = true; }

  if (!out.L && !out.H && !out.T) {
    const sDim = s
      .replace(/(?:\d+|one|two|three|four|five|six)\s*(?:x|\u00d8)?\s*(?:holes?|\u0641\u062a\u062d\u0627\u062a|\u062b\u0642\u0648\u0628)/gi, ' ')
      .replace(/\u00d8\s*\d+(?:[.,]\d+)?/g, ' ');
    const m3 = /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)/i.exec(sDim);
    if (m3) {
      out.L = parseFloat(m3[1]); out.got.L = true;
      out.H = parseFloat(m3[2]); out.got.H = true;
      out.T = parseFloat(m3[3]); out.got.T = true;
    } else {
      const m2 = /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)/i.exec(sDim);
      if (m2) {
        out.L = parseFloat(m2[1]); out.got.L = true;
        out.H = parseFloat(m2[2]); out.got.H = true;
      } else {
        const bare = sDim.match(/\d+(?:[.,]\d+)?/g) || [];
        if (bare.length >= 3) {
          out.L = parseFloat(bare[0]); out.got.L = true;
          out.H = parseFloat(bare[1]); out.got.H = true;
          out.T = parseFloat(bare[2]); out.got.T = true;
        } else if (bare.length === 2) {
          out.L = parseFloat(bare[0]); out.got.L = true;
          out.H = parseFloat(bare[1]); out.got.H = true;
        }
      }
    }
  }

  if (out.L2 && !out.L) { out.L = out.L2; out.got.L = true; }
  else if (out.L2 && out.L && !out.H) { out.H = out.L2; out.got.H = true; }

  if (/\b(bracket|l[- ]?shape|زاويه|زاوية|كورنر)\b/i.test(s)) out.shape = 'bracket';
  if (/\b(plate|flat|لوح|بليت)\b/i.test(s)) out.shape = 'plate';
  return out;
}

// typed wins over read; anything still missing falls back to the example part
export function mergeSpecs({ typed, read, shape, fallback = EXAMPLE }) {
  const spec = { L: fallback.L, H: fallback.H, T: fallback.T, n: fallback.n, d: fallback.d, shape: shape || fallback.shape };
  const from = {};
  const apply = (src, name) => {
    if (!src) return;
    for (const k of ['L', 'H', 'T', 'n', 'd']) {
      if (src[k] != null && (src.got ? src.got[k] : true)) { spec[k] = src[k]; from[k] = name; }
    }
    if (src.shape && !shape) { spec.shape = src.shape; from.shape = name; }
  };
  apply(read, 'read');
  apply(typed, 'typed');
  for (const k of ['L', 'H', 'T', 'n', 'd']) if (!from[k]) from[k] = 'example';
  spec.from = from;
  return spec;
}

export function describe(spec) {
  const bits = [`${spec.L} × ${spec.H} × ${spec.T} mm`];
  if (spec.n > 0 && spec.d > 0) bits.push(`${spec.n} × Ø${spec.d}`);
  return bits.join(' · ');
}

/* binary STL, millimetres, right-hand rule */
export function toSTL(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.getAttribute('position').array;
  const tris = pos.length / 9;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const head = 'Datum - extruded part - mm';
  for (let i = 0; i < 80; i++) dv.setUint8(i, i < head.length ? head.charCodeAt(i) : 32);
  dv.setUint32(80, tris, true);
  let o = 84;
  const ax = new Float32Array(3), bx = new Float32Array(3), cx = new Float32Array(3);
  for (let t = 0; t < tris; t++) {
    const p = t * 9;
    ax[0] = pos[p]; ax[1] = pos[p + 1]; ax[2] = pos[p + 2];
    bx[0] = pos[p + 3]; bx[1] = pos[p + 4]; bx[2] = pos[p + 5];
    cx[0] = pos[p + 6]; cx[1] = pos[p + 7]; cx[2] = pos[p + 8];
    const ux = bx[0] - ax[0], uy = bx[1] - ax[1], uz = bx[2] - ax[2];
    const vx = cx[0] - ax[0], vy = cx[1] - ax[1], vz = cx[2] - ax[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    for (let k = 0; k < 3; k++) {
      dv.setFloat32(o + 12 + k * 12, pos[p + k * 3], true);
      dv.setFloat32(o + 16 + k * 12, pos[p + k * 3 + 1], true);
      dv.setFloat32(o + 20 + k * 12, pos[p + k * 3 + 2], true);
    }
    dv.setUint16(o + 48, 0, true);
    o += 50;
  }
  return new Blob([buf], { type: 'model/stl' });
}

/* A small isometric drawing of the part that was actually built, for the shelf. */
export function partSVG(spec, w = 420, h = 300) {
  if (!spec) return null;
  if (spec.profile && spec.profile.length > 2) return profileSVG(spec, w, h);
  if (spec.shape === 'bracket') return null;
  const { L, H, T, n, d } = spec;
  const k = Math.min((w * 0.62) / (L + H * 0.9), (h * 0.6) / (T + (L + H) * 0.29));
  const c30 = Math.cos(Math.PI / 6), s30 = 0.5;
  const px = (x, y) => (x - y) * c30 * k;
  const py = (x, y, z) => ((x + y) * s30 - z) * k;
  const cx = w / 2, cy = h * 0.56;
  const P = (x, y, z) => `${(cx + px(x, y)).toFixed(1)},${(cy + py(x, y, z)).toFixed(1)}`;
  const x0 = -L / 2, x1 = L / 2, y0 = -H / 2, y1 = H / 2;
  const top = [P(x0, y0, T), P(x1, y0, T), P(x1, y1, T), P(x0, y1, T)].join(' ');
  const left = [P(x0, y0, 0), P(x1, y0, 0), P(x1, y0, T), P(x0, y0, T)].join(' ');
  const right = [P(x1, y0, 0), P(x1, y1, 0), P(x1, y1, T), P(x1, y0, T)].join(' ');
  let holes = '';
  const holePts = [];
  if (n > 0 && d > 0) {
    for (let i = 0; i < n; i++) {
      const hx = x0 + (L * (i + 1)) / (n + 1);
      const c = P(hx, 0, T).split(',');
      holePts.push(c);
      const r = (d / 2) * k;
      holes += `<ellipse cx="${c[0]}" cy="${c[1]}" rx="${(r * 1.0).toFixed(1)}" ry="${(r * 0.55).toFixed(1)}" fill="#FBF6EE" stroke="#1B2A41" stroke-opacity=".62" stroke-width="1.1"/>`;
    }
  }
  const pt = (x, y, z) => [cx + px(x, y), cy + py(x, y, z)];
  const dim = (a, b, label, ox, oy, anchor) => {
    const ax = a[0] + ox, ay = a[1] + oy, bx = b[0] + ox, by = b[1] + oy;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    return `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#1B2A41" stroke-opacity=".34" stroke-width=".9" stroke-dasharray="3 3"/>`
      + `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" font-size="11" fill="#1B2A41" fill-opacity=".74" text-anchor="${anchor}" dominant-baseline="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" letter-spacing=".04em">${label}</text>`;
  };
  const Lc = pt(x0, y0, 0), Ld = pt(x1, y0, 0);
  const Hc = pt(x1, y0, 0), Hd = pt(x1, y1, 0);
  const Tc = pt(x0, y0, 0), Td = pt(x0, y0, T);
  let dims = dim(Hc, Hd, `${H}`, 32, 6, 'start')
    + dim(Tc, Td, `${T}`, -22, 0, 'end');
  if (holePts.length) {
    const h0 = holePts[0];
    const lx = Number(h0[0]), ly = Number(h0[1]);
    dims += `<line x1="${(lx - 2).toFixed(1)}" y1="${(ly - 4).toFixed(1)}" x2="${(lx - 34).toFixed(1)}" y2="${(ly - 44).toFixed(1)}" stroke="#1B2A41" stroke-opacity=".34" stroke-width=".9"/>`
      + `<text x="${(lx - 37).toFixed(1)}" y="${(ly - 48).toFixed(1)}" font-size="11" fill="#1B2A41" fill-opacity=".74" text-anchor="end" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" letter-spacing=".04em">${n} × Ø${d}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Isometric view of the part with its dimensions">
    <polygon points="${left}" fill="#D9D4C9" stroke="#1B2A41" stroke-opacity=".72" stroke-width="1.2"/>
    <polygon points="${right}" fill="#C9C4B8" stroke="#1B2A41" stroke-opacity=".72" stroke-width="1.2"/>
    <polygon points="${top}" fill="#EFEBE3" stroke="#1B2A41" stroke-opacity=".72" stroke-width="1.2"/>
    ${holes}
    ${dims}
  </svg>`;
}

// The same isometric the plate gets, but for whatever outline was traced.
function profileSVG(spec, w, h) {
  const pts = spec.profile;
  const T = Math.max(0.5, Number(spec.T) || 1);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const L = maxX - minX, H = maxY - minY;
  if (!(L > 0 && H > 0)) return null;
  const k = Math.min((w * 0.58) / (L + H * 0.9), (h * 0.5) / (T + (L + H) * 0.29));
  const c30 = Math.cos(Math.PI / 6), s30 = 0.5;
  const cx = w / 2, cy = h * 0.58;
  const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const P = (x, y, z) => [cx + ((x - mx) - (y - my)) * c30 * k, cy + (((x - mx) + (y - my)) * s30 - z) * k];
  const fmtP = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  const top = pts.map(([x, y]) => fmtP(P(x, y, T))).join(' ');
  const walls = [];
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const dx = x2 - x1, dy = y2 - y1;
    if (dy - dx <= 0) continue; // this face turns away from the viewer
    walls.push({ depth: (x1 + x2 + y1 + y2) / 2, pts: [P(x1, y1, 0), P(x2, y2, 0), P(x2, y2, T), P(x1, y1, T)] });
  }
  walls.sort((a, b) => a.depth - b.depth);
  const wallSvg = walls.map((wl, i) => `<polygon points="${wl.pts.map(fmtP).join(' ')}" fill="${i % 2 ? '#CFCABE' : '#D8D3C8'}" stroke="#1B2A41" stroke-opacity=".62" stroke-width="1.1"/>`).join('');
  const dim = (a, b, label, ox, oy, anchor) => {
    const ax = a[0] + ox, ay = a[1] + oy, bx = b[0] + ox, by = b[1] + oy;
    const mxp = (ax + bx) / 2, myp = (ay + by) / 2;
    return `<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#1B2A41" stroke-opacity=".34" stroke-width=".9" stroke-dasharray="3 3"/>`
      + `<text x="${mxp.toFixed(1)}" y="${myp.toFixed(1)}" font-size="11" fill="#1B2A41" fill-opacity=".74" text-anchor="${anchor}" dominant-baseline="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" letter-spacing=".04em">${label}</text>`;
  };
  // overall size, on the two edges that are actually visible
  const bottomLeft = P(minX, maxY, 0), bottomRight = P(maxX, maxY, 0);
  const rightTop = P(maxX, minY, 0);
  const dims = dim(bottomLeft, bottomRight, `${Math.round(L)}`, 0, 24, 'middle')
    + dim(rightTop, bottomRight, `${Math.round(H)}`, 26, 0, 'start')
    + dim(P(minX, minY, 0), P(minX, minY, T), `${Math.round(T)}`, -18, 0, 'end');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="The part built from the drawing">
    ${wallSvg}
    <polygon points="${top}" fill="#EFEBE3" stroke="#1B2A41" stroke-opacity=".72" stroke-width="1.2"/>
    ${dims}
  </svg>`;
}

/**
 * Check a built part before anyone is shown it.
 * A part is only real if every edge of the mesh is shared by exactly two
 * triangles (closed, manifold), the volume is positive, and the measured
 * extents match the numbers that were asked for. Returns { ok, problems }.
 */
export function verifyPart(geo, spec, tol = 0.5) {
  const problems = [];
  const pos = geo.getAttribute('position');
  if (!pos || pos.count < 12) return { ok: false, problems: ['the mesh is empty'] };

  // edges that are not shared by exactly two triangles are holes or fins
  const edges = new Map();
  const idx = geo.getIndex();
  const tri = (i) => (idx ? idx.getX(i) : i);
  const count = idx ? idx.count : pos.count;
  // vertices are duplicated in a non-indexed mesh, so faces only count as
  // neighbours when they meet at the same place - weld by position first
  const weld = new Map();
  const vkey = (j) => {
    const k = pos.getX(j).toFixed(3) + ',' + pos.getY(j).toFixed(3) + ',' + pos.getZ(j).toFixed(3);
    let w = weld.get(k);
    if (w === undefined) { w = weld.size; weld.set(k, w); }
    return w;
  };
  const key = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
  for (let i = 0; i + 2 < count; i += 3) {
    const a = tri(i), b = tri(i + 1), c = tri(i + 2);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = key(vkey(x), vkey(y));
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  }
  let open = 0, fin = 0;
  for (const [, n] of edges) { if (n === 1) open++; else if (n > 2) fin++; }
  if (open) problems.push(open + ' open edge' + (open === 1 ? '' : 's') + ' - the part is not closed');
  if (fin) problems.push(fin + ' edge' + (fin === 1 ? '' : 's') + ' shared by more than two faces');

  // volume, by the signed tetrahedron sum: it must be a real, positive body
  let vol = 0;
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  for (let i = 0; i + 2 < count; i += 3) {
    const p = [tri(i), tri(i + 1), tri(i + 2)].map((j) => [pos.getX(j), pos.getY(j), pos.getZ(j)]);
    A[0] = p[0][0]; A[1] = p[0][1]; A[2] = p[0][2];
    B[0] = p[1][0]; B[1] = p[1][1]; B[2] = p[1][2];
    C[0] = p[2][0]; C[1] = p[2][1]; C[2] = p[2][2];
    vol += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
  }
  vol = Math.abs(vol);
  if (!(vol > 0.001)) problems.push('the part has no volume');

  // the size it measures against the size that was asked for
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  // the shape lies in x/y and is extruded along z, before any display rotation
  const size = { L: bb.max.x - bb.min.x, H: bb.max.y - bb.min.y, T: bb.max.z - bb.min.z };
  for (const k of ['L', 'H', 'T']) {
    if (!Number.isFinite(spec[k])) continue;
    if (Math.abs(size[k] - spec[k]) > tol) {
      problems.push('measured ' + k + ' ' + size[k].toFixed(2) + ' mm but ' + spec[k] + ' mm was asked for');
    }
  }
  return { ok: problems.length === 0, problems, size, volume: vol };
}
