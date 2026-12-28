// A part as a USDZ file, made here in the page: the zip Apple's AR Quick Look
// opens on an iPhone. No service, no key, no upload — the geometry that is on
// screen is the geometry in the file.
//
// USDZ is a plain zip whose entries are stored uncompressed and whose file data
// starts on a 64-byte boundary, so it is built by hand below rather than pulled
// in from a library. The mesh is one .usda text file beside it.
//
// Everything in here works on plain arrays, so it can be checked outside a
// browser: meshes in, bytes out.

const te = new TextEncoder();

/* ---------- crc32, the one part of zip that is not bookkeeping ---------- */
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---------- a zip with stored entries, data on 64-byte boundaries ---------- */
function zipStore(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  files.forEach((f) => {
    const name = te.encode(f.name);
    // the data of every entry starts on a 64-byte boundary of the file itself,
    // not of the entry: the padding goes in this header's extra field
    let extra = (64 - ((offset + 30 + name.length) % 64)) % 64;
    if (extra < 4) extra += 64;
    const crc = crc32(f.data);
    const lh = new Uint8Array(30 + name.length + extra);
    const dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 10, true);          // version needed to extract
    dv.setUint16(6, 0, true);           // flags
    dv.setUint16(8, 0, true);           // method: stored
    dv.setUint16(10, 0, true);          // time
    dv.setUint16(12, 0x21, true);       // date: 1980-01-01
    dv.setUint32(14, crc, true);
    dv.setUint32(18, f.data.length, true);
    dv.setUint32(22, f.data.length, true);
    dv.setUint16(26, name.length, true);
    dv.setUint16(28, extra, true);
    lh.set(name, 30);
    if (extra >= 4) {
      dv.setUint16(30 + name.length, 0x0000, true);
      dv.setUint16(32 + name.length, extra - 4, true);
    }
    chunks.push(lh, f.data);

    const ch = new Uint8Array(46 + name.length + extra);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 10, true);          // version made by
    cv.setUint16(6, 10, true);          // version needed
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    if (extra >= 4) {
      cv.setUint16(46 + name.length, 0x0000, true);
      cv.setUint16(48 + name.length, extra - 4, true);
    }
    central.push(ch);
    offset += lh.length + f.data.length;
  });

  const cdStart = offset;
  let cdSize = 0;
  central.forEach((c) => { cdSize += c.length; });
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const total = cdStart + cdSize + end.length;
  const out = new Uint8Array(total);
  let at = 0;
  chunks.forEach((c) => { out.set(c, at); at += c.length; });
  central.forEach((c) => { out.set(c, at); at += c.length; });
  out.set(end, at);
  return out;
}

/* ---------- the mesh as .usda text ---------- */
const f6 = (n) => {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
};

// meshes: [{ positions: Float32Array (x,y,z...), index: Uint32Array|null }]
// in the part's own millimetres. The part comes out standing on y = 0 and
// centred over the origin, the way it stands on the desk.
export function usdaForMeshes(meshes, opts = {}) {
  const color = opts.color || [0.86, 0.83, 0.77];
  const tris = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  meshes.forEach((m) => {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i] < minX) minX = p[i];
      if (p[i + 1] < minY) minY = p[i + 1];
      if (p[i + 2] < minZ) minZ = p[i + 2];
      if (p[i] > maxX) maxX = p[i];
      if (p[i + 1] > maxY) maxY = p[i + 1];
      if (p[i + 2] > maxZ) maxZ = p[i + 2];
    }
  });
  const ox = -(minX + maxX) / 2000;      // millimetres to metres, then centred
  const oy = -minY / 1000;
  const oz = -(minZ + maxZ) / 2000;

  const pts = [];
  const counts = [];
  const idx = [];
  let base = 0;
  meshes.forEach((m) => {
    const p = m.positions;
    const n = p.length / 3;
    for (let i = 0; i < n; i++) {
      pts.push('(' + f6(p[i * 3] / 1000 + ox) + ', ' + f6(p[i * 3 + 1] / 1000 + oy) + ', ' + f6(p[i * 3 + 2] / 1000 + oz) + ')');
    }
    const ix = m.index;
    if (ix) {
      for (let i = 0; i < ix.length; i += 3) {
        counts.push(3);
        idx.push(base + ix[i], base + ix[i + 1], base + ix[i + 2]);
      }
    } else {
      for (let i = 0; i < n; i += 3) {
        counts.push(3);
        idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
    base += n;
    tris.push(n);
  });

  // two corners of the box, as two float3 tuples: USD wants the comma between them
  const c0 = '(' + f6(minX / 1000 + ox) + ', ' + f6(0) + ', ' + f6(minZ / 1000 + oz) + ')';
  const c1 = '(' + f6(maxX / 1000 + ox) + ', ' + f6((maxY - minY) / 1000) + ', ' + f6(maxZ / 1000 + oz) + ')';
  const extent = c0 + ', ' + c1;

  const text = `#usda 1.0
(
    defaultPrim = "Part"
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "Part" (
    kind = "component"
)
{
    def Mesh "part"
    {
        uniform bool doubleSided = 1
        uniform token subdivisionScheme = "none"
        uniform token orientation = "rightHanded"
        float3[] extent = [${extent}]
        int[] faceVertexCounts = [${counts.join(', ')}]
        int[] faceVertexIndices = [${idx.join(', ')}]
        point3f[] points = [${pts.join(', ')}]
        color3f[] primvars:displayColor = [(${f6(color[0])}, ${f6(color[1])}, ${f6(color[2])})]
    }
}
`;
  return text;
}

export function usdzBlob(meshes, opts = {}) {
  const usda = usdaForMeshes(meshes, opts);
  const name = (opts.name || 'part') + '.usda';
  const bytes = zipStore([{ name, data: te.encode(usda) }]);
  return new Blob([bytes], { type: 'model/vnd.usdz+zip' });
}

export const usdzBytes = (meshes, opts = {}) =>
  zipStore([{ name: (opts.name || 'part') + '.usda', data: te.encode(usdaForMeshes(meshes, opts)) }]);
