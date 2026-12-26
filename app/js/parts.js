// Saved parts. A part is what the drawing tool built: its outline, its size, and
// when it was made. Kept in the browser so it survives a reload and a new session
// without a server. The thumbnail is drawn from the same points that make the STL,
// so a part in the history cannot drift from the part that was built.

const KEY = 'draft.parts';
const LIMIT = 60;

export function parts() {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(all) ? all : [];
  } catch (e) { return []; }
}

function write(all) {
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, LIMIT))); } catch (e) {}
}

export function savePart(spec) {
  if (!spec || !spec.profile || spec.profile.length < 3) return null;
  const all = parts();
  const now = new Date();
  const iso = now.toISOString();
  const name = defaultName(spec);
  // Same part again (same outline and size) updates the existing entry instead of
  // filling the history with duplicates of one sketch.
  const key = signature(spec);
  // The same drawing traced again gives almost the same size: treat that as the
  // same part and update it, so a fix to the reader cleans the history instead
  // of leaving the old, wrong outline sitting next to the new one.
  const near = all.find(p => {
    if (!p.L || !p.H) return false;
    const dl = Math.abs(p.L - spec.L) / Math.max(1, p.L);
    const dh = Math.abs(p.H - spec.H) / Math.max(1, p.H);
    return dl < 0.05 && dh < 0.08;
  });
  const existing = all.find(p => signature(p) === key) || near;
  if (existing) {
    existing.at = iso;
    existing.L = spec.L; existing.H = spec.H; existing.T = spec.T;
    existing.profile = spec.profile;
    if (spec.check) existing.check = spec.check;
    if (spec.exported) existing.exported = spec.exported;
    write(all);
    return existing;
  }
  const rec = {
    id: 'part-' + now.getTime(),
    name,
    at: iso,
    date: iso.slice(0, 10),
    L: spec.L, H: spec.H, T: spec.T,
    unit: spec.unit || 'mm',
    shape: 'profile',
    profile: spec.profile,
    check: spec.check || null,
    exported: spec.exported || null
  };
  all.unshift(rec);
  write(all);
  return rec;
}

export function renamePart(id, name) {
  const all = parts();
  const p = all.find(x => x.id === id);
  if (!p) return;
  p.name = (name || '').trim().slice(0, 60) || defaultName(p);
  write(all);
}

export function setExported(id, iso) {
  const all = parts();
  const p = all.find(x => x.id === id);
  if (!p) return;
  p.exported = iso || new Date().toISOString();
  write(all);
}

export function removePart(id) {
  write(parts().filter(p => p.id !== id));
}

export function signature(p) {
  const pts = (p.profile || []).map(q => `${Math.round(q[0])},${Math.round(q[1])}`).join(' ');
  return `${p.L}x${p.H}x${p.T}|${pts}`;
}

export function defaultName(spec) {
  const kind = describeShape(spec.profile || []);
  return `${kind} ${Math.round(spec.L)}×${Math.round(spec.H)}`;
}

// A plain word for the outline, so a new part has a name before he gives it one.
function describeShape(pts) {
  if (!pts.length) return 'Part';
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  const n = pts.length;
  if (n <= 4) return w / h > 2.2 ? 'Strip' : 'Plate';
  if (n === 8) return 'Stepped plate';
  return 'Bracket';
}

export function rangeLabel(list) {
  if (!list.length) return 'Nothing yet';
  const dates = list.map(p => p.date).filter(Boolean).sort();
  if (!dates.length) return 'Nothing yet';
  const fmt = (d) => {
    const dt = new Date(d + 'T00:00:00');
    return isNaN(dt) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };
  const a = fmt(dates[0]), b = fmt(dates[dates.length - 1]);
  return a === b ? a : `${a} – ${b}`;
}
