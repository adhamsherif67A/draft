// Turning a photographed hand drawing into a real profile.
//
// The shape of a part is the region enclosed by the pen line. So: find the ink,
// close the small gaps a pen leaves, flood the outside, and whatever the outside
// cannot reach is the part. Then trace that boundary, straighten it, and hand
// back a polygon in image pixels (y up). Scale comes later, from real numbers.
//
// Two rules learned the hard way, on a mid-grey page with a thin blue pen:
// a global threshold misses light ink, so the ink test is local (against the
// brightness around each pixel) and colour-aware; and the biggest enclosed
// region is often a shadow, so a candidate only counts if its boundary is
// actually drawn on.

const MAX_SIDE = 560;

function localMean(gray, w, h, win) {
  // integral image, so the local average is four lookups
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      sum[(y + 1) * (w + 1) + (x + 1)] = sum[y * (w + 1) + (x + 1)] + row;
    }
  }
  const out = new Float32Array(w * h);
  const r = Math.max(6, Math.round(win));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
      const a = sum[y0 * (w + 1) + x0], b = sum[y0 * (w + 1) + (x1 + 1)];
      const c = sum[(y1 + 1) * (w + 1) + x0], d = sum[(y1 + 1) * (w + 1) + (x1 + 1)];
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      out[y * w + x] = (d - b - c + a) / n;
    }
  }
  return out;
}

function dilate(src, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          out[yy * w + xx] = 1;
        }
      }
    }
  }
  return out;
}

function erode(src, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!src[i]) continue;
      let keep = 1;
      for (let dy = -r; dy <= r && keep; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) { keep = 0; break; }
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w || !src[yy * w + xx]) { keep = 0; break; }
        }
      }
      out[i] = keep;
    }
  }
  return out;
}

function floodOutside(ink, w, h) {
  const out = new Uint8Array(w * h);
  const stack = [];
  const push = (i) => { if (!ink[i] && !out[i]) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  return out;
}

function components(shape, w, h) {
  const seen = new Uint8Array(w * h);
  const list = [];
  for (let i = 0; i < shape.length; i++) {
    if (!shape[i] || seen[i]) continue;
    let area = 0, minX = w, maxX = 0, minY = h, maxY = 0, seed = i;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      const x = j % w, y = (j - x) / w;
      area++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) { if (k >= 0 && shape[k] && !seen[k]) { seen[k] = 1; stack.push(k); } }
    }
    list.push({ area, minX, maxX, minY, maxY, seed });
  }
  list.sort((a, b) => b.area - a.area);
  return list;
}

function traceBoundary(shape, w, h, comp) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && shape[y * w + x];
  let sx = -1, sy = -1;
  for (let y = comp.minY; y <= comp.maxY && sx < 0; y++) {
    for (let x = comp.minX; x <= comp.maxX; x++) {
      if (inside(x, y)) { sx = x; sy = y; break; }
    }
  }
  if (sx < 0) return [];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const dirIndex = (dx, dy) => dirs.findIndex(d => d[0] === dx && d[1] === dy);
  const pts = [];
  let bx = sx, by = sy;
  let px = sx - 1, py = sy;
  const maxSteps = 4 * (w + h);
  for (let step = 0; step < maxSteps; step++) {
    pts.push([bx, by]);
    const back = dirIndex(px - bx, py - by);
    let moved = false;
    for (let k = 1; k <= 8; k++) {
      const d = dirs[(back + k + 8) % 8];
      const nx = bx + d[0], ny = by + d[1];
      if (inside(nx, ny)) { px = bx; py = by; bx = nx; by = ny; moved = true; break; }
    }
    if (!moved) break;
    if (bx === sx && by === sy && pts.length > 3) break;
  }
  return pts;
}

