// The lecture's own vocabulary, used to put an English term back where the
// recogniser wrote it in Arabic letters.
//
// Why this exists: Whisper is asked to transcribe in the lecture's language, and
// that setting constrains the decoder to Arabic output tokens. A term spoken in
// English inside an Arabic sentence therefore comes back transliterated
// («ريليف فالف» for "relief valve"), which reads as a different word and cannot
// be found by search. The term itself is already in the lecture's vocabulary, so
// the transcript is matched against that vocabulary by sound, and only an
// unambiguous match is written back. A guess is never written: a wrong word is
// worse than an odd one.

const AR2L = {
  'ا': 'a', 'أ': 'a', 'إ': 'a', 'آ': 'a', 'ٱ': 'a', 'ب': 'b', 'ت': 't', 'ث': 't',
  'ج': 'g', 'ح': 'h', 'خ': 'k', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 'z', 'س': 's',
  'ش': 'x', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '', 'غ': 'g', 'ف': 'f',
  'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'ة': 'h', 'و': 'w',
  'ي': 'y', 'ى': 'a', 'ء': '', 'ئ': 'y', 'ؤ': 'w', 'پ': 'b', 'ڤ': 'f', 'چ': 'g',
  'گ': 'g', 'ژ': 'z'
};

const ARABIC = /[\u0600-\u06FF]/;

/* A consonant skeleton: what a word sounds like once its vowels are gone and a
   doubled letter is counted once. «سستم» and "system" both come out "stm". */
function skeleton(word) {
  let w = String(word || '').toLowerCase().trim();
  // Only a real article comes off, never the start of a word that happens to
  // look like one: «فالف» is valve, not «فال» plus a letter.
  if (ARABIC.test(w) && w.length >= 5) w = w.replace(/^(وال|بال|كال|فال|لل|ال)/, '');
  let latin = '';
  for (const ch of w) latin += (AR2L[ch] !== undefined ? AR2L[ch] : ch);
  // Arabic writes an English v as ف and a p as ب, so the two are one sound here.
  latin = latin.replace(/[^a-z]/g, '').replace(/v/g, 'f').replace(/p/g, 'b').replace(/c/g, 'k');
  let out = '';
  for (const ch of latin) {
    if ('aeiouyw'.includes(ch)) continue;
    if (out[out.length - 1] === ch) continue;
    out += ch;
  }
  return out;
}

function distance(a, b) {
  if (a === b) return 0;
  if (!a.length || !b.length) return 1;
  const m = a.length, n = b.length;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n] / Math.max(m, n);
}

/* The English terms a lecture carries: the Latin runs in its own lines, plus the
   multi-word technical terms the app ships for the subjects it is used on. The
   shipped list is deliberately short and specific: a common short word is what
   makes a matcher write the wrong term into a sentence. */
const GLOSSARY = [
  'relief valve', 'pressure control', 'hydraulic circuit', 'flow rate', 'proportional valve',
  'hydraulic system', 'autonomous system', 'boundary gateway protocol',
  'anti aliasing filter', 'sampling theorem', 'transfer function',
  'BGP', 'TCP', 'UDP', 'HTTP', 'API', 'CPU', 'GPU', 'ROV', 'PID', 'PLC', 'CAD'
];

export function termsFrom(lines) {
  const out = new Set();
  for (const l of lines || []) {
    const t = typeof l === 'string' ? l : (l && l.text) || '';
    const runs = t.match(/[A-Za-z][A-Za-z0-9+#.\/-]*(?:[ ][A-Za-z][A-Za-z0-9+#.\/-]*){0,2}/g) || [];
    for (const r of runs) {
      const term = r.trim();
      if (term.length > 2) out.add(term);
    }
  }
  for (const g of GLOSSARY) out.add(g);
  return Array.from(out);
}

/* Put the term back. Each word of a term has to sound like the Arabic word in
   that position, the first consonant has to agree, and the position has to fit
   exactly one term. Anything else is left exactly as it was decoded. */
export function repairTerms(text, terms) {
  const src = String(text || '');
  const list = (terms || []).filter(t => t && t.length > 1);
  if (!list.length) return { text: src, hits: [] };
  const targets = [];
  for (const t of list) {
    const words = t.trim().split(/\s+/).map(skeleton);
    if (words.some(w => w.length < 2)) continue;
    if (words.join('').length < 3) continue;
    targets.push({ term: t.trim(), words });
  }
  targets.sort((a, b) => b.words.length - a.words.length);
  if (!targets.length) return { text: src, hits: [] };

  const tokens = src.split(/(\s+)/);
  const pos = [];
  tokens.forEach((tok, i) => { if (/\S/.test(tok)) pos.push(i); });
  const hits = [];

  const fits = (tok, key) => {
    if (/[A-Za-z]/.test(tok)) return false;      // already Latin: leave it alone
    const k = skeleton(tok);
    if (k.length < 2) return false;
    if (k[0] !== key[0]) return false;
    const limit = key.length <= 3 ? 0.34 : 0.28;
    return distance(k, key) <= limit;
  };

  let i = 0;
  while (i < pos.length) {
    const found = [];
    for (const t of targets) {
      if (i + t.words.length > pos.length) continue;
      let ok = true;
      for (let k = 0; k < t.words.length; k++) {
        if (!fits(tokens[pos[i + k]], t.words[k])) { ok = false; break; }
      }
      if (ok) found.push(t);
    }
    if (found.length === 1) {
      const t = found[0];
      const first = pos[i];
      const last = pos[i + t.words.length - 1];
      hits.push({ from: tokens.slice(first, last + 1).join('').replace(/\s+/g, ' '), to: t.term });
      tokens[first] = t.term;
      for (let k = i + 1; k < i + t.words.length; k++) tokens[pos[k]] = '';
      i += t.words.length;
      continue;
    }
    i += 1;
  }
  return { text: tokens.join('').replace(/[ \t]{2,}/g, ' ').replace(/ ,/g, ',').trim(), hits };
}
