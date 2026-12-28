// Writing a saved sheet back out as a file.
//
// A sheet in the register keeps the outline it was traced from and the thickness
// it was given. That is the whole part, so the STL is built here from the saved
// outline rather than from whatever is on screen: the file you get from the
// register is the sheet, not a leftover of the last thing the tracer showed.

import * as THREE from 'three';
import { toSTL, verifyPart } from './geometry.js';
import { setExported } from './parts.js';

export function partGeometry(p) {
  const pts = (p && p.profile) || [];
  if (pts.length < 3) return null;
  const shape = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Number(p.T) || 1, bevelEnabled: false, curveSegments: 12, steps: 1
  });
  geo.center();
  return geo;
}

// Same check the tracer runs before it shows a part: closed, manifold, and the
// size it measures is the size the sheet says. A sheet that fails writes no file.
export function exportPart(p) {
  if (!p) return { ok: false, why: 'that sheet is not here any more' };
  const geo = partGeometry(p);
  if (!geo) return { ok: false, why: 'this sheet has no outline to export' };
  const check = verifyPart(geo, { L: p.L, H: p.H, T: p.T, n: 0, d: 0 }, 1.2);
  if (!check.ok) return { ok: false, why: check.problems[0] };
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  const blob = toSTL(geo);
  const name = fileName(p);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setExported(p.id, new Date().toISOString());
  return { ok: true, name, bytes: blob.size, tris: Math.round((blob.size - 84) / 50) };
}

function fileName(p) {
  const safe = String(p.name || 'part').replace(/[^\w\u0600-\u06FF .×-]+/g, '').replace(/\s+/g, '-').trim() || 'part';
  return `${safe}.stl`;
}