function rdp(points, eps) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let far = -1, dist = 0;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = Math.abs((px - ax) * dy - (py - ay) * dx) / len;
      if (d > dist) { dist = d; far = i; }
    }
    if (dist > eps && far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function straighten(pts) {
  if (pts.length < 4) return pts;
  const edges = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.hypot(dx, dy) < 1e-6) continue;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    const ratio = horiz ? Math.abs(dy) / Math.abs(dx) : Math.abs(dx) / Math.abs(dy);
    edges.push({ axis: ratio < 0.45 ? (horiz ? 'h' : 'v') : 'f', a, b });
  }
  if (edges.length < 3) return pts;
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i], f = edges[(i + 1) % edges.length];
    if (e.axis === 'h' && f.axis === 'v') out.push([f.a[0], e.a[1]]);
    else if (e.axis === 'v' && f.axis === 'h') out.push([e.a[0], f.a[1]]);
    else out.push(e.b);
  }
  const cleaned = [];
  for (const p of out) {
    const last = cleaned[cleaned.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 2) cleaned.push(p);
  }
  if (cleaned.length > 3) {
    const f = cleaned[0], l = cleaned[cleaned.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 2) cleaned.pop();
  }
  return cleaned.length >= 3 ? cleaned : pts;
}

// Labels and arrows touch the outline and leave notches. A notch is two very
// short edges in a row, so drop the vertex between them.
function dropShortEdges(pts, frac) {
  let cur = pts.slice();
  for (let pass = 0; pass < 6; pass++) {
    if (cur.length <= 4) break;
    let per = 0;
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i], b = cur[(i + 1) % cur.length];
      per += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const min = per * frac;
    const out = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[(i - 1 + cur.length) % cur.length], b = cur[i], c = cur[(i + 1) % cur.length];
      const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (d1 < min && d2 < min) continue;
      out.push(b);
    }
    if (out.length === cur.length) break;
    cur = out;
  }
  return cur.length >= 3 ? cur : pts;
}

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function segmentsCross(a, b, c, d) {
  const d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const d3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const d4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

export function selfIntersects(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (i === j || (i + 1) % n === j || (j + 1) % n === i) continue;
      if (segmentsCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

// How much of this boundary is actually drawn on: a shadow edge scores low,
// a pen outline scores high.
function drawnScore(boundary, ink, w, h) {
  if (!boundary.length) return 0;
  let hit = 0;
  for (const [x, y] of boundary) {
    let found = false;
    for (let dy = -3; dy <= 3 && !found; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        if (ink[yy * w + xx]) { found = true; break; }
      }
    }
    if (found) hit++;
  }
  return hit / boundary.length;
}

// A hand-drawn part is a single outline: every row of it is one run of pixels.
// Reading those runs top to bottom gives an exact orthogonal profile, and a row
// that splits into two runs means the outline has a hole or a branch, which this
// reader cannot honestly model. Then it refuses.
// Dimension lines, leader lines and arrowheads are thin strokes that touch the
// outline but are not part of it. A stroke that ends in mid-air is a spur: walk
// from its free end to the first junction, and if it is short, it is annotation,
// so cut it away. The pen line is the stroke that carries on past the crossing.
function pruneSpurs(wall, w, h, maxLen) {
  const idx = (x, y) => y * w + x;
  const nbrs = (i) => {
    const x = i % w, y = (i - x) / w;
    const out = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = idx(xx, yy);
        if (wall[j]) out.push(j);
      }
    }
    return out;
  };
  for (let pass = 0; pass < 4; pass++) {
    const kill = new Uint8Array(w * h);
    let removed = 0;
    for (let i = 0; i < wall.length; i++) {
      if (!wall[i] || kill[i]) continue;
      const start = nbrs(i);
      if (start.length !== 1) continue;      // only free ends start a spur
      const path = [i];
      let prev = i, cur = start[0];
      while (cur >= 0 && path.length <= maxLen) {
        const ns = nbrs(cur).filter(j => j !== prev);
        if (ns.length === 0) { path.push(cur); cur = -1; break; }   // dead end: whole stroke is a spur
        if (ns.length > 1) { path.push(cur); break; }                // junction: stop here
        path.push(cur);
        prev = cur;
        cur = ns[0];
      }
      if (cur < 0 && path.length <= maxLen) {
        for (const j of path) if (!kill[j]) { kill[j] = 1; removed++; }
      }
    }
    if (!removed) break;
    for (let i = 0; i < wall.length; i++) if (kill[i]) wall[i] = 0;
  }
  return wall;
}

