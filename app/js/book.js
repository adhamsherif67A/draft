import { chapterize, index, search, titleFrom, keywords, mmss, tokens } from './text.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let current = null;
let idx = null;

export function mountBook(lec) {
  current = lec;
  const segs = lec.segments.filter(s => s.text && s.text.trim().length > 1);
  idx = index(segs);

  const course = lec.course || 'Lecture';
  const code = lec.code || '';
  const tag = [course, code].filter(Boolean).join(' · ');
  const dateStr = fmtDate(lec.date);
  const secs = Number(lec.duration);
  const mins = Number.isFinite(secs) && secs > 0 ? Math.max(1, Math.round(secs / 60)) : null;

  $('#bc-title').textContent = lec.title || 'Lecture';
  $('#bc-sub').textContent = 'Kept as a book.';
  $('#bc-course').textContent = tag;
  $('#bc-date').textContent = dateStr;
  $('#bc-spine').textContent = course;
  $('#book-hdr-label').textContent = tag;

  const runL = tag || 'Lecture';
  $('#run-left').textContent = runL;
  $('#run-left2').textContent = (lec.title || 'Lecture');
  $('#run-right2').textContent = 'Problems';
  $('#run-right').textContent = 'Problems · ' + (code || course);
  $('#run-ask').textContent = 'Ask · ' + (code || course);
  $('#rail-mark').textContent = 'Fall 2026';
  $('#rail-meta').innerHTML = `Recorded · ${mins ? mins + ' min' : 'length unknown'}<br>${esc(tag)}<br>${esc(dateStr)}`;

  const { explanation, problems, rest } = chapterize(segs);

  // The chapter title is the lecture's own name. The opening line stays in the
  // body, where it belongs: slicing it into the headline left "…hydraulic
  // syst…" at the top of the main page, which reads as a failed render.
  $('#expl-title').textContent = String(lec.title || 'Lecture').replace(/[.:]$/, '');
  let leftLines = explanation.length ? explanation : rest;
  let spill = [];
  if (!problems.length && leftLines.length > 4) {
    const cut = Math.ceil(leftLines.length * 0.58);
    spill = leftLines.slice(cut);
    leftLines = leftLines.slice(0, cut);
  }
  $('#expl-body').innerHTML = paragraphs(leftLines)
    || '<p class="empty">Nothing was captured for this page.</p>';

  $('#prob-title').textContent = problems.length ? 'Problems' : 'Continued';
  if (problems.length) {
    $('#prob-body').innerHTML = problems.map((lines, i) => `
      <div class="problem">
        <div class="stamp">Problem ${i + 1}</div>
        <h4>${isoText(String(lines[0].text || '').replace(/^(مسألة|مساله|problem)\s*[:：]?\s*/i, '').trim())}</h4>
        ${paragraphs(lines.slice(1).length ? lines.slice(1) : lines)}
      </div>`).join('');
  } else {
    $('#prob-body').innerHTML = paragraphs(spill) +
      (spill.length ? '' : '<p class="empty">No problems were called out in this lecture. Say “problem” or “مسألة” while recording and they are set apart here.</p>');
  }

  $('#pg-left').textContent = '42';
  $('#pg-right').textContent = '43';
  $('#page-ask').style.display = 'none';
  $('#page-prob').classList.remove('hide-sm');
  $('#page-expl').classList.remove('hide-sm');

  const kw = keywords(segs, 3);
  const chips = [
    'المحاضرة دي عن ايه؟',
    'اهم حاجة اتقالت ايه؟',
    ...kw.slice(0, 2).map(k => 'قال ايه عن «' + esc(k) + '»؟')
  ];
  // the ask tab is a chat now; these two only exist if the old markup does
  const sug = $('#ask-suggest'); if (sug) sug.innerHTML = chips.map(q => `<button type="button">${q}</button>`).join('');
  const oldLog = $('#ask-log'); if (oldLog) oldLog.innerHTML = '';
  return { lec, segs };
}

/* A Latin term and a number with its unit are one piece: "relief valve" must not
   break in half across a line, and "150 bar" must not swap places with the
   Arabic around it. Each run is isolated left-to-right inside the right-to-left
   paragraph, which is what stops the number jumping in front of its own word. */
const LTR_RUN = /([A-Za-z][A-Za-z0-9.\/%+\-]*(?:[ ][A-Za-z0-9][A-Za-z0-9.\/%+\-]*)*|\d+(?:[.,]\d+)?(?:[ ][A-Za-z][A-Za-z0-9.\/%+\-]*)?)/g;

