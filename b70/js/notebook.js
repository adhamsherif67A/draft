/* A notebook holds many sources and answers from all of them.
   One source = one thing the user added: a recording, a PDF, a slide deck,
   a text file, a photo of a drawing. Every source keeps its own segments,
   and every segment knows where it came from, so an answer can point at
   the page, the slide or the second it used.

   Segment shape (the same one the recorder and the file intake already make):
     { t0, t1, text, src }
   t0/t1 are seconds for audio and video, a page or slide number for
   documents, a line number for plain text. src is the human label for that
   place ("p. 4", "slide 12", "line 40"); it is optional because audio gets
   its label from t0. */

let seq = 0;
const nextId = (p) => p + '-' + (++seq).toString(36) + '-' + Date.now().toString(36).slice(-4);

export const KINDS = {
  recording: { label: 'RECORDING', unit: 'time' },
  audio: { label: 'AUDIO', unit: 'time' },
  video: { label: 'VIDEO', unit: 'time' },
  pdf: { label: 'PDF', unit: 'page' },
  slides: { label: 'SLIDES', unit: 'slide' },
  text: { label: 'NOTE', unit: 'line' },
  image: { label: 'DRAWING', unit: 'sheet' }
};

export function createNotebook(title) {
  return { id: nextId('nb'), title: title || 'Notebook', sources: [], created: Date.now() };
}

export function addSource(nb, src) {
  const kind = KINDS[src.kind] ? src.kind : 'text';
  const source = {
    id: src.id || nextId('src'),
    kind,
    title: src.title || 'Untitled source',
    meta: src.meta || {},
    segments: (src.segments || []).filter((s) => s && typeof s.text === 'string' && s.text.trim())
  };
  nb.sources.push(source);
  return source;
}

export function mmss(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

/* Where a hit came from, as it will be printed under an answer. */
export function cite(source, seg) {
  const kind = KINDS[source.kind] || KINDS.text;
  let ref = seg && seg.src ? String(seg.src) : '';
  if (!ref) {
    if (kind.unit === 'time') ref = mmss(seg ? seg.t0 : 0);
    else if (kind.unit === 'page') ref = 'p. ' + (Number(seg && seg.t0) || 1);
    else if (kind.unit === 'slide') ref = 'slide ' + (Number(seg && seg.t0) || 1);
    else if (kind.unit === 'line') ref = 'line ' + (Number(seg && seg.t0) || 1);
    else ref = 'sheet';
  }
  return {
    label: kind.label + ' · ' + ref,
    kind: source.kind,
    sourceId: source.id,
    sourceTitle: source.title,
    ref,
    at: seg ? seg.t0 : null
  };
}

const norm = (s) => (s || '').toLowerCase();

/* Search every source at once. A hit carries the source and the segment,
   so the caller can cite it without knowing where it came from. */
export function searchNotebook(nb, query, limit) {
  const terms = norm(query).split(/\s+/).filter((t) => t.length > 1);
  const hits = [];
  if (!terms.length) return hits;
  for (const source of nb.sources) {
    for (const seg of source.segments) {
      const text = norm(seg.text);
      let score = 0;
      for (const t of terms) if (text.includes(t)) score += 1;
      if (!score) continue;
      hits.push({ score: score / terms.length, source, seg, text: seg.text, citation: cite(source, seg) });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit || 8);
}

/* Units are load bearing. A number without a unit is not a number we can
   build from, and a silent conversion is worse than a refusal, so nothing
   here converts: it reports what is missing or inconsistent and the screen
   says so. */
const UNIT_ALIASES = {
  mm: 'mm', millimeter: 'mm', millimetre: 'mm', millimeters: 'mm', millimetres: 'mm',
  cm: 'cm', centimeter: 'cm', centimetre: 'cm', centimeters: 'cm', centimetres: 'cm',
  m: 'm', meter: 'm', metre: 'm', meters: 'm', metres: 'm',
  in: 'in', inch: 'in', inches: 'in', '"': 'in',
  deg: 'deg', degree: 'deg', degrees: 'deg', '°': 'deg'
};

export function readQuantity(text) {
  const m = String(text || '').match(/(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|inch|inches|millimet\w*|centimet\w*|deg|degrees?|°|")?/i);
  if (!m) return null;
  const unit = m[2] ? (UNIT_ALIASES[m[2].toLowerCase()] || UNIT_ALIASES[m[2]] || null) : null;
  return { value: Number(m[1]), unit, raw: m[0] };
}

/* Returns the problems worth telling the user about, not a conversion. */
export function unitProblems(values, want) {
  const out = [];
  const missing = values.filter((v) => v && v.unit === null);
  if (missing.length) out.push('no unit on ' + missing.map((v) => v.raw.trim()).join(', '));
  const units = [...new Set(values.filter((v) => v && v.unit).map((v) => v.unit))];
  if (units.length > 1) out.push('mixed units: ' + units.join(' and '));
  if (want && units.length === 1 && units[0] !== want) out.push('asked in ' + want + ', source says ' + units[0]);
  return out;
}
