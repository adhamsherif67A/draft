// OpenSCAD in the page. The CAD model writes OpenSCAD; this turns that text into
// triangles, and the checker decides whether those triangles are a part.
// openscad-wasm is GPL-2.0; see LICENSE. The app as a whole is GPL-3.0.
import * as THREE from '../vendor/three.module.min.js';
import { verifyPart } from './geometry.js';

let api = null;

// An OpenSCAD instance runs main once, so every build gets its own; the wasm
// itself is fetched and compiled by the browser once and then reused from cache.
async function getApi() {
  const mod = await import('../vendor/openscad/openscad.js');
  api = await mod.createOpenSCAD();
  return api;
}

// OpenSCAD writes binary STL: 80-byte header, a triangle count, then 50 bytes
// per triangle. Text STL is handled too, in case a build emits it.
export function stlToGeometry(stl) {
  const pos = [];
  if (stl && stl.buffer && typeof stl !== 'string') {
    const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const n = dv.getUint32(80, true);
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50;
      if (o + 48 > stl.byteLength) break;
      for (let v = 0; v < 3; v++) {
        const b = o + 12 + v * 12;
        pos.push(dv.getFloat32(b, true), dv.getFloat32(b + 4, true), dv.getFloat32(b + 8, true));
      }
    }
  } else {
    const text = String(stl || '');
    const re = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
    let m;
    while ((m = re.exec(text))) pos.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
  }
  if (pos.length < 9) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeBoundingBox();
  return g;
}

/**
 * Compile OpenSCAD source and check the result.
 * Returns { ok, geometry, size, problems, ms } - ok is false with a reason
 * whenever the code does not produce a solid part of the size asked for.
 */
export async function buildFromScad(code, asked = {}) {
  const t0 = performance.now();
  let stl = '';
  try {
    const a = await getApi();
    stl = await a.renderToStl(code);
  } catch (e) {
    // a compile that throws can leave the wasm instance unusable, so drop it
    // and let the next attempt build a fresh one
    api = null;
    const why = (e && e.message) ? e.message : 'OpenSCAD could not parse it';
    return { ok: false, problems: ['the code did not compile: ' + why], ms: Math.round(performance.now() - t0) };
  }
  const ms = Math.round(performance.now() - t0);
  const geo = stlToGeometry(stl);
  if (!geo) return { ok: false, problems: ['the code compiled but produced nothing solid'], ms };
  // OpenSCAD builds z up; the drawing tool and the checker stand the part up on
  // y, so turn it once here and both halves agree on which axis is which.
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  const check = verifyPart(geo, asked, 1);
  return { ok: check.ok, geometry: geo, size: check.size, problems: check.problems, volume: check.volume, ms };
}