/* Speech writes maths as words: "F equals m a", "pressure equals load divided by
   area", "delta p times the area". Set that as notation instead of echoing it.
   No library and no network: the substitution is local, and only a stretch that
   already carries a spoken operator becomes a formula. */
const SPOKEN_MATH = [
  [/\s+is equal to\b/gi, ' ='], [/\s+equals?\b/gi, ' ='], [/\s+equal to\b/gi, ' ='],
  [/\s+multiplied by\b/gi, ' ×'], [/\s+times\b/gi, ' ×'],
  [/\s+divided by\b/gi, ' ÷'], [/\s+square root of\b/gi, ' √'],
  [/\s+plus\b/gi, ' +'], [/\s+minus\b/gi, ' −'],
  [/\s+squared\b/gi, '²'], [/\s+cubed\b/gi, '³'],
  [/\s+delta\s+/gi, ' Δ'], [/\s+pi\b/gi, ' π'], [/\s+theta\b/gi, ' θ'],
  [/\s+rho\b/gi, ' ρ'], [/\s+mu\b/gi, ' μ'], [/\s+lambda\b/gi, ' λ'],
  [/\s+gamma\b/gi, ' γ'], [/\s+sigma\b/gi, ' σ'], [/\s+omega\b/gi, ' ω'],
  [/\s+alpha\b/gi, ' α'], [/\s+beta\b/gi, ' β'],
  [/\s+يساوي\b/g, ' ='], [/\s+مضروب في\b/g, ' ×'], [/\s+مقسوم على\b/g, ' ÷'],
  [/\s+زائد\b/g, ' +'], [/\s+ناقص\b/g, ' −']
];
const MATH_RUN = /[A-Za-z0-9Δ=×÷+−/·√()²³.,%]+(?:[ ][A-Za-z0-9Δ=×÷+−/·√()²³.,%]+)*/g;
const MATH_SYM = /[=×÷+−√²³Δ]/;

function markMath(text) {
  let s = String(text || '');
  let seen = false;
  for (const [re, sym] of SPOKEN_MATH) { if (re.test(s)) { s = s.replace(re, sym); seen = true; } }
  if (!seen) return s;
  return s.replace(MATH_RUN, (run) => {
    if (!MATH_SYM.test(run)) return run;
    const core = run.trim();
    if (core.length < 3) return run;
    // the operator keeps its neighbours: "flow" must not end a line away from "="
    const glued = core.replace(/([A-Za-z0-9)²³Δπθρμλγσωαβ])\s*([=÷+−×])\s*/g, '$1\u00A0$2\u00A0');
    // a short formula stays on one line; a long one may still break
    return (glued.length <= 34 ? '\u0001\u0003' : '\u0001\u0004') + glued + '\u0002';
  });
}

export function isoText(text) {
  return markMath(text).split(LTR_RUN)
    .map((part, i) => {
      if (!(i % 2)) return esc(part);
      // A term or a number stays one piece. A whole English sentence is not a
      // term: holding it on one line ran it off the page, so long runs wrap.
      const long = part.length > 32 || part.split(' ').length > 4;
      return '<bdi dir="ltr" style="unicode-bidi:isolate' + (long ? '' : ';white-space:nowrap') + '">' + esc(part) + '</bdi>';
    })
    .join('')
    .replace(/\u0001\u0003/g, '<span class="math math-s" dir="ltr">')
    .replace(/\u0001\u0004/g, '<span class="math" dir="ltr">')
    .replace(/\u0002/g, '</span>');
}

function paragraphs(lines) {
  if (!lines || !lines.length) return '';
  const out = [];
  for (let i = 0; i < lines.length; i += 3) {
    const chunk = lines.slice(i, i + 3).map(l => l.text.trim()).join(' ');
    if (chunk) out.push('<p dir="auto">' + isoText(chunk) + '</p>');
  }
  return out.join('');
}

function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* Retrieval alone: the lines this lecture answers with, no model involved.
   The demo asks this way so its answer is the same on every machine. */
export function askLecture(q) {
  if (!idx) return { q, none: true, lines: [] };
  const segs = current.segments.filter(s => s.text && s.text.trim().length > 1);
  const hits = search(idx, q, 3);
  // Nothing close enough in this lecture: say so without waking the model, so
  // it can never fill the gap with something the lecture did not say.
  if (!hits.length || hits[0].s < 0.45) {
    return { q, none: true, best: hits[0] ? segs[hits[0].i] : null, lines: [] };
  }
  const top = hits.filter(h => h.s >= hits[0].s * 0.45).slice(0, 2).map(h => segs[h.i]);
  return { q, lines: top };
}

