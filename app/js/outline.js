// Turning a photographed hand drawing into a real profile.
//
// The shape of a part is the region enclosed by the pen line. So: find the ink,
// close the small gaps a pen leaves, flood the outside, and whatever the outside
// cannot reach is the part. Then trace that boundary, straighten it, and hand
// back a polygon in image pixels (y up). Scale comes later, from real numbers.

const MAX_SIDE = 560;

function blur(src, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += src[yy * w + xx]; n++;
        }
      }
      out[y * w + x] = (sum / n) | 0;
    }
  }
  return out;
}

function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

function dilate(src, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!src[i]) continue;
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

// Keep the pieces of "not outside" that are worth calling a part.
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

// Moore-neighbour boundary trace of one blob.
function traceBoundary(shape, w, h, comp) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && shape[y * w + x];
  let sx = comp.seed % w, sy = (comp.seed - sx) / w;
  // start from the topmost row of the blob
  for (let y = comp.minY; y <= comp.maxY && sy === (comp.seed - sx) / w; y++) {
    for (let x = comp.minX; x <= comp.maxX; x++) {
      if (inside(x, y)) { sx = x; sy = y; y = comp.maxY + 1; break; }
    }
  }
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const pts = [];
  let cx = sx, cy = sy, dir = 6;
  for (let step = 0; step < w * h * 2; step++) {
    pts.push([cx, cy]);
    let found = false;
    for (let k = 0; k < 8; k++) {
      const d = (dir + 6 + k) % 8; // start from the pixel we came from, going clockwise
      const nx = cx + dirs[d][0], ny = cy + dirs[d][1];
      if (inside(nx, ny)) { cx = nx; cy = ny; dir = d; found = true; break; }
    }
    if (!found) break;
    if (cx === sx && cy === sy && pts.length > 8) break;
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

// A hand drawing is meant to be square: pull near-axis edges onto the axis.
function straighten(pts) {
  if (pts.length < 4) return pts;
  const edges = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    const ratio = horiz ? Math.abs(dy) / Math.abs(dx) : Math.abs(dx) / Math.abs(dy);
    const axis = ratio < 0.30 ? (horiz ? 'h' : 'v') : 'f';
    edges.push({ axis, a, b });
  }
  if (edges.length < 3) return pts;
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i], f = edges[(i + 1) % edges.length];
    if (e.axis === 'h' && f.axis === 'v') out.push([f.a[0], e.a[1]]);
    else if (e.axis === 'v' && f.axis === 'h') out.push([e.a[0], f.a[1]]);
    else if (e.axis === 'f' || f.axis === 'f') out.push(e.b);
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

function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/**
 * Read the profile out of a photo.
 * Returns { points, width, height, corners, note } in image pixels, y up, or null.
 */
export function traceProfile(img) {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return null;
  const s = Math.min(1, MAX_SIDE / Math.max(nw, nh));
  const w = Math.max(60, Math.round(nw * s));
  const h = Math.max(60, Math.round(nh * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  let data;
  try { data = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }

  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) | 0;
  }
  const soft = blur(gray, w, h);
  const thr = otsu(soft);
  let ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = soft[i] < thr - 6 ? 1 : 0;
  ink = dilate(ink, w, h, 1);

  const outside = floodOutside(ink, w, h);
  const shape = new Uint8Array(w * h);
  for (let i = 0; i < shape.length; i++) shape[i] = outside[i] ? 0 : 1;

  const comps = components(shape, w, h);
  if (!comps.length) return null;
  const total = w * h;
  // The paper itself can be enclosed by its own shadow. If the biggest region is
  // nearly the whole frame, the part is the next one down.
  let pick = comps[0];
  if (pick.area > total * 0.62) {
    const alt = comps.find(cp => cp.area > total * 0.02 && cp.area < total * 0.62);
    if (alt) pick = alt;
  }
  if (pick.area < total * 0.004) return null;

  let pts = traceBoundary(shape, w, h, pick);
  if (pts.length < 12) return null;
  const per = pts.length;
  pts = rdp(pts, Math.max(2, per * 0.012));
  pts = straighten(pts);
  if (pts.length < 3) return null;

  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const width = maxX - minX, height = maxY - minY;
  if (width < 8 || height < 8) return null;

  // centre it, flip y so the model is not upside down
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const out = pts.map(([x, y]) => [x - cx, cy - y]);
  if (polygonArea(out) < 0) out.reverse();

  return { points: out, width, height, corners: out.length };
}
