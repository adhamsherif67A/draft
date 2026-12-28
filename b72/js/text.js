// Everything that turns a transcript into a book: cleaning, chapter splits, and
// the retrieval that answers questions from the lecture itself.

const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

export function norm(s) {
  return (s || '')
    .replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ة/g, 'ه')
    .toLowerCase();
}

const STOP = new Set(`
a an the and or but if then than that this these those of in on at to for from by with without into onto
is are was were be been being am do does did doing have has had having i you he she it we they me him her us them
my your his its our their as so such not no nor can could will would shall should may might must about above after
again against all any because before below between both down during each few further here how just more most other
over same some there through under until up very what when where which while who whom why s t just also very
يعني اه اة ايه ايه ده دي دا كده كدا احنا انا انت هو هي هم كل بعد قبل عشان علشان بس زي برضه كمان فيه فيها في
على عن من الى إلى اللي التي الذي اللي ان إن أن ما مش لا لم لن هو هي كان كانت يكون تكون حاجه حاجة زي
ايه ايه ازاي ليه ليش ممكن طيب خلاص تمام اوكي اوكيه يعني كمان هنا هناك دلوقتي الان
`.split(/\s+/).filter(Boolean));

function stem(w) {
  if (/[\u0600-\u06FF]/.test(w)) {
    // Arabic takes its article on the front of the word: الضغط and ضغط are the
    // same word for search. Nothing else is stripped, so nothing is guessed.
    if (w.length > 4 && w.startsWith('ال')) return w.slice(2);
    return w;
  }
  if (w.length < 4) return w;
  if (/(ss|us|is)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ches|shes|xes|ses)$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  if (/ing$/.test(w) && w.length > 5) return w.slice(0, -3);
  if (/ed$/.test(w) && w.length > 4) return w.slice(0, -2);
  return w;
}

/* Words that name the thing being asked about rather than anything inside it.
   "What does the lecture say about solar power" must not match a line just
   because that line contains the word "lecture". */
const GENERIC = new Set(('المحاضره محاضره محاضرة محاضرات lecture lectures الدرس الكورس').split(/\s+/).filter(Boolean));

export function tokens(s) {
  const t = norm(s).replace(/[^\p{L}\p{N}\s]/gu, ' ');
  return t.split(/\s+/).filter(w => w.length > 1 && !STOP.has(w) && !GENERIC.has(w)).map(stem);
}

/* ---------------- BM25 over transcript lines ---------------- */
export function index(segments) {
  const docs = segments.map(s => tokens(s.text));
  const df = new Map();
  docs.forEach(d => {
    new Set(d).forEach(w => df.set(w, (df.get(w) || 0) + 1));
  });
  const avgdl = docs.reduce((a, d) => a + d.length, 0) / Math.max(1, docs.length);
  return { docs, df, avgdl, N: docs.length };
}

export function search(idx, query, k = 3) {
  const q = tokens(query);
  if (!q.length) return [];
  const k1 = 1.35, b = 0.72;
  const scores = idx.docs.map((d, i) => {
    const tf = new Map();
    d.forEach(w => tf.set(w, (tf.get(w) || 0) + 1));
    let s = 0;
    for (const w of q) {
      const f = tf.get(w) || 0;
      if (!f) continue;
      const n = idx.df.get(w) || 0;
      const idf = Math.log(1 + (idx.N - n + 0.5) / (n + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.length / idx.avgdl)));
    }
    // small bonus when the query phrase appears verbatim
    if (d.join(' ').includes(q.join(' '))) s *= 1.6;
    return { i, s };
  }).filter(r => r.s > 0).sort((a, b2) => b2.s - a.s);
  return scores.slice(0, k);
}

/* ---------------- chapters ---------------- */
const CUE = /(^|[\s\u0600-\u06FF])(problem|problems|example|question|exercise|quiz|task|let'?s solve|solve|calculate|compute|find the|derive|مسألة|مسأله|مساله|مسائل|مثال|امثله|أمثلة|سؤال|سوال|تمرين|واجب|احسب|احسبو|اوجد|أوجد|حل|حلو|هحل|نحل)(?=$|[\s:：.,،\u0600-\u06FF])/i;

export function chapterize(segments) {
  const groups = [];
  let current = { kind: 'expl', lines: [] };
  segments.forEach((s, i) => {
    const isCue = CUE.test(s.text) && s.text.length > 8;
    if (isCue && current.lines.length) { groups.push(current); current = { kind: 'prob', lines: [] }; }
    else if (isCue && !current.lines.length && current.kind === 'expl' && i > 0) { groups.push(current); current = { kind: 'prob', lines: [] }; }
    current.lines.push(s);
  });
  if (current.lines.length) groups.push(current);

  const explanation = [];
  const problems = [];
  groups.forEach(g => {
    if (g.kind === 'expl') explanation.push(...g.lines);
    else problems.push(g.lines);
  });
  // nothing was flagged as a problem: keep the explanation whole rather than inventing one
  if (!problems.length && explanation.length) {
    const cut = Math.floor(explanation.length * 0.62);
    return { explanation, problems: [], rest: explanation.slice(cut) };
  }
  return { explanation, problems, rest: [] };
}

export function titleFrom(line) {
  const words = (line.text || '').replace(CUE, ' ').replace(/^[\s\-–—:.,]+/, '').trim().split(/\s+/);
  const t = words.slice(0, 9).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1) + (words.length > 9 ? '…' : '');
}

export function keywords(segments, n = 4) {
  const idx = index(segments);
  const counts = new Map();
  idx.docs.forEach(d => new Set(d).forEach(w => counts.set(w, (counts.get(w) || 0) + 1)));
  return [...counts.entries()]
    .filter(([w]) => w.length > 3)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, n).map(e => e[0]);
}

export function mmss(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(sec / 60), s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