/* The lines the chat is allowed to use: the ones closest to the question, plus
   the opening of the lecture so a summary has something to work with. */
export function contextLines(q, k = 8) {
  if (!idx) return [];
  const segs = current.segments.filter(s => s.text && s.text.trim().length > 1);
  const hits = search(idx, q, k).filter(h => h.s > 0.1).map(h => segs[h.i]);
  const out = [];
  const seen = new Set();
  for (const l of hits.concat(segs.slice(0, 3))) {
    const t = l.text.trim();
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ text: t, at: l.src || mmss(l.t0) });
    if (out.length >= k) break;
  }
  return out;
}

/* A request to make something (an exam, a set of questions, a summary) is an
   instruction, not a question about the content: it has to be answered by
   producing the thing, never by saying the lecture does not cover it. */
const ASK_INSTRUCTION = /(اعمل|اعملي|اعملى|اعملوا|حضر|حضّر|حضري|حضّري|جهز|جهّز|جهزي|لخص|لخّص|لخصلي|لخّصلي|اكتب|اكتبي|اقترح|امتحن|امتحني|اسالني|اسألني|حوصل|حوصّل|رتب|نظم|\b(make|create|generate|give me|write|summari[sz]e|summarise|list|prepare|build|draft|compose|quiz|exam|test me|ask me)\b)/i;

export function isInstruction(q) {
  const s = String(q || '');
  // "اعمل ايه لو ..." is a question about what to do, not a request to build.
  if (/(اعمل|اعملي)\s*(ايه|إيه)/.test(s)) return false;
  return ASK_INSTRUCTION.test(s);
}

/* The lines the chat may use. A lecture is short, so the whole of it goes to the
   model: retrieval then cannot hide the line that answers the question, and an
   Arabic question about an English term still reaches the line that says it.
   Only a lecture too long to send falls back to the closest lines. */
export function lectureContext(q, cap = 600) {
  if (!idx) return [];
  const segs = current.segments.filter(s => s.text && s.text.trim().length > 1);
  const pack = (arr) => {
    const out = [];
    const seen = new Set();
    let chars = 0;
    for (const l of arr) {
      const t = (l.text || '').trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      chars += t.length;
      if (chars > 14000) break;
      out.push({ text: t, at: l.src || mmss(l.t0) });
      if (out.length >= cap) break;
    }
    return out;
  };
  if (segs.length <= cap) return pack(segs);
  const hits = search(idx, q, cap).filter(h => h.s > 0.1).map(h => segs[h.i]);
  return pack(hits.concat(segs.slice(0, 6)));
}

/* Blank the most specific term in a line: the English term if there is one,
   otherwise the longest Arabic word. The answer is that term, so the answer is
   exactly what the lecture said, never a guess. */
function cloze(text) {
  const s = String(text || '');
  const m = s.match(/[A-Za-z][A-Za-z0-9.\/%+\- ]{2,}/);
  let term = m ? m[0].trim() : '';
  if (!term || term.length < 3) {
    const words = s.match(/[\u0600-\u06FF]{4,}/g) || [];
    term = words.slice().sort((a, b) => b.length - a.length)[0] || '';
  }
  if (!term || term.length < 3) return null;
  const i = s.indexOf(term);
  if (i < 0) return null;
  return { q: (s.slice(0, i) + '……' + s.slice(i + term.length)).replace(/\s+/g, ' ').trim(), a: term, line: s.trim() };
}

/* The answer when no model is reachable: built out of the lecture's own lines,
   so it can be dull but it cannot be wrong. */