function bandsToPolygon(shape, w, comp) {
  const runs = [];
  for (let y = comp.minY; y <= comp.maxY; y++) {
    let start = -1;
    const row = [];
    for (let x = comp.minX; x <= comp.maxX + 1; x++) {
      const on = x <= comp.maxX && shape[y * w + x];
      if (on && start < 0) start = x;
      if (!on && start >= 0) { row.push([start, x - 1]); start = -1; }
    }
    if (!row.length) continue;
    if (row.length > 1) {
      // a small gap is a label stroke crossing the row; a big one is a hole
      const span = row[row.length - 1][1] - row[0][0];
      const gap = row[1][0] - row[0][1];
      if (gap > span * 0.6) return { ok: false, reason: 'the outline has a hole or a second shape in it', at: { y, runs: row.length, gap, span } };
    }
    runs.push({ y, x0: row[0][0], x1: row[row.length - 1][1] });
  }
  if (runs.length < 6) return { ok: false, reason: 'shape too thin in the frame' };

  // smooth the edges over a few rows so a wobbling pen does not become stairs
  const smooth = runs.map((r, i) => {
    const win = runs.slice(Math.max(0, i - 3), Math.min(runs.length, i + 4));
    const m = (key) => win.map(q => q[key]).sort((a, b) => a - b)[Math.floor(win.length / 2)];
    return { y: r.y, x0: m('x0'), x1: m('x1') };
  });
  runs.length = 0;
  runs.push(...smooth);

  // group rows with the same left and right edge into bands
  const tol = Math.max(4, Math.round((comp.maxX - comp.minX) * 0.09));
  const bands = [];
  for (const r of runs) {
    const last = bands[bands.length - 1];
    if (last && Math.abs(r.x0 - last.x0) <= tol && Math.abs(r.x1 - last.x1) <= tol) {
      last.y1 = r.y;
      last.x0s.push(r.x0); last.x1s.push(r.x1);
    } else {
      bands.push({ y0: r.y, y1: r.y, x0: r.x0, x1: r.x1, x0s: [r.x0], x1s: [r.x1] });
    }
  }
  if (bands.length < 2) return { ok: false, reason: 'the outline is a plain rectangle' };
  const med = (a) => a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)];
  bands.forEach(b => { b.x0 = med(b.x0s); b.x1 = med(b.x1s); });

  const pts = [];
  pts.push([bands[0].x0, bands[0].y0]);
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    pts.push([b.x1, b.y0]);
    const next = bands[i + 1];
    if (next) {
      if (next.x1 !== b.x1) pts.push([b.x1, next.y0]);
      if (next.x0 !== b.x0) { /* handled on the way back up */ }
    } else {
      pts.push([b.x1, b.y1]);
    }
  }
  for (let i = bands.length - 1; i >= 0; i--) {
    const b = bands[i];
    if (i < bands.length - 1) {
      const next = bands[i + 1];
      if (next.x0 !== b.x0) pts.push([next.x0, next.y0]);
    }
    pts.push([b.x0, b.y1]);
    const prev = bands[i - 1];
    if (prev && prev.x0 !== b.x0) pts.push([b.x0, b.y0]);
  }

  // drop repeated and collinear points
  const clean = [];
  for (const p of pts) {
    const last = clean[clean.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1 && Math.abs(last[1] - p[1]) < 1) continue;
    clean.push(p);
  }
  if (clean.length > 3 && Math.abs(clean[0][0] - clean[clean.length - 1][0]) < 1 && Math.abs(clean[0][1] - clean[clean.length - 1][1]) < 1) clean.pop();
  // drop points that sit on the straight line between their neighbours
  for (let pass = 0; pass < 4; pass++) {
    const out = [];
    for (let i = 0; i < clean.length; i++) {
      const a = clean[(i - 1 + clean.length) % clean.length], b = clean[i], c = clean[(i + 1) % clean.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cross) < 4) continue;
      out.push(b);
    }
    if (out.length === clean.length) break;
    clean.length = 0; clean.push(...out);
  }
  if (clean.length < 4) return { ok: false, reason: 'the outline is a plain rectangle' };
  // snap edges that are almost straight onto the axis
  for (let i = 0; i < clean.length; i++) {
    const a = clean[i], b = clean[(i + 1) % clean.length];
    if (Math.abs(b[0] - a[0]) < 3) b[0] = a[0];
    if (Math.abs(b[1] - a[1]) < 3) b[1] = a[1];
  }

  // final pass: no repeats, no collinear leftovers
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    for (let i = 0; i < clean.length; i++) {
      const b = clean[i], a = out[out.length - 1];
      if (a && Math.abs(a[0] - b[0]) < 1.5 && Math.abs(a[1] - b[1]) < 1.5) continue;
      out.push(b);
    }
    const out2 = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cross) < 6) continue;
      out2.push(b);
    }
    if (out2.length >= 4) { clean.length = 0; clean.push(...out2); } else break;
  }

  // A step whose two sides are both under an eighth of the outline's diagonal is
  // a pen wobble or a stray annotation mark, not a feature of the part.
  let final = clean.slice();
  const diag = Math.hypot(comp.maxX - comp.minX, comp.maxY - comp.minY);
  const tiny = diag * 0.08;
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    let merged = 0;
    for (let i = 0; i < final.length; i++) {
      const a = final[(i - 1 + final.length) % final.length], b = final[i], c = final[(i + 1) % final.length];
      const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (d1 < tiny && d2 < tiny) {
        const horizontal = Math.abs(a[1] - b[1]) <= Math.abs(a[0] - b[0]);
        out.push(horizontal ? [a[0], c[1]] : [c[0], a[1]]);
        merged++;
        continue;
      }
      out.push(b);
    }
    // only keep the merge if it leaves the same part: same area, still a simple outline
    const areaBefore = Math.abs(polygonArea(final));
    const areaAfter = Math.abs(polygonArea(out));
    const sane = merged && out.length >= 4
      && Math.abs(areaAfter - areaBefore) <= areaBefore * 0.06
      && !selfIntersects(out);
    if (sane) final = out; else break;
  }
  // no repeated points after merging
  const dedup = [];
  for (const q of final) {
    const last = dedup[dedup.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1.5 && Math.abs(last[1] - q[1]) < 1.5) continue;
    dedup.push(q);
  }
  if (dedup.length >= 4) final = dedup;
  // and drop anything left sitting on a straight line
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    for (let i = 0; i < final.length; i++) {
      const a = final[(i - 1 + final.length) % final.length], b = final[i], c = final[(i + 1) % final.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cross) < 6) continue;
      out.push(b);
    }
    if (out.length >= 4 && out.length < final.length) final = out; else break;
  }

  // A hairline step left in the outline is a mark on the page being read as part
  // of the part. Refuse rather than hand over a part that is one corner off.
  const dg = Math.hypot(comp.maxX - comp.minX, comp.maxY - comp.minY);
  for (let i = 0; i < final.length; i++) {
    const a = final[(i - 1 + final.length) % final.length], b = final[i], c = final[(i + 1) % final.length];
    const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (d1 < dg * 0.07 && d2 < dg * 0.07) {
      return { ok: false, reason: 'a mark on the outline is being read as part of the part' };
    }
  }

  const xs = final.map(p => p[0]), ys = final.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { ok: true, points: final, minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Read the profile out of a photo.
 * Returns { points, width, height, corners, drawn, reason } in image pixels,
 * y up, or { ok: false, reason } when the photo cannot be read with confidence.
 */
export function debugInk(img, opts = {}) {
  const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
  const maxSide = opts.maxSide || 900;
  const s = Math.min(1, maxSide / Math.max(nw, nh));
  const w = Math.round(nw * s), h = Math.round(nh * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h), sat = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    gray[p] = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
    sat[p] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const mean = localMean(gray, w, h, Math.max(8, Math.round(w / 12)));
  const out = ctx.createImageData(w, h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const dark = gray[i] < mean[i] - 13;
    const coloured = sat[i] > 26 && gray[i] < mean[i] - 3;
    const on = dark || coloured;
    out.data[p] = out.data[p + 1] = out.data[p + 2] = on ? 255 : 0;
    out.data[p + 3] = 255;
  }
  const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
  c2.getContext('2d').putImageData(out, 0, 0);
  return c2.toDataURL('image/png');
}

/**
 * Read the profile out of a photo.
 * Returns { ok, points, width, height, corners, drawn } in image pixels, y up,
 * or { ok: false, reason } when the photo cannot be read with confidence.
 */
export function traceProfile(img, opts = {}) {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return null;
  const maxSide = opts.maxSide || 900;
  const closeR = opts.closeR != null ? opts.closeR : 2;
  const s = Math.min(1, maxSide / Math.max(nw, nh));
  const w = Math.max(60, Math.round(nw * s));
  const h = Math.max(60, Math.round(nh * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  let data;
  try { data = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }

  const total0 = w * h;
  const gray = new Uint8Array(w * h);
  const sat = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    gray[p] = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
    sat[p] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const mean = localMean(gray, w, h, Math.max(8, Math.round(w / 12)));

  // Ink is darker than its surroundings, or coloured (a blue pen on grey paper).
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) {
    ink[i] = (gray[i] < mean[i] - 13) || (sat[i] > 26 && gray[i] < mean[i] - 3) ? 1 : 0;
  }

  // A pen outline is one thin closed curve. Labels and arrows are separate
  // strokes, and some of them cross the shape; if every ink pixel were a wall
  // they would cut the part into pieces. So the wall is the one ink component
  // that is thin and spans the picture: a curve, not a blob.
  const inkComps = components(ink, w, h);
  const wall = new Uint8Array(w * h);
  let wallFound = false;
  // The pen is the darkest thing on the page; the page's own edge is a softer
  // shadow. So among the thin, picture-sized strokes, the wall is the darkest.
  let pick = null;
  for (const cp of inkComps.slice(0, 25)) {
    const bw = cp.maxX - cp.minX, bh = cp.maxY - cp.minY;
    const boxArea = (bw + 1) * (bh + 1);
    if (boxArea < total0 * 0.02) continue;
    if (bw > w * 0.97 && bh > h * 0.97) continue;
    if (cp.area / boxArea > 0.45) continue;
    let sum = 0, n = 0;
    for (let y = cp.minY; y <= cp.maxY; y++) {
      for (let x = cp.minX; x <= cp.maxX; x++) {
        const q = y * w + x;
        if (ink[q]) { sum += gray[q]; n++; }
      }
    }
    const avg = n ? sum / n : 255;
    if (avg > 140) continue;
    if (!pick || avg < pick.avg) pick = { cp, avg };
  }
  if (!pick) return { ok: false, reason: 'no drawn outline found' };
  {
    const seen = new Uint8Array(w * h);
    const stack = [pick.cp.seed];
    seen[pick.cp.seed] = 1;
    while (stack.length) {
      const j = stack.pop();
      wall[j] = 1;
      const x = j % w, y = (j - x) / w;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) { if (k >= 0 && ink[k] && !seen[k]) { seen[k] = 1; stack.push(k); } }
    }
    wallFound = true;
  }
  if (!wallFound) return { ok: false, reason: 'no drawn outline found' };

  // cut annotation strokes off the pen line before anything is measured
  pruneSpurs(wall, w, h, Math.max(12, Math.round(0.18 * Math.max(pick.cp.maxX - pick.cp.minX, pick.cp.maxY - pick.cp.minY))));

  const thick = dilate(wall, w, h, closeR);
  const outside = floodOutside(thick, w, h);
  const shape = new Uint8Array(w * h);
  for (let i = 0; i < shape.length; i++) shape[i] = (!outside[i] && !thick[i]) ? 1 : 0;

  if (opts.debugMask) {
    const mm = ctx.createImageData(w, h);
    for (let i = 0, p2 = 0; i < shape.length; i++, p2 += 4) {
      const v = outside[i] ? 0 : (thick[i] ? 100 : 255);
      mm.data[p2] = mm.data[p2 + 1] = mm.data[p2 + 2] = v;
      mm.data[p2 + 3] = 255;
    }
    const cc = document.createElement('canvas'); cc.width = w; cc.height = h;
    cc.getContext('2d').putImageData(mm, 0, 0);
    return { ok: false, mask: cc.toDataURL('image/png'), reason: 'debug' };
  }

  // A stroke lying against the outside of the line leaves a thin sliver that the
  // flood cannot enter, so the part bulges around it. An opening drops anything
  // thinner than the opening radius, which is exactly that sliver.
  let opened = dilate(erode(shape, w, h, closeR + 2), w, h, closeR + 2);
  // ...and a notch cut into the edge (a stroke pressing into the line) is filled
  // by a closing of the same size.
  opened = erode(dilate(opened, w, h, closeR + 4), w, h, closeR + 4);

  const total = w * h;
  const comps = components(opened, w, h).filter(cp => {
    const a = cp.area;
    if (a < total * 0.002 || a > total * 0.5) return false;
    if ((cp.maxX - cp.minX) < 12 || (cp.maxY - cp.minY) < 12) return false;
    return true;
  });
  if (!comps.length) return { ok: false, reason: 'the line does not close into a shape' };

  // Try the enclosed regions largest first, and take the first one that is a
  // clean single outline with its boundary actually drawn on.
  const cands = comps.slice(0, 8).map(cp => ({ cp, box: (cp.maxX - cp.minX) * (cp.maxY - cp.minY) }))
    .sort((a, b) => b.box - a.box);
  let poly = null, chosen = null;
  for (const { cp } of cands) {
    const cw = cp.maxX - cp.minX, chh = cp.maxY - cp.minY;
    if (cw < w * 0.15 || chh < h * 0.05) continue;
    const boundary = traceBoundary(opened, w, h, cp);
    if (boundary.length < 24) continue;
    const drawn = drawnScore(boundary, wall, w, h);
    if (drawn < 0.6) continue;
    // fill any hole inside the part (a label stroke, an arrow) so every row is one run
    const filled = new Uint8Array(opened);
    const seen = new Uint8Array(w * h);
    const stack = [];
    for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
    for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) {
      const q = stack.pop();
      if (q < 0 || q >= w * h || filled[q] || seen[q]) continue;
      seen[q] = 1;
      const x = q % w, y = (q - x) / w;
      if (x > 0) stack.push(q - 1);
      if (x < w - 1) stack.push(q + 1);
      if (y > 0) stack.push(q - w);
      if (y < h - 1) stack.push(q + w);
    }
    for (let k = 0; k < filled.length; k++) if (!seen[k] && !filled[k]) filled[k] = 1;
    const p2 = bandsToPolygon(filled, w, cp);
    if (!p2.ok && p2.reason && p2.reason.indexOf('a mark') === 0) return p2;
    if (p2.ok && p2.points.length >= 4 && p2.points.length <= 24
        && cp.area / ((cw + 1) * (chh + 1)) > 0.2) { poly = p2; chosen = { cp, drawn }; break; }
    if (!poly) poly = p2; // remember the first failure reason
  }
  if (!poly || !poly.ok) return { ok: false, reason: (poly && poly.reason) || 'no closed outline found' };

  const pts = poly.points;
  const width = poly.width, height = poly.height;
  const minX = poly.minX, maxX = poly.maxX, minY = poly.minY, maxY = poly.maxY;
  if (width < 10 || height < 10) return { ok: false, reason: 'shape too small in the frame' };

  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const out = pts.map(([x, y]) => [x - cx, cy - y]);
  if (polygonArea(out) < 0) out.reverse();
  return {
    ok: true,
    points: out,
    width,
    height,
    corners: out.length,
    center: [cx, cy],
    imgW: w, imgH: h,
    drawn: chosen ? chosen.drawn : 1,
    reason: ''
  };
}
