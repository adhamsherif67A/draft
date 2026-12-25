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
  const head = 'Draft - extruded part - mm';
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