export function buildFromLecture(q, lines, opts) {
  const o = opts || {};
  const en = !!o.en;
  const pool = (lines || []).filter(l => l && l.text && l.text.trim().length > 12);
  const wantExam = /(امتحان|امتحن|اسئلة|أسئلة|اسألني|أسالني|سؤال|كويز|quiz|exam|questions?|test)/i.test(String(q || ''));
  const wantSum = /(لخص|لخّص|تلخيص|ملخص|summary|summari[sz]e|خلاصة)/i.test(String(q || ''));
  if (wantExam) {
    const picks = [];
    for (const l of pool) {
      const c = cloze(l.text);
      if (c) picks.push({ ...c, at: l.at });
      if (picks.length >= 5) break;
    }
    if (picks.length >= 3) {
      const text = picks.map((p, i) => {
        const qn = (en ? 'Q' : 'س') + (i + 1) + ': ';
        const an = (en ? 'A' : 'ج') + (i + 1) + ': ';
        if (i % 2 === 0) {
          return qn + (en ? 'What did the lecture say about "' : 'ايه اللي المحاضرة قالته عن «') + p.a +
            (en ? '"?' : '»؟') + '\n' + an + p.line;
        }
        return qn + (en ? 'Fill the gap: ' : 'كمّل: ') + p.q + '\n' + an + p.a;
      }).join('\n');
      return { text, line: { text: picks[0].line, at: picks[0].at } };
    }
  }
  if (wantSum && pool.length) {
    const n = pool.length;
    const picks = [pool[0], pool[Math.floor(n / 2)], pool[n - 1]].filter((x, i, arr) => arr.indexOf(x) === i);
    return { text: picks.map(p => p.text.trim()).join(' '), line: { text: picks[0].text.trim(), at: picks[0].at } };
  }
  // "What is this lecture about?" carries no content words of its own: the
  // answer is the lecture's opening and its closing line.
  if (!tokens(q).length && pool.length) {
    const picks = [pool[0], pool[pool.length - 1]].filter((x, i, arr) => arr.indexOf(x) === i);
    return { text: picks.map(p => p.text.trim()).join(' '), line: { text: picks[0].text.trim(), at: picks[0].at } };
  }
  const found = askLecture(q);
  if (!found.none && found.lines.length) {
    const first = found.lines[0];
    return {
      text: found.lines.map(l => l.text.trim()).join(' '),
      line: { text: first.text.trim(), at: first.src || mmss(first.t0) }
    };
  }
  if (o.instruction && pool.length) {
    const last = pool[pool.length - 1];
    return { text: last.text.trim(), line: { text: last.text.trim(), at: last.at } };
  }
  return { text: en ? 'This lecture doesn\'t cover that.' : 'المحاضرة مش بتتكلم عن ده.', line: null };
}

export function localAnswer(q, lines, opts) {
  return buildFromLecture(q, lines, opts);
}

export async function ask(q, onPct) {
  if (!idx) return null;
  const found = askLecture(q);
  if (found.none) return found;
  const top = found.lines;
  try {
    // loaded on demand, so a model that cannot start can never stop the page
    const { answerFromLines } = await import('./llm.js');
    const r = await answerFromLines(q, top);
    if (r.failed) return { q, lines: top, failed: true };
    if (r.refused) return { q, none: true, best: top[0], model: true };
    if (r.text) return { q, lines: top, text: r.text, model: true };
    return { q, lines: top, failed: true };
  } catch (e) {
    return { q, lines: top, failed: true };
  }
}

export function renderAsk(entry) {
  const log = $('#ask-log');
  if (!log) return;
  if (!entry.skipQ) {
    const qEl = document.createElement('div');
    qEl.className = 'q';
    qEl.innerHTML = '<b>' + esc(entry.q) + '</b>';
    log.appendChild(qEl);
  }
  const aEl = document.createElement('div');
  aEl.className = 'ask-a';
  if (entry.pending) {
    aEl.innerHTML = '<div class="t">' + esc(entry.pending) + '</div>';
    log.appendChild(aEl);
    log.scrollTop = log.scrollHeight;
    return aEl;
  }
  if (entry.none) {
    aEl.innerHTML = `<div class="t none">This lecture doesn't cover that.${entry.best ? ' The closest thing said was at ' + (entry.best.src || mmss(entry.best.t0)) + '.' : ''}</div>
      <div class="src">From the lecture only</div>`;
  } else {
    const body = entry.lines.map(l => esc(l.text.trim())).join(' ');
    const first = entry.lines[0];
    const at = first ? (first.src || mmss(first.t0)) : '';
    if (entry.text) {
      aEl.innerHTML = `<div class="t">${esc(entry.text)}</div>` +
        `<div class="said">“${esc(entry.lines[0].text.trim())}”</div>` +
        `<div class="src">From the lecture · ${at}${entry.model ? ' · answered on this device' : ''}</div>`;
    } else {
      aEl.innerHTML = `<div class="t">${body}</div><div class="src">From the lecture · ${at}</div>`;
    }
  }
  log.appendChild(aEl);
  log.scrollTop = log.scrollHeight;
}
