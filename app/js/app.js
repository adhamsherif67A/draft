import { createEngine, hasGoogle, warmLocal } from './stt.js';
import { mountBook, ask, askLecture, renderAsk, contextLines, isoText, isInstruction, lectureContext, localAnswer } from './book.js';
import { hasKey, getKey, setKey, clearKey, keyTail, streamAnswer, streamGeneral, splitCitation, checkKey, systemPrompt } from './gemini.js';
import { askProxy, LIMITS } from './proxy.js';
import { prepare, fileKind } from './attach.js';
import { partSVG } from './geometry.js';
import { parts, renamePart, removePart } from './parts.js';
import { mmss } from './text.js';
import { termsFrom } from './terms.js';
import { mountLang, applyAll, T, getLang } from './i18n.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ---------- logo mark ---------- */
// The reduced mark, in its own file per theme; the crest is for 96 px and up.
const MARK = '<img src="assets/mark.svg" data-mark alt="" width="34" height="34" draggable="false" style="width:100%;height:100%;display:block">';
$$('.mark').forEach(el => { el.innerHTML = MARK; });

/* ---------- theme ---------- */
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('draft.theme', t);
  $('#theme-name') && ($('#theme-name').textContent = t === 'dark' ? 'Dark' : 'Light');
  document.querySelector('meta[name=theme-color]').setAttribute('content', t === 'dark' ? '#0B0B0C' : '#F4F5F6');
  $$('[data-theme-btn] span:last-child').forEach(s => s.textContent = t === 'dark' ? 'Dark' : 'Light');
  if (window.__drawTheme) window.__drawTheme(t === 'dark');
}
applyTheme(localStorage.getItem('draft.theme') || 'light');

// the example drawing is drawn for the light sheet; on the dark sheet it is
// swapped for a copy drawn in light line-work, or it disappears
function swapArtwork() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  document.querySelectorAll('img[src*="drawing-example"]').forEach((img) => {
    if (img.dataset.userPicked === '1') return;
    img.src = dark ? 'assets/drawing-example-dark.svg' : 'assets/drawing-example.svg';
  });
  document.querySelectorAll('img[data-art]').forEach((img) => {
    img.src = artPath(img.dataset.art);
  });
  document.querySelectorAll('img[data-hlockup]').forEach((img) => {
    const want = dark ? 'assets/header-lockup-dark.svg' : 'assets/header-lockup.svg';
    if (!img.src.endsWith(want.split('/').pop())) img.src = want;
  });
  document.querySelectorAll('img[data-mark]').forEach((img) => {
    const want = dark ? 'assets/mark-dark.svg' : 'assets/mark.svg';
    if (!img.src.endsWith(want.split('/').pop())) img.src = want;
  });
  // The finished lockup: its own file per theme, never the light one recoloured.
  document.querySelectorAll('img[data-logo]').forEach((img) => {
    const want = dark ? 'assets/lockup-stacked-cut-dark.svg' : 'assets/lockup-stacked-cut.svg';
    if (!img.src.endsWith(want.split('/').pop())) img.src = want;
  });
}
function artPath(name) {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  return 'assets/' + name + (dark ? '-dark' : '') + '.svg';
}
swapArtwork();
new MutationObserver(swapArtwork).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
{
  const want = new URLSearchParams(location.search).get('style');
  if (want) {
    document.documentElement.setAttribute('data-style', want);
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'css/style-' + want + '.css';
    document.head.appendChild(l);
  }
}
$$('#theme-tgl, [data-theme-btn]').forEach(b => b.addEventListener('click', () => {
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
}));

/* ---------- routing ---------- */
/* The ask screen hands a solid sentence to the drawing tool, so one builder
   makes every solid the app can draw. */
window.__show = (id) => show(id);
let drawReady = false;
let drawaiReady = false;
function show(id) {
  $$('.screen').forEach(s => s.classList.toggle('on', s.id === 'screen-' + id));
  if (id === 'home') paintDoors();
  if (id === 'lec') paintLec();
  if (id === 'sheets') paintSheets();
  if (id === 'set') paintKeyState();
  if (id === 'chat') paintGChat();
  window.scrollTo(0, 0);
  if (id === 'drawai' && !drawaiReady) {
    drawaiReady = true;
    import('./drawai.js').then(m => m.initDrawAI());
  }
  if (id === 'draw' && !drawReady) {
    drawReady = true;
    import('./draw.js').then(m => {
      m.initDraw();
      try { m.applyQueuedProfile(); } catch (e) { console.warn('queued part', e); }
      window.__drawTheme = m.setDrawTheme;
      window.__drawTheme(document.documentElement.getAttribute('data-theme') === 'dark');
      const loop = () => { if ($('#screen-draw').classList.contains('on')) m.tick(); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
  } else if (id === 'draw' && drawReady) {
    import('./draw.js').then(m => { try { m.applyQueuedProfile && m.applyQueuedProfile(); } catch (e) { console.warn('queued part', e); } });
  }
}
/* Every place the app can be is a history entry, so Back and Alt+Left walk out
   of it the way they walk out of any other page instead of leaving the app. */
function nav(v, extra, mode) {
  const st = Object.assign({ v }, extra || {});
  if (mode === 'replace') history.replaceState(st, '');
  else history.pushState(st, '');
  applyState(st);
}
function applyState(st) {
  const s = st || { v: 'home' };
  if (s.v === 'book' && s.lec) {
    const l = lectures().find(x => x.id === s.lec);
    if (l) { openBook(l, { history: false }); return; }
    show('lec');
    return;
  }
  if (s.lec && s.v === 'lec') selLecId = s.lec;
  if (s.part && s.v === 'sheets') selPartId = s.part;
  show(s.v || 'home');
  if (s.v === 'lec' && s.ans != null) openAnswer(Number(s.ans), { history: false });
  else closeAnswer({ history: false });
}
window.addEventListener('popstate', (e) => applyState(e.state));
history.replaceState({ v: 'home' }, '');

$$('[data-go]').forEach(b => b.addEventListener('click', () => {
  const g = b.dataset.go;
  if (g === 'home') nav('home');
  else if (g === 'set') nav('set');
  else if (g === 'chat') nav('chat');
  else if (g === 'draw') nav('draw');
  else if (g === 'sheets') nav('sheets');
  else if (g === 'drawai') nav('drawai');
  else if (g === 'book') {
    const l = lectures().find(x => x.id === selLecId) || lectures()[0];
    if (l) nav('book', { lec: l.id }); else nav('lec');
  }
}));
$$('#obj-draw').forEach(el => el.addEventListener('click', () => nav('draw')));
$$('#obj-lec').forEach(el => el.addEventListener('click', () => {
  const last = lastLecture();
  if (last) openBook(last); else nav('setup');
}));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.activeElement && document.activeElement.id === 'obj-draw') nav('draw');
});

/* ---------- store ---------- */
const KEY = 'draft.lectures';
function lectures() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
function saveLecture(lec) {
  const all = lectures();
  all.unshift(lec);
  selLecId = lec.id;
  localStorage.setItem(KEY, JSON.stringify(all.slice(0, 40)));
}
function lastLecture() { return lectures()[0] || null; }

/* ---------- the facts a lecture and a sheet are made of ---------- */
function lecMinutes(l) {
  const s = Number(l && l.duration);
  return Number.isFinite(s) && s > 0 ? Math.max(1, Math.round(s / 60)) : null;
}
function shortName(f) {
  const b = String(f || '').split(/[\\/]/).pop();
  return b.length > 26 ? b.slice(0, 23) + '…' : b;
}
function lecSources(l) {
  const out = [];
  const mins = lecMinutes(l);
  const lines = Array.isArray(l.segments) ? l.segments.length : 0;
  if (mins) out.push(['REC', T('Lecture recording'), mins + ' ' + T('min')]);
  if (l.source) {
    const ext = (String(l.source).split('.').pop() || '').toLowerCase();
    const kind = ext === 'pdf' ? 'PDF' : (ext === 'pptx' ? 'DECK' : (ext === 'docx' ? 'DOC' : (ext === 'md' || ext === 'txt' ? 'NOTE' : 'FILE')));
    out.push([kind, shortName(l.source), lines ? lines + ' lines read' : 'imported']);
  }
  if (lines) out.push(['TXT', T('Transcript'), lines + ' ' + T('lines')]);
  if (!out.length) out.push(['—', 'No sources yet', '']);
  return out;
}
function lecMetaLine(l) {
  const mins = lecMinutes(l);
  return [l.code || l.course || T('Lecture'), fmtBookDate(l.date), mins ? mins + ' ' + T('min') : null].filter(Boolean).join(' · ');
}
/* Which of the two answered: the model, or the lecture's own lines. Every
   answer says it plainly, in the same place, so it can never be mistaken. */
function byLabel(lec, by) {
  const en = lecEn(lec);
  if (by === 'outside') {
    return en ? 'Answered by the model; part of this is not from the lecture.'
              : 'الإجابة من الموديل، والجزء ده من برّه المحاضرة.';
  }
  if (by === 'model') {
    return en ? 'Answered by the model, from this lecture.'
              : 'الإجابة من الموديل، من سطور المحاضرة.';
  }
  return en ? "Answered from the lecture's own lines."
            : 'الإجابة من سطور المحاضرة نفسها، من غير موديل.';
}

/* Which lines an answer actually stood on. A [[0]] from the model means it
   answered without the lecture, and that has to show under the answer. */
function usedLines(list, near) {
  const n = (list || []).map(Number).filter(x => Number.isFinite(x) && x > 0);
  return n.length ? [near[n[0] - 1]].filter(Boolean) : [];
}

function ansHTML(a, i) {
  const n = (a.lines || []).length;
  // dir="auto" so the paragraph takes its direction from the words themselves,
  // and isoText so a Latin term or a number stays one piece inside the Arabic.
  return `<div class="ans" data-ans="${i}" role="button" tabindex="0" aria-label="Open this answer in full">` +
    `<div class="q" dir="auto">${isoText(a.q)}</div>` +
    `<div class="a" dir="auto">${isoText(a.a || '')}</div>` +
    (a.by ? `<div class="by" dir="auto">${escapeHtml(byLabel(null, a.by))}</div>` : '') +
    `<div class="foot">` +
      (a.cite ? `<span class="chip" dir="ltr">${escapeHtml(a.cite)}</span>` : '') +
      `<span class="open">${T('Open')}${n > 1 ? ' · ' + n + ' ' + T('lines') : ''} ›</span>` +
    `</div></div>`;
}

/* ---------- home: two doors, each holding what is actually inside ---------- */
/* the build screen from the home door: the drawing screen loads first, then the
   sheet opens over it, so the two share one geometry layer */
async function openBuild() {
  nav('draw');
  await new Promise((r) => setTimeout(r, 280));
  try {
    const m = await import('./cad.js?v=' + (window.__BUILD || '0'));
    m.initCad();
    const sheet = document.getElementById('cadx');
    if (sheet) sheet.classList.add('on');
    document.documentElement.classList.add('cadx-lock');
  } catch (e) { console.warn('build screen', e); }
}

function paintDoors() {
  const all = lectures(), list = parts();
  const doors = $('#doors');
  if (!doors) return;
  const minsRaw = Math.round(all.reduce((s, l) => s + (Number(l.duration) > 0 ? Number(l.duration) / 60 : 0), 0));
  const mins = all.length ? Math.max(1, minsRaw) : 0;
  const ok = list.filter(p => p.check && p.check.ok).length;

  const lecInside = all.length
    ? all.slice(0, 3).map(l => `<button class="it" data-open-lec="${l.id}">` +
        `<span class="r">${escapeHtml(l.title || T('Lecture'))}</span>` +
        `<span class="m"><bdi>${escapeHtml(fmtBookDate(l.date) || '')}</bdi> · <bdi>${lecSources(l).filter(x => x[0] !== '—').length}</bdi> ${T('sources')}</span></button>`).join('')
    : '<div class="none">' + T('Nothing recorded yet. A lecture you record or add lands here as its own notebook.') + '</div>';
  const dwgInside = list.length
    ? list.slice(0, 3).map(p => `<button class="it" data-open-part="${p.id}">` +
        `<span class="r">${escapeHtml(p.name || T('Part'))}</span>` +
        `<span class="m"><bdi>${Math.round(p.L)} × ${Math.round(p.H)} × ${Math.round(p.T)} mm</bdi></span></button>`).join('')
    : '<div class="none">' + T('No sheets yet. A drawing you trace becomes a part here, with its size and its checker result.') + '</div>';

  // A count that changed moves into its new value instead of snapping.
  const before = window.__doorCounts || {};
  const pop = (k, v) => (before[k] != null && before[k] !== v) ? ' pop' : '';
  const lecPop = pop('lec', all.length), dwgPop = pop('dwg', list.length);
  window.__doorCounts = { lec: all.length, dwg: list.length };

  doors.innerHTML = `
    <div class="door" data-door="lec" role="button" tabindex="0" aria-label="Open lectures">
      <div class="dcover"><img data-art="cover-lectures" src="${artPath('cover-lectures')}" alt="" width="640" height="200" draggable="false"></div>
      <h2>${T('Lectures')} <span class="n${lecPop}"><bdi>${all.length}</bdi></span></h2>
      <div class="count">${all.length ? '<bdi>' + mins + '</bdi> ' + T(mins === 1 ? 'minute recorded' : 'minutes recorded') + ' · ' : ''}${T('every source stays with its lecture')}</div>
      <p>${T('Each lecture is its own notebook: the recording, whatever you added to it, and every answer it has given, with the line it came from.')}</p>
      <div class="inside"><div class="lbl">${T('Inside')}</div>${lecInside}</div>
      <div class="go">
        <button class="btn btn-primary" data-door="lec">${T('Open lectures')}</button>
        <button class="btn" data-door-act="record">${T('Record a lecture')}</button>
      </div>
    </div>
    <div class="door" data-door="dwg" role="button" tabindex="0" aria-label="Open drawings">
      <div class="dcover"><img data-art="cover-drawings" src="${artPath('cover-drawings')}" alt="" width="640" height="200" draggable="false"></div>
      <h2>${T('Drawings')} <span class="n${dwgPop}"><bdi>${list.length}</bdi></span></h2>
      <div class="count">${list.length ? '<bdi>' + list.length + '</bdi> ' + T(list.length === 1 ? 'sheet' : 'sheets') + ' · ' + (ok ? '<bdi>' + ok + '</bdi> ' + T(ok === 1 ? 'part built and checked' : 'parts built and checked') : T('not checked yet')) : T('no sheets yet · a photo becomes a part')}</div>
      <p>${T('A photo of a dimensioned drawing becomes a part you can turn over, check, and take into SolidWorks. The sheet keeps its own size and its own history.')}</p>
      <div class="inside"><div class="lbl">${T('Inside')}</div>${dwgInside}</div>
      <div class="go">
        <button class="btn btn-primary" data-door="dwg">${T('Open drawings')}</button>
        <button class="btn" data-door-act="trace">${T('Trace a drawing')}</button>
      </div>
    </div>
    <div class="door" data-door="build" role="button" tabindex="0" aria-label="Open the build screen">
      <div class="dcover"><img data-art="cover-drawings" src="${artPath('cover-drawings')}" alt="" width="640" height="200" draggable="false"></div>
      <h2>${T('Build')}</h2>
      <div class="count">${T('say the part, then move its numbers')}</div>
      <p>${T('A chat on one side and the part on the other: describe it once, then drag or type any dimension and watch the model and its drawing follow, and open it on the desk in AR from the same screen.')}</p>
      <div class="inside"><div class="lbl">${T('Inside')}</div><button class="it" data-door="build">${T('The build screen')}</button></div>
      <div class="go">
        <button class="btn btn-primary" data-door="build">${T('Open build')}</button>
      </div>
    </div>`;

  doors.querySelectorAll('[data-door]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const g = b.dataset.door;
    if (g === 'build') { openBuild(); return; }
    nav(g === 'lec' ? 'lec' : 'sheets');
  }));
  doors.querySelectorAll('[data-door-act]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    nav(b.dataset.doorAct === 'record' ? 'setup' : 'draw');
  }));
  doors.querySelectorAll('[data-open-lec]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const l = lectures().find(x => x.id === b.dataset.openLec);
    if (l) openBook(l);
  }));
  doors.querySelectorAll('[data-open-part]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    selPartId = b.dataset.openPart;
    nav('sheets', { part: selPartId });
  }));
  doors.querySelectorAll('.door').forEach(d => d.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nav(d.dataset.door === 'lec' ? 'lec' : 'sheets'); }
  }));

  const t = termOf(all[0] && all[0].date);
  ['#term-label', '#term-label-2', '#term-label-3'].forEach(id => { const el = $(id); if (el) el.textContent = t; });
}

/* ---------- the lectures page: a shelf, and the open lecture below it ---------- */
let selLecId = null;

function paintLec() {
  const all = lectures();
  const shelf = $('#lec-shelf'), work = $('#lec-work'), meta = $('#lec-meta');
  if (!shelf || !work) return;
  const minsRaw = Math.round(all.reduce((s, l) => s + (Number(l.duration) > 0 ? Number(l.duration) / 60 : 0), 0));
  const mins = all.length ? Math.max(1, minsRaw) : 0;
  if (meta) {
    meta.textContent = all.length
      ? `${all.length} ${T('notebook')} · ${mins} ${T(mins === 1 ? 'minute' : 'minutes')} · ${T('every source stays with its lecture')}`
      : T('no lectures yet');
  }
  if (!all.find(l => l.id === selLecId)) selLecId = all.length ? all[0].id : null;

  shelf.innerHTML = all.slice(0, 12).map(l => {
    const srcs = lecSources(l).filter(x => x[0] !== '—');
    const nAns = (l.askLog || []).length;
    return `<button class="lec${l.id === selLecId ? ' on' : ''}" data-lec="${l.id}">
      <div class="nm">${escapeHtml(l.title || T('Lecture'))}</div>
      <div class="sub">${escapeHtml(lecMetaLine(l))}</div>
      <div class="strip">${srcs.slice(0, 3).map(x => `<span class="chip${x[0] === 'REC' ? ' chip-accent' : ''}">${escapeHtml(x[0])}</span>`).join('')}</div>
      <div class="n"><bdi>${srcs.length}</bdi> ${T(srcs.length === 1 ? 'source' : 'sources')} · <bdi>${nAns}</bdi> ${T(nAns === 1 ? 'answer' : 'answers')}</div>
    </button>`;
  }).join('') + `<button class="lec new" id="lec-new">+ ${T('Record or add a lecture')}</button>`;

  const sel = all.find(l => l.id === selLecId);
  if (!sel) {
    work.style.gridTemplateColumns = '1fr';
    work.innerHTML = `<div class="srcpanel">
      <h3>Nothing open yet</h3>
      <div class="ansempty">${T("Record a lecture, or add one from a file, and it lands on the shelf above as its own notebook. Everything you ask it is answered from that lecture's own sources, and nothing else.")}</div>
    </div>`;
  } else {
    work.style.gridTemplateColumns = '';
    const srcs = lecSources(sel);
    const real = srcs.filter(x => x[0] !== '—').length;
    const asked = sel.askLog || [];
    work.innerHTML = `
      <div class="srcpanel">
        <h3>This lecture's sources</h3>
        ${srcs.map(([k, t, m]) => `<div class="srow" role="button" tabindex="0" data-src="${escapeHtml(k)}" aria-label="Open ${escapeHtml(t)}"><span class="chip${k === 'REC' ? ' chip-accent' : ''}" dir="ltr">${escapeHtml(k)}</span>` +
          `<span class="t" dir="auto">${isoText(t)}</span><span class="m mono" dir="ltr">${escapeHtml(m)}</span></div>`).join('')}
        <div class="srcview" id="srcview" hidden></div>
        <div class="openwrap"><button class="btn btn-sm" id="lec-open">Open notebook</button>
          <button class="btn btn-sm del" id="lec-del">Delete</button></div>
      </div>
      <div class="anscol">
        <div class="anshead"><span class="h">Recent answers</span><span class="faint" style="font-size:11.5px">${asked.length ? T('this lecture first') : T('none yet')}</span></div>
        <div id="lec-answers">${asked.length
          ? asked.map(ansHTML).join('')
          : `<div class="ansempty">No questions yet. Ask below and the answer comes from this lecture's own lines, with the line it came from.</div>`}</div>
        <div class="askwrap">
          <form class="ask" id="lec-ask" autocomplete="off">
            <input id="lec-ask-input" dir="auto" placeholder="${T('Ask this lecture — anything, and it says where the answer came from')}">
            <button type="submit">Ask</button>
          </form>
          <div class="asknote">${T('The lecture answers first. When it does not cover the question, the answer comes from the model and says so.')}</div>
        </div>
      </div>`;
    $('#lec-open').addEventListener('click', () => openBook(sel));
    paintSourceViewer(sel);
    const del = $('#lec-del');
    if (del) {
      let armed = false;
      del.addEventListener('click', () => {
        if (!armed) {
          armed = true;
          del.textContent = 'Delete for good?';
          del.classList.add('armed');
          const off = document.createElement('button');
          off.type = 'button';
          off.className = 'btn btn-sm';
          off.textContent = 'Keep it';
          off.id = 'lec-del-off';
          del.after(off);
          off.addEventListener('click', () => { armed = false; del.textContent = 'Delete'; del.classList.remove('armed'); off.remove(); });
          setTimeout(() => { if (!armed) return; armed = false; del.textContent = 'Delete'; del.classList.remove('armed'); off.remove(); }, 6000);
          return;
        }
        deleteLecture(sel.id);
      });
    }
    $('#lec-ask').addEventListener('submit', (e) => {
      e.preventDefault();
      const box = $('#lec-ask-input');
      const q = box.value.trim();
      if (!q) return;
      box.value = '';
      runLecAsk(sel, q);
    });
  }

  shelf.querySelectorAll('[data-lec]').forEach(b => b.addEventListener('click', () => {
    selLecId = b.dataset.lec;
    nav('lec', { lec: selLecId }, 'replace');
  }));
  const nb = $('#lec-new');
  if (nb) nb.addEventListener('click', () => nav('setup'));
  $$('#lec-answers [data-ans]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    openAnswer(Number(b.dataset.ans));
  }));
  $$('#lec-answers [data-ans]').forEach(b => b.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAnswer(Number(b.dataset.ans)); }
  }));
}

/* Ask from the lectures page. The book is mounted quietly behind it, because the
   index and the answer both come from the lecture's own lines. */
async function runLecAsk(lec, q) {
  const list = $('#lec-answers');
  if (!list) return;
  const btn = $('#lec-ask button');
  if (btn) btn.disabled = true;
  list.insertAdjacentHTML('afterbegin',
    `<div class="ans pending" id="lec-pending"><div class="q" dir="auto">${isoText(q)}</div><div class="a">Reading the lecture…</div></div>`);
  if (!window.__curLec || window.__curLec.id !== lec.id) { try { mountBook(lec); } catch (e) {} }
  const card = $('#lec-pending');
  const body = card && card.querySelector('.a');
  // The whole lecture goes to the model, the same way the book's ask tab does:
  // it explains and connects, and every line it uses is one of these.
  const near = lectureContext(q);
  let entry = null;
  if (hasKey() && near.length) {
    let acc = '';
    try {
      await streamAnswer({
        lec, lines: near, history: [], question: q,
        onToken: (t) => {
          acc += t;
          if (body) body.innerHTML = isoText(acc.replace(/\[\[[\d,\s]+\]\]/g, '').trim());
        }
      });
      const cut = splitCitation(acc);
      if (cut.text && !isRefusal(cut.text)) {
        const lines = usedLines(cut.used, near);
        entry = { q, text: cut.text, by: lines.length ? 'model' : 'outside', lines };
      }
    } catch (e) { entry = null; }
  }
  if (!entry && !hasKey() && near.length) {
    // No key saved: the app's own proxy still answers with a real model, and it
    // is told the same thing the keyed path is told — these lines and nothing else.
    try {
      const r = await askProxy({
        system: systemPrompt(lec, near, {}), question: q,
        temperature: 0.2, maxOutputTokens: 900, timeoutMs: 15000
      });
      const cut = (r && r.ok && r.text) ? splitCitation(r.text) : null;
      if (cut && cut.text && !isRefusal(cut.text)) {
        const lines = usedLines((r.used && r.used.length) ? r.used : cut.used, near);
        entry = { q, text: cut.text, by: lines.length ? 'model' : 'outside', lines };
      }
    } catch (e) { entry = null; }
  }
  if (!entry) {
    try { entry = await ask(q); }
    catch (e) { entry = { q, none: true, failed: true, why: (e && e.message) || String(e) }; }
    if (!entry) entry = { q, none: true, lines: [] };
    entry.by = 'lines';
  }
  const p = $('#lec-pending');
  if (p) p.remove();
  if (btn) btn.disabled = false;
  logAsk(q, entry, lec);
}

/* One place records an answer, so the lectures page and the book never disagree. */
function logAsk(q, entry, lec) {
  const target = lec || window.__curLec;
  if (!target || !q || !entry) return;
  let a = '';
  if (entry.failed && !(entry.lines && entry.lines.length)) a = 'Could not answer that here — the on-device model did not start, and nothing in this lecture matched.';
  else if (entry.none) a = 'This lecture does not cover that.';
  else if (entry.text) a = entry.text;
  else if (entry.lines && entry.lines.length) {
    const seen = new Set();
    a = entry.lines.map(l => (l.text || '').trim()).filter(t => t && !seen.has(t) && seen.add(t)).join(' ');
  }
  a = a.replace(/\s+/g, ' ').trim();
  if (a.length > 1800) a = a.slice(0, 1797).trim() + '…';
  const first = entry.lines && entry.lines[0];
  // An answer that stood on no line carries no source chip: a bare "REC" would
  // read as if it had one.
  const cite = entry.none ? 'not in this lecture'
    : (first ? ('REC ' + (first.src || first.at || (first.t0 != null ? mmss(first.t0) : ''))).trim()
             : (entry.by === 'outside' ? '' : 'REC'));
  const lines = (entry.lines || []).slice(0, 3).map(l => ({
    t: String(l.text || '').replace(/\s+/g, ' ').trim(),
    at: l.src || l.at || (l.t0 != null ? mmss(l.t0) : '')
  })).filter(l => l.t);
  const all = lectures();
  const hit = all.find(x => x.id === target.id);
  if (!hit) return;
  hit.askLog = [{ q, a, cite, at: new Date().toISOString(), lines, none: !!entry.none, by: entry.by || 'lines' }]
    .concat(hit.askLog || []).slice(0, 3);
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, 40))); } catch (e) {}
  paintLec();
  paintDoors();
}

/* ---------- an answer, opened: the whole answer, and the way into the notebook ---------- */
let sheetAt = null;
function openAnswer(i, opts) {
  const lec = lectures().find(l => l.id === selLecId);
  const a = lec && (lec.askLog || [])[i];
  if (!a) return;
  sheetAt = { i, lec };
  $('#as-lec').textContent = [lec.title, fmtBookDate(lec.date)].filter(Boolean).join(' · ');
  $('#as-q').innerHTML = isoText(a.q);
  $('#as-a').innerHTML = isoText(a.a || '');
  const lines = a.lines || [];
  $('#as-lines').innerHTML = lines.map(l =>
    `<div class="as-line"><span class="chip" dir="ltr">${escapeHtml(l.at || 'REC')}</span>` +
    `<span class="t" dir="auto">${isoText(l.t)}</span></div>`).join('');
  const btn = $('#as-open');
  btn.textContent = lines.length && lines[0].at ? 'Open the notebook at ' + lines[0].at : 'Open the notebook';
  $('#as-src').style.display = lines.length ? '' : 'none';
  $('#as-meta').textContent = (a.none ? 'Nothing in this lecture matched' : byLabel(lec, a.by)) +
    (a.at ? ' · asked ' + fmtDayTime(a.at) : '');
  $('#ans-sheet').hidden = false;
  document.documentElement.classList.add('sheet-open');
  if (!opts || opts.history !== false) nav('lec', { lec: lec.id, ans: i });
  setTimeout(() => {
    const card = $('.anssheet-card');
    if (card && card.isConnected) { card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); }
  }, 40);
}
function closeAnswer(opts) {
  const sh = $('#ans-sheet');
  if (!sh || sh.hidden) return;
  sh.hidden = true;
  document.documentElement.classList.remove('sheet-open');
  sheetAt = null;
  if (opts && opts.history === false) return;
  if (history.state && history.state.ans != null) history.back();
}

/* The line an answer came from, marked where it sits in the notebook. */
function markLine(host, text) {
  const needle = String(text || '').trim().slice(0, 44);
  if (!host || needle.length < 6) return false;
  const p = [...host.querySelectorAll('p')].find(el => el.textContent.includes(needle));
  if (!p) return false;
  const at = p.textContent.indexOf(needle);
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let node, off = 0;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (off + len > at) {
      const start = at - off;
      const end = Math.min(len, start + needle.length);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      const mark = document.createElement('mark');
      mark.className = 'lit';
      try { range.surroundContents(mark); } catch (e) { return false; }
      mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    }
    off += len;
  }
  return false;
}

function openSource() {
  if (!sheetAt) return;
  const lec = sheetAt.lec;
  const a = (lec.askLog || [])[sheetAt.i];
  const line = a && (a.lines || [])[0];
  nav('book', { lec: lec.id });
  closeAnswer({ history: false });
  if (line) showLineInBook(lec, line.t);
}

/* One way in: the notebook opens at its spread, on the page that holds the line,
   with that line marked. The answer sheet and the chat both come through here. */
function showLineInBook(lec, text) {
  const closed = $('#book-closed'), spread = $('#book-open');
  if (closed) closed.style.display = 'none';
  if (spread) spread.style.display = 'flex';
  if (!text) return false;
  switchTab('expl');
  if (markLine($('#expl-body'), text)) return true;
  switchTab('prob');
  if (markLine($('#prob-body'), text)) return true;
  toast('The notebook is open. That line is not on this page.');
  return false;
}

$('#as-open') && $('#as-open').addEventListener('click', openSource);
$$('[data-ans-close]').forEach(b => b.addEventListener('click', () => closeAnswer()));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#ans-sheet').hidden) closeAnswer();
});

function askFromCard(l) {
  openBook(l);
  const c = $('#book-closed'), o = $('#book-open');
  if (c) c.style.display = 'none';
  if (o) o.style.display = 'flex';
  switchTab('ask');
}

/* ---------- a lecture that arrives as a file ---------- */
async function importLecture(file) {
  const note = $('#import-note');
  const say = (t, ok) => { if (note) { note.textContent = t; note.classList.toggle('ok', !!ok); } };
  say('Reading ' + file.name + '…');
  try {
    const imp = await import('./import.js');
    const doc = imp.isAudio(file)
      ? await imp.transcribeFile(file, say)
      : await imp.readDocument(file);
    const segments = imp.toSegments(doc);
    if (!segments.length) throw new Error('nothing readable in that file');
    const lec = {
      id: 'lec-' + Date.now(),
      title: file.name.replace(/\.[^.]+$/, ''),
      course: '', code: '',
      date: new Date().toISOString().slice(0, 10),
      lang: 'en',
      duration: doc.secs || 0,
      segments,
      source: file.name,
      createdAt: Date.now()
    };
    saveLecture(lec);
    paintHome();
    openBook(lec);
    say(segments.length + ' lines read from ' + file.name + '.', true);
  } catch (e) {
    say('Could not read ' + file.name + ': ' + ((e && e.message) || e));
  }
}

const importBtn = $('#shelf-import');
const importInput = $('#import-file');
if (importBtn && importInput) {
  importBtn.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', () => {
    const f = importInput.files && importInput.files[0];
    importInput.value = '';
    if (f) importLecture(f);
  });
}

/* ---------- the drawings: a register, and the sheet you have open ---------- */
let selPartId = null;

function fmtDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
function fmtDayTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
function checkCell(p) {
  if (!p.check) return '<span class="pill">not checked</span>';
  return p.check.ok ? '<span class="pill pill-ok">passed</span>' : '<span class="pill pill-bad">refused</span>';
}

function paintSheets() {
  const list = parts();
  const meta = $('#sheets-meta'), body = $('#sheets-body');
  if (!body) return;
  const ok = list.filter(p => p.check && p.check.ok).length;
  if (meta) {
    meta.textContent = list.length
      ? `${list.length} sheet${list.length === 1 ? '' : 's'} · ${ok} part${ok === 1 ? '' : 's'} built and checked · each keeps its own dimensions`
      : 'no sheets yet';
  }
  if (!list.length) {
    body.innerHTML = `<div class="empty-panel">
      <div class="ep-t">No sheets yet. Photograph a dimensioned drawing, set its size, and the part lands here with its checker result and its own export.</div>
      <button class="btn btn-primary" id="sheets-empty-trace">Trace a drawing</button></div>`;
    $('#sheets-empty-trace').addEventListener('click', () => nav('draw'));
    return;
  }
  if (!list.find(p => p.id === selPartId)) selPartId = list[0].id;
  const sel = list.find(p => p.id === selPartId) || list[0];

  body.innerHTML = `
    <div class="table">
      <div class="thead"><span>Sheet</span><span>Size</span><span>Parts</span><span>Checker</span><span>Export</span><span></span></div>
      ${list.map(p => `<div class="trow${p.id === sel.id ? ' on' : ''}" data-part="${p.id}">
        <div><div class="nm">${escapeHtml(p.name || 'Part')}</div>
          <div class="sub">traced ${escapeHtml(fmtDay(p.date))} · ${(p.profile || []).length} corners</div></div>
        <div class="cell mono"><span class="lbl">Size</span>${Math.round(p.L)} × ${Math.round(p.H)} × ${Math.round(p.T)} mm</div>
        <div class="cell mono"><span class="lbl">Parts</span>1</div>
        <div class="cell"><span class="lbl">Checker</span>${checkCell(p)}</div>
        <div class="cell mono ${p.exported ? 'x-date' : 'x-never'}"><span class="lbl">Export</span>${p.exported ? escapeHtml(fmtDay(p.exported)) : 'never'}</div>
        <div class="acts">
          <button class="btn btn-sm btn-primary" data-open="${p.id}">Open</button>
          <button class="btn btn-sm" data-export="${p.id}">Export</button>
        </div>
      </div>`).join('')}
    </div>
    <div class="inspect">
      <div class="viewer">
        ${partSVG({ L: sel.L, H: sel.H, T: sel.T, profile: sel.profile, shape: 'profile' }, 620, 300) || ''}
        <div class="cap">${Math.round(sel.L)} × ${Math.round(sel.H)} × ${Math.round(sel.T)} mm · ${sel.check && sel.check.ok ? 'closed and checked' : 'not checked'}</div>
      </div>
      <div class="facts">
        <div class="fr"><span class="k">Size</span><span class="v mono">${Math.round(sel.L)} × ${Math.round(sel.H)} × ${Math.round(sel.T)} mm</span></div>
        <div class="fr"><span class="k">Parts</span><span class="v mono">1</span></div>
        <div class="fr"><span class="k">Checker</span><span class="v">${checkCell(sel)}</span></div>
        <div class="fr"><span class="k">Last export</span><span class="v mono">${sel.exported ? escapeHtml(fmtDayTime(sel.exported)) : 'never'}</span></div>
        <div class="fr"><span class="k">Source</span><span class="v">photo, traced</span></div>
        <div class="fbtn">
          <button class="btn btn-primary" data-export="${sel.id}">Export STL</button>
          <button class="btn" data-open="${sel.id}">Open in the tracer</button>
          <button class="btn" data-ren="${sel.id}">Rename</button>
          <button class="btn danger" data-del="${sel.id}">Delete sheet</button>
        </div>
        <p class="fnote">${sel.check && sel.check.ok
          ? 'The checker closed the part and measured it back at the size you typed. The STL is the same outline, so it opens at this size in SolidWorks.'
          : 'This sheet is not checked yet. Open it in the tracer and it is measured again.'}</p>
      </div>
    </div>`;

  body.querySelectorAll('.trow').forEach(row => row.addEventListener('click', (e) => {
    if (e.target.closest('[data-open]') || e.target.closest('[data-export]')) return;
    selPartId = row.dataset.part;
    nav('sheets', { part: selPartId }, 'replace');
  }));
  body.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    localStorage.setItem('draft.openPart', b.dataset.open);
    selPartId = b.dataset.open;
    nav('draw');
  }));
  body.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const part = parts().find(x => x.id === b.dataset.export);
    if (!part) return;
    b.disabled = true;
    const was = b.textContent;
    b.textContent = 'Building…';
    let r = null;
    try {
      const m = await import('./exportpart.js');
      r = m.exportPart(part);
    } catch (err) {
      r = { ok: false, why: (err && err.message) || String(err) };
    }
    b.disabled = false;
    b.textContent = was;
    if (r && r.ok) {
      toast('STL saved · ' + r.name);
      paintSheets();
    } else {
      toast('No file: ' + ((r && r.why) || 'the part could not be built'));
    }
  }));
  body.querySelectorAll('[data-ren]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const p = parts().find(x => x.id === b.dataset.ren);
    const row = body.querySelector(`.trow[data-part="${b.dataset.ren}"] .nm`);
    if (!p || !row) return;
    const input = document.createElement('input');
    input.className = 'nm';
    input.value = p.name || '';
    input.style.cssText = 'font:inherit;font-size:13.5px;font-weight:600;border:0;border-bottom:1px solid var(--s-accent);background:none;color:inherit;width:100%;outline:none;padding:0';
    row.replaceWith(input);
    input.focus(); input.select();
    const done = (save) => {
      if (save) renamePart(p.id, input.value);
      paintSheets(); paintDoors();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') done(true);
      if (ev.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true));
  }));
  body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!b.classList.contains('armed')) {
      b.classList.add('armed');
      b.textContent = 'Delete this sheet?';
      setTimeout(() => { if (b.isConnected) { b.classList.remove('armed'); b.textContent = 'Delete sheet'; } }, 4000);
      return;
    }
    removePart(b.dataset.del);
    selPartId = null;
    paintSheets(); paintDoors();
  }));
}

/* the home view is the doors; kept as one name so the import and the recorder
   do not have to know which screen they land on */
/* Removing a lecture removes the lecture: its lines, its kept questions and its
   chat, together. Nothing is archived and nothing is left pointing at it. One
   confirmation, on the button itself, is the only guard. */
function deleteLecture(id) {
  const all = lectures().filter(l => l.id !== id);
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) {}
  const asked = askedAll();
  if (asked && asked[id]) { delete asked[id]; try { localStorage.setItem(ASKED_KEY, JSON.stringify(asked)); } catch (e) {} }
  try { localStorage.removeItem('draft.chat.' + id); } catch (e) {}
  try {
    const g = JSON.parse(localStorage.getItem(GKEY) || '{}');
    if (g && g[id]) { delete g[id]; localStorage.setItem(GKEY, JSON.stringify(g)); }
  } catch (e) {}
  try { if (localStorage.getItem('draft.last') === id) localStorage.removeItem('draft.last'); } catch (e) {}
  if (selLecId === id) selLecId = all.length ? all[0].id : null;
  if (chat.lec && chat.lec.id === id) { chat.lec = null; chat.history = []; chat.lastLine = null; }
  paintHome();
  if (all.length) nav('lec', { lec: selLecId }, 'replace'); else nav('home');
  toast('المحاضرة اتشالت.');
}

function paintHome() {
  paintDoors();
  paintLec();
  paintSheets();
}
$('#draws-new') && $('#draws-new').addEventListener('click', () => nav('draw'));
$('#draws-ai') && $('#draws-ai').addEventListener('click', () => nav('drawai'));
$('#shelf-new') && $('#shelf-new').addEventListener('click', () => nav('setup'));
paintDoors();
paintLec();
paintSheets();
window.addEventListener('focus', () => { paintSheets(); paintLec(); });

function countIn(course) { return lectures().filter(l => (l.course || '') === (course || '')).length; }
// The course line sits on one line whatever its length: step the size down until it fits.
function fitOneLine(el, max, min) {
  if (!el) return;
  el.style.whiteSpace = 'nowrap';
  el.style.fontSize = max + 'px';
  let size = max;
  while (size > min && el.scrollWidth > el.clientWidth + 1) {
    size -= 0.25;
    el.style.fontSize = size + 'px';
  }
}
window.addEventListener('resize', () => {
  const c = $('#cover-course');
  if (c) fitOneLine(c, 8.5, 6);
});

function termOf(d) {
  const dt = d ? new Date(d + 'T00:00:00') : new Date();
  if (isNaN(dt)) return 'Fall 2026';
  const m = dt.getMonth() + 1;
  const season = (m >= 9 || m === 1) ? 'Fall' : (m >= 2 && m <= 6) ? 'Spring' : 'Summer';
  return `${season} ${dt.getFullYear()}`;
}
function fmtBookDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  return isNaN(dt) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).toUpperCase();
}
function fmtShort(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  return isNaN(dt) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
paintHome();
paintKeynote();

/* ---------- setup ---------- */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
$('#f-date').value = today();
const remember = JSON.parse(localStorage.getItem('draft.last') || '{}');
if (remember.course) $('#f-course').value = remember.course;
if (remember.code) $('#f-code').value = remember.code;
if (remember.lang) $('#f-lang').value = remember.lang;

function warmIfLocal() {
  const wanted = localStorage.getItem('draft.engine') || (hasGoogle() ? 'google' : 'local');
  if (wanted === 'local') { try { warmLocal($('#f-lang').value || 'ar'); } catch (e) {} }
}
$('#f-lang').addEventListener('change', warmIfLocal);
const _show = show;
show = function (id) { _show(id); if (id === 'setup') setTimeout(warmIfLocal, 60); };

$('#setup-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('#f-title').value.trim() || 'Untitled lecture';
  const course = $('#f-course').value.trim();
  const code = $('#f-code').value.trim();
  const date = $('#f-date').value || today();
  const lang = $('#f-lang').value;
  localStorage.setItem('draft.last', JSON.stringify({ course, code, lang }));
  startRecording({ title, course, code, date, lang });
});

/* ---------- recording ---------- */
let rec = null;

function startRecording(meta) {
  rec = {
    meta,
    demo: !!(meta && meta.demo),
    origin: Date.now(),
    startedAt: Date.now(),
    paused: false,
    pausedTotal: 0,
    segments: [],
    interim: '',
    lang: meta.lang || 'ar',
    engineName: localStorage.getItem('draft.engine') || (hasGoogle() ? 'google' : 'local'),
    engine: null,
    lines: [],
    lastLineAt: 0,
    pending: 0
  };
  $('#transcript').innerHTML = '';
  $('#rec-meta').innerHTML = [meta.course, meta.code, meta.title].filter(Boolean)
    .map(t => `<span>${escapeHtml(t)}</span>`).join('<span class="sep"></span>');
  $('#foot-right').innerHTML = T('Becomes a book') + ' — <b>' + escapeHtml([meta.course, meta.title].filter(Boolean).join(', ')) + '</b>';
  $('#rec-timer').textContent = '00:00:00';
  $('#rec-state').textContent = 'Recording';
  $('#rec-dot').style.display = '';
  $('#btn-pause').textContent = 'Pause';
  show('record');
  bootEngine();
  startClock();
}

function engineOpts() {
  // The vocabulary the recogniser is held to: the terms this lecture already
  // carries, plus the app's own short glossary of technical terms.
  const vocab = termsFrom((rec.segments || []).map(s => s.text || s));
  return {
    lang: rec.lang,
    origin: rec.origin,
    terms: vocab,
    onLine: onLine,
    onInterim: (t) => { rec.interim = t; paintTranscript(); },
    onRms: onRms,
    onStatus: () => {},
    onProgress: (p) => {
      const hint = $('#rec-hint');
      if (hint && p && p.status === 'progress' && p.file && p.file.includes('decoder') && p.progress >= 99) {
        hint.textContent = 'Listening. Speak normally; the words appear as you go.';
      }
    },
    onWorking: () => {},
    onMic: (sr, label) => {
      $('#mic-label').innerHTML = 'Microphone · <b>' + Math.round((sr || 48000) / 1000) + ' kHz</b>';
    },
    onFail: onEngineFail
  };
}

async function bootEngine() {
  const name = rec.engineName;
  if (rec.demo) { playScript(); return; }
  if (name === 'google' && !hasGoogle()) { rec.engineName = 'local'; }
  setEngineLabel();
  try {
    rec.engine = createEngine(rec.engineName, engineOpts());
    await rec.engine.start();
    const hint = $('#rec-hint');
    if (hint && rec) {
      hint.textContent = rec.engineName === 'google'
        ? 'Listening. The words appear as you speak.'
        : 'Listening on this laptop. The first line takes a few seconds while the model wakes.';
    }
  } catch (e) {
    if (rec.engineName === 'google') { onEngineFail('google-start'); return; }
    const h = $('#rec-hint');
    if (h) h.textContent = 'Microphone not available. Allow it in the browser, then press Stop and start again.';
    toast('No microphone: ' + (e.message || e.name));
  }
}

function onEngineFail(why) {
  if (!rec) return;
  if (rec.engineName === 'google') {
    toast('Google’s recognizer needs the internet — continuing offline.');
    try { rec.engine && rec.engine.close(); } catch (e) {}
    rec.engineName = 'local';
    setEngineLabel();
    rec.engine = createEngine('local', engineOpts());
    rec.engine.start().catch(() => toast('Microphone not available.'));
  } else {
    const msg = /fetch|network|load|404|Failed/i.test(String(why))
      ? 'The speech model could not be loaded. Check the connection, or switch to Google.'
      : 'The local recognizer stopped: ' + why;
    toast(msg);
    const h = $('#rec-hint');
    if (h) h.textContent = msg;
  }
}

function setEngineLabel() {
  const b = $('#btn-engine');
  b.textContent = rec.engineName === 'google' ? 'Google' : 'Local';
  b.classList.toggle('act', rec.engineName === 'google');
  $('#btn-lang').textContent = rec.lang === 'ar' ? 'AR' : 'EN';
}

function onLine(seg) {
  if (!rec) return;
  const text = (seg.text || '').trim();
  rec.interim = '';
  if (!text) { paintTranscript(); return; }
  // whisper sometimes repeats the tail of the previous line; drop pure repeats
  const prev = rec.segments[rec.segments.length - 1];
  if (prev && prev.text.trim() === text) { paintTranscript(); return; }
  rec.segments.push({ text, t0: seg.t0 != null ? seg.t0 : (Date.now() - rec.origin) / 1000, t1: (Date.now() - rec.origin) / 1000 });
  paintTranscript();
}

function paintTranscript() {
  const host = $('#transcript');
  const hint = $('#rec-hint');
  if (rec.segments.length) { if (hint) hint.remove(); }
  const items = rec.segments.slice(-7).map(s => s.text);
  const kids = [...host.children].filter(c => c.classList.contains('tline'));
  while (kids.length > items.length) { kids.shift().remove(); }
  items.forEach((t, i) => {
    let el = kids[i];
    if (!el) { el = document.createElement('p'); el.className = 'tline'; host.appendChild(el); kids.push(el); }
    if (el.dataset.t !== t) { el.dataset.t = t; el.textContent = t; }
    el.classList.remove('last', 'pending');
    if (i === items.length - 1 && !rec.interim) {
      el.classList.add('last');
      if (!el.querySelector('.caret')) { const c = document.createElement('span'); c.className = 'caret'; el.appendChild(c); }
    } else {
      const c = el.querySelector('.caret'); if (c) c.remove();
    }
  });
  if (rec.interim) {
    let el = host.querySelector('.tline.pending');
    if (!el) { el = document.createElement('p'); el.className = 'tline last pending'; host.appendChild(el); }
    el.textContent = rec.interim;
    el.classList.add('last');
  } else {
    const p = host.querySelector('.tline.pending'); if (p) p.remove();
  }
}

/* wave */
const WAVE_N = 96;
const waveVals = new Array(WAVE_N).fill(0);
let waveDirty = false;
function onRms(rms) {
  waveVals.push(Math.min(1, rms * 9));
  if (waveVals.length > WAVE_N) waveVals.shift();
  waveDirty = true;
}
function paintWave() {
  const host = $('#wave');
  if (!host) return;
  if (!host.children.length) {
    for (let i = 0; i < WAVE_N; i++) host.appendChild(document.createElement('i'));
  }
  const kids = host.children;
  for (let i = 0; i < WAVE_N; i++) {
    const v = waveVals[i];
    const h = Math.max(2, Math.round(v * 30));
    kids[i].style.height = h + 'px';
    kids[i].classList.toggle('hot', i > WAVE_N - 26 && v > 0.02);
  }
  waveDirty = false;
}
setInterval(() => { if (waveDirty) paintWave(); }, 90);

/* clock */
let clockT = null;
function startClock() {
  clearInterval(clockT);
  clockT = setInterval(() => {
    if (!rec || rec.paused) return;
    const s = Math.floor((Date.now() - rec.startedAt - rec.pausedTotal) / 1000);
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    $('#rec-timer').textContent = `${h}:${m}:${ss}`;
  }, 500);
}

$('#btn-lang').addEventListener('click', () => {
  if (!rec) return;
  rec.lang = rec.lang === 'ar' ? 'en' : 'ar';
  $('#btn-lang').textContent = rec.lang === 'ar' ? 'AR' : 'EN';
  rec.engine && rec.engine.setLang && rec.engine.setLang(rec.lang);
});
$('#btn-engine').addEventListener('click', () => {
  if (!rec) return;
  const next = rec.engineName === 'local' ? 'google' : 'local';
  if (next === 'google' && !hasGoogle()) { toast('This browser has no Google recognizer.'); return; }
  localStorage.setItem('draft.engine', next);
  toast(next === 'google' ? 'Switching to Google — needs the internet.' : 'Switching to the local model — works offline.');
  try { rec.engine && rec.engine.close(); } catch (e) {}
  rec.engineName = next;
  setEngineLabel();
  bootEngine();
});
$('#btn-pause').addEventListener('click', () => {
  if (!rec) return;
  rec.paused = !rec.paused;
  $('#btn-pause').textContent = rec.paused ? 'Resume' : 'Pause';
  $('#rec-state').textContent = rec.paused ? 'Paused' : 'Recording';
  $('#rec-dot').style.display = rec.paused ? 'none' : '';
  if (rec.paused) {
    rec.pausedAt = Date.now();
    rec.engine && rec.engine.pause ? rec.engine.pause() : rec.engine.stop();
  } else {
    rec.pausedTotal += Date.now() - rec.pausedAt;
    if (rec.engine && rec.engine.resume) rec.engine.resume();
    else bootEngine();
  }
});

$('#btn-stop').addEventListener('click', finishRecording);

async function finishRecording() {
  if (!rec || rec.stopping) return;
  rec.stopping = true;
  $('#rec-state').textContent = 'Settling';
  $('#rec-dot').style.display = 'none';
  const dur = (Date.now() - rec.startedAt - rec.pausedTotal) / 1000;
  try { rec.engine && rec.engine.stop(); } catch (e) {}
  // give the last utterance time to come back
  const want = rec.segments.length;
  await new Promise(r => setTimeout(r, 2200));
  clearInterval(clockT);
  try { rec.engine && rec.engine.close(); } catch (e) {}

  const segments = rec.segments.slice();
  const meta = rec.meta;
  rec = null;

  if (!segments.length) {
    toast('Nothing was captured — check the microphone and try again.');
    show('setup');
    return;
  }
  const lec = {
    id: 'lec-' + Date.now(),
    title: meta.title,
    course: meta.course,
    code: meta.code,
    date: meta.date,
    lang: meta.lang,
    duration: Math.round(dur),
    segments,
    createdAt: Date.now()
  };
  saveLecture(lec);
  paintHome();
  openBook(lec);
  return lec;
}

/* ---------- the demo: the whole story, the same way every time ---------- */
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function playDemo() {
  if (rec) { toast('A recording is already running.'); return; }
  const D = await import('./demo.js');
  // one demo lecture only: the run before makes way for this one
  localStorage.setItem(KEY, JSON.stringify(lectures().filter(l => !l.demo)));
  startRecording(Object.assign({}, D.META, { date: today(), demo: true }));
}

async function playScript() {
  const D = await import('./demo.js');
  $('#btn-engine').textContent = T('Demo');
  $('#btn-lang').textContent = rec.lang === 'ar' ? 'AR' : 'EN';
  $('#mic-label').innerHTML = 'Microphone \u00b7 <b>off</b>';
  const hint = $('#rec-hint');
  if (hint) hint.textContent = T('Demo — a lecture plays itself, the same way every time. The microphone is off.');
  D.drive({
    line: (t) => onLine({ text: t }),
    rms: (v) => onRms(v),
    wait,
    stop: () => finishRecording(),
    ask: (q) => demoAsk(q),
    openBook: () => { const el = $('#open-book'); if (el && el.onclick) el.onclick(); },
    openAnswer: (i) => openAnswer(i),
    openSource: () => openSource()
  }).catch((e) => toast('The demo stopped: ' + ((e && e.message) || e)));
}

/* The demo asks the lecture itself: the same retrieval as the Ask tab, without
   waiting on a model, so the answer is the same on every machine. */
function demoAsk(q) {
  const lec = window.__curLec || lastLecture();
  if (!lec) return;
  const entry = askLecture(q);
  logAsk(q, entry, lec);
}

$$('#play-demo, #rail-demo').forEach(b => b.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  playDemo();
}));

/* ---------- the connection: there is nothing to lose ---------- */
function paintNet() {
  const el = $('#net');
  if (!el) return;
  const off = navigator.onLine === false;
  el.classList.toggle('off', off);
  el.textContent = off ? 'No internet \u00b7 the build chat needs it' : 'Works offline \u00b7 the build chat needs a connection';
}
window.addEventListener('online', paintNet);
window.addEventListener('offline', paintNet);
paintNet();

/* ---------- book ---------- */
function openBook(lec, opts) {
  if (!lec) return;
  if (!opts || opts.history !== false) { nav('book', { lec: lec.id }); return; }
  window.__curLec = lec;
  mountBook(lec);
  chatReset(lec);
  renderSources(lec);
  $('#book-closed').style.display = 'flex';
  $('#book-open').style.display = 'none';
  $('#book-hdr-label').textContent = [lec.course, lec.code].filter(Boolean).join(' · ');
  show('book');
  const open = () => {
    $('#book-closed').style.display = 'none';
    $('#book-open').style.display = 'flex';
    switchTab('expl');
  };
  const el = $('#open-book');
  el.onclick = open;
  el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') open(); };
}

function switchTab(which) {
  if (!which) return;
  $$('#mtabs button, #rail button').forEach(b => b.classList.toggle('on', b.dataset.tab === which));
  const isAsk = which === 'ask';
  const narrow = window.matchMedia('(max-width: 820px)').matches;
  // The spread draws a centre rule between its two pages. The ask section spans
  // both pages, so that rule would cut straight through it: it comes off while
  // ask is showing, in either theme.
  $$('.spread').forEach((sp) => sp.classList.toggle('ask-on', isAsk));
  $('#page-ask').style.display = isAsk ? 'grid' : 'none';
  if (isAsk) {
    // Ask is its own section: the two book pages above it come off the screen
    // while it is open, at every width, so nothing is sliced at the top and the
    // section is one clean column.
    $('#page-expl').style.display = 'none';
    $('#page-prob').style.display = 'none';
  } else {
    $('#page-expl').style.display = '';
    $('#page-prob').style.display = '';
    $('#page-expl').classList.toggle('hide-sm', narrow && which !== 'expl');
    $('#page-prob').classList.toggle('hide-sm', narrow && which !== 'prob');
  }
  if (isAsk) requestAnimationFrame(() => requestAnimationFrame(() => {
    // Opening Ask must not drop the page mid-sentence: the ask page is brought
    // to the top of the window, and the box is focused without scrolling.
    const el = $('#page-ask');
    if (el) {
      const top = el.getBoundingClientRect().top + window.scrollY - 10;
      window.scrollTo(0, Math.max(0, top));
    }
    const i = $('#ask-input');
    if (i) { try { i.focus({ preventScroll: true }); } catch (e) { i.focus(); } }
  }));
}
$$('#mtabs button, #rail button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));


/* ---------- the chat: answers from this lecture, with the line they came from ---------- */
const chat = { lec: null, history: [], busy: false, lastLine: null };

/* The lecture's own language. Everything the ask tab says about itself is in
   that language: an English lecture is answered, labelled and prompted in
   English, an Arabic one exactly as before. */
function lecEn(lec) { return !!lec && lec.lang === 'en'; }

const ASK_COPY = {
  ar: {
    lede: 'اسأل بالمصري عادي. الرد بييجي من كلام المحاضرة بس، وتحت كل رد السطر اللي جاوب منه.',
    ph: 'اسأل أي حاجة عن المحاضرة',
    ask: 'اسأل',
    hint: 'جرّب واحد من دول',
    note: 'Answers come from these only. Nothing outside the notebook is used.',
    side: 'مش سؤال عن المحاضرة؟ كلّمني في أي حاجة',
    clearAsked: 'امسح الأسئلة',
    clearDone: 'الأسئلة اتمسحت.',
    whoMe: 'إنت',
    whoLec: 'المحاضرة',
    open: 'افتح الدفتر على السطر',
    chips: [
      ['لخّص المحاضرة في سبع نقط', 'لخّص المحاضرة'],
      ['اعملي امتحان من المحاضرة: خمس أسئلة قصيرة وإجاباتها', 'اعملي امتحان'],
      ['فسّر الجزء ده', 'فسّر الجزء ده'],
      ['إيه المصطلحات الجديدة اللي في المحاضرة؟', 'إيه المصطلحات الجديدة']
    ]
  },
  en: {
    lede: 'Ask in plain English. The lecture answers first, the line it came from sits under the answer, and an answer that went outside the lecture says so.',
    ph: 'Ask anything about this lecture',
    ask: 'Ask',
    hint: 'Try one of these',
    note: 'Answers come from these only. Nothing outside the notebook is used.',
    side: 'Not about this lecture? Talk to me about anything',
    clearAsked: 'Clear these',
    clearDone: 'The kept questions are gone.',
    whoMe: 'You',
    whoLec: 'Lecture',
    open: 'Open the notebook at this line',
    chips: [
      ['Summarise the lecture in seven points', 'Summarise the lecture'],
      ['Make a quiz from the lecture: five short questions with answers', 'Make a quiz'],
      ['Explain this part', 'Explain this part'],
      ['What are the new terms in this lecture?', 'New terms in this lecture']
    ]
  }
};
function askCopy(lec) { return ASK_COPY[lecEn(lec || chat.lec) ? 'en' : 'ar']; }

/* The ask page's own words follow the lecture, every time a lecture is opened. */
function paintAskCopy(lec) {
  const c = askCopy(lec);
  const lede = document.querySelector('#page-ask .ask-lede');
  if (lede) lede.textContent = c.lede;
  const input = $('#ask-input');
  if (input) input.placeholder = c.ph;
  const send = $('#ask-form button[type="submit"]') || $('#ask-form button');
  if (send) send.textContent = c.ask;
  const hint = document.querySelector('#chat-empty .ask-hint');
  if (hint) hint.textContent = c.hint;
  const quick = $('#chat-quick');
  if (quick) quick.innerHTML = c.chips.map(([q, label]) => '<button type="button" data-q="' + escapeHtml(q) + '">' + escapeHtml(label) + '</button>').join('');
  const note = document.querySelector('#ask-side .side-note');
  if (note) note.textContent = c.note;
  const side = document.querySelector('#ask-side .side-chat');
  if (side) side.innerHTML = escapeHtml(c.side) + ' <span aria-hidden="true">&rsaquo;</span>';
  const clear = $('#ask-asked-clear');
  if (clear) clear.textContent = c.clearAsked;
}

/* ---------- the questions he asked, kept for the night before the exam ----------
   Every question that got an answer is kept with that answer and the line it
   came from, per lecture, on this laptop. It works with no connection because
   it is only ever read back from here. */
const ASKED_KEY = 'draft.asked';

function askedAll() {
  try { const v = JSON.parse(localStorage.getItem(ASKED_KEY) || '{}'); return (v && typeof v === 'object') ? v : {}; }
  catch (e) { return {}; }
}
function askedFor(lec) {
  const all = askedAll();
  return (lec && Array.isArray(all[lec.id])) ? all[lec.id] : [];
}
function keepAsked(lec, rec) {
  if (!lec || !rec || !rec.q) return;
  const all = askedAll();
  const list = Array.isArray(all[lec.id]) ? all[lec.id] : [];
  const i = list.findIndex(x => x && x.q === rec.q);
  if (i >= 0) list.splice(i, 1);
  list.unshift({
    q: String(rec.q).slice(0, 300),
    a: String(rec.a || '').slice(0, 600),
    at: String(rec.at || ''),
    line: String(rec.line || '').slice(0, 400),
    ts: Date.now()
  });
  all[lec.id] = list.slice(0, 40);
  try { localStorage.setItem(ASKED_KEY, JSON.stringify(all)); } catch (e) {}
  paintAsked(lec);
}
function paintAsked(lec) {
  const box = $('#ask-asked');
  if (!box) return;
  const list = askedFor(lec);
  const n = $('#ask-asked-n');
  if (n) n.textContent = String(list.length);
  box.hidden = !list.length;
  const host = $('#ask-asked-list');
  if (!host) return;
  host.innerHTML = list.slice(0, 8).map((x, i) =>
    '<button type="button" class="asked-row" data-asked="' + i + '">' +
      '<span class="q" dir="auto">' + escapeHtml(x.q) + '</span>' +
      (x.at ? '<span class="m" dir="ltr">REC ' + escapeHtml(x.at) + '</span>' : '') +
      (x.a ? '<span class="a" dir="auto">' + escapeHtml(x.a.length > 110 ? x.a.slice(0, 110) + '…' : x.a) + '</span>' : '') +
    '</button>').join('');
  host.querySelectorAll('[data-asked]').forEach((b) => {
    b.addEventListener('click', () => {
      const x = list[Number(b.dataset.asked)];
      if (!x) return;
      if (x.line) showLineInBook(lec, x.line);
      const input = $('#ask-input');
      if (input && !x.line) { input.value = x.q; input.focus(); }
    });
  });
}

/* The answer that just landed is the one worth keeping. */
function rememberLast(lec) {
  const b = document.querySelector('#chat-log .msg.bot:last-child .bubble');
  const a = b ? (b.innerText || '').trim() : '';
  if (!a || !chat.lastQ) return;
  const line = chat.lastLine || {};
  keepAsked(lec, { q: chat.lastQ, a, at: line.at, line: line.text });
}

function chatReset(lec) {
  chat.lec = lec || null;
  chat.history = [];
  chat.busy = false;
  chat.lastLine = null;
  const log = $('#chat-log');
  if (log) log.innerHTML = '';
  const empty = $('#chat-empty');
  if (empty) empty.style.display = '';
  paintAskCopy(lec);
  paintAsked(lec);
  paintKeynote();
}

function paintKeynote() {
  const n = $('#ask-keynote');
  // The key is our own fallback, not something a visitor is asked for: it only
  // appears when the page is opened with #key.
  if (n) n.hidden = !(location.hash === '#key' && !hasKey());
}

function chatBubble(role) {
  const log = $('#chat-log');
  if (!log) return null;
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  const c = askCopy(chat.lec);
  if (role === 'me') {
    el.innerHTML = '<div class="who">' + escapeHtml(c.whoMe) + '</div><div class="bubble" dir="auto"></div>';
  } else {
    el.innerHTML = '<div class="who">' + escapeHtml(c.whoLec) + '</div><div class="bubble" dir="auto"></div><div class="src"></div>';
  }
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function chatSource(box, lec, line) {
  if (!box) return;
  if (!line) { box.innerHTML = ''; return; }
  chat.lastLine = line;
  box.innerHTML = '';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'srcline';
  const c = askCopy(lec);
  b.setAttribute('dir', lecEn(lec) ? 'ltr' : 'rtl');
  b.innerHTML = '<span class="chip" dir="ltr">REC ' + escapeHtml(line.at || '') + '</span>' +
    '<span class="t" dir="' + (lecEn(lec) ? 'ltr' : 'rtl') + '">' + escapeHtml(c.open) + '</span>';
  b.addEventListener('click', () => { nav('book', { lec: lec.id }); showLineInBook(lec, line.text); });
  box.appendChild(b);
}

/* The refusal the model is allowed to write, and the one thing the app must
   never show: a denial while the lecture's own lines are in its hand. */
/* An answer is read line by line. Each line is its own paragraph, in the
   direction its own words ask for, so an Arabic sentence that carries a Latin
   term keeps its order and a numbered item keeps its number at its own start. */
function chatHtml(text) {
  const lines = String(text || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return '';
  return lines.map((line) => {
    const m = line.match(/^([\d\u0660-\u0669]+)([.)\-])\s*/);
    const head = m ? '<span class="qn" dir="ltr">' + m[1] + m[2] + '</span>' : '';
    // The lecture's own «الـ» prefix carries a tatweel, which some fonts draw
    // as two bare strokes at chat size. The word is the same without it.
    const rest = (m ? line.slice(m[0].length) : line).replace(/\u0640/g, '');
    // The line's own first strong letter decides its direction, so a line that
    // happens to carry several Latin terms stays an Arabic line.
    const first = (rest.match(/[A-Za-z]|[\u0600-\u06FF]/) || [''])[0];
    const dir = /[\u0600-\u06FF]/.test(first) ? 'rtl' : 'ltr';
    return '<p class="aline" dir="' + dir + '">' + head + escapeHtml(rest) + '</p>';
  }).join('');
}

const REFUSAL_RE = /(المحاضرة مش بتتكلم عن ده|This lecture doesn't cover that)/i;
function isRefusal(t) { return REFUSAL_RE.test(String(t || '')); }

async function chatAsk(q) {
  const lec = chat.lec || window.__curLec || lastLecture();
  if (!lec || !q || chat.busy) return;
  chat.busy = true;
  chat.lastQ = q;
  chat.lastLine = null;
  const empty = $('#chat-empty'); if (empty) empty.style.display = 'none';
  const btn = $('#ask-form button'); if (btn) btn.disabled = true;
  const input = $('#ask-input'); if (input) input.value = '';

  const me = chatBubble('me');
  if (me) me.querySelector('.bubble').textContent = q;
  chat.history.push({ role: 'user', parts: [{ text: q }] });

  const a = chatBubble('bot');
  const body = a && a.querySelector('.bubble');
  const src = a && a.querySelector('.src');
  a && a.classList.add('streaming');

  const finish = () => { chat.busy = false; if (btn) btn.disabled = false; a && a.classList.remove('streaming'); };
  const say = (t) => { if (body) body.innerHTML = chatHtml(t); };
  // The line under an answer only ever carries a line that exists. No label
  // without one: an empty "from the lecture" box is worse than no box.
  const keepSrc = (line) => {
    if (line && line.at && line.text) { chatSource(src, lec, { text: String(line.text).trim(), at: line.at }); return; }
    if (src) src.innerHTML = '';
  };
  const note = (t) => {
    if (!src) return;
    const n = document.createElement('span');
    n.className = 'nosrc';
    n.setAttribute('dir', 'auto');
    n.textContent = t;
    n.style.display = 'block';
    n.style.marginTop = '6px';
    src.appendChild(n);
  };

  const en = lecEn(lec);
  const instruction = isInstruction(q);
  // A lecture is short, so the whole of it goes to the model: retrieval can no
  // longer hide the line that answers the question.
  const near = lectureContext(q);

  if (!near.length) {
    say(en ? 'Nothing was captured for this lecture, so there is nothing to answer from.'
           : 'المحاضرة دي مفيهاش سطور متسجلة، فمفيش حاجة أجاوب منها.');
    finish();
    return;
  }

  // No key: the proxy answers, and if it will not, the lecture answers itself.
  if (!hasKey()) {
    let down = '';
    try {
      let r = await askProxy({
        system: systemPrompt(lec, near, { instruction }),
        question: q,
        temperature: 0.2,
        maxOutputTokens: 900,
        timeoutMs: 12000
      });
      let cut = (r && r.ok && r.text) ? splitCitation(r.text) : null;
      // A denial while the lines are in front of the model is not an answer:
      // ask once more, plainly, and then answer from the lines ourselves.
      if (!cut || isRefusal(cut.text)) {
        const r2 = await askProxy({
          system: systemPrompt(lec, near, { instruction, insist: true }),
          question: q,
          temperature: 0.1,
          maxOutputTokens: 900,
          timeoutMs: 12000
        });
        if (r2 && r2.ok && r2.text) {
          const c2 = splitCitation(r2.text);
          if (!isRefusal(c2.text)) { cut = c2; r = r2; }
        }
      }
      if (cut && cut.text && !isRefusal(cut.text)) {
        say(cut.text);
        chat.history.push({ role: 'model', parts: [{ text: cut.text }] });
        const lines = usedLines((r.used && r.used.length) ? r.used : cut.used, near);
        if (lines.length) { keepSrc(lines[0]); note(byLabel(lec, 'model')); }
        else { keepSrc(null); note(byLabel(lec, 'outside')); }
        finish();
        return;
      }
      down = en
        ? 'The model would not answer from the lines, so this is the lecture itself.'
        : 'الموديل مردّش من السطور، فدي سطور المحاضرة نفسها.';
    } catch (e) {
      const why = String((e && e.message) || e);
      down = why === 'proxy-timeout'
        ? (en ? 'The network is not answering, so this is the lecture itself.' : 'الشبكة مش بترد، فدي سطور المحاضرة نفسها.')
        : (en ? 'No connection, so this is the lecture itself.' : 'مفيش اتصال، فدي سطور المحاضرة نفسها.');
    }
    // Whatever the network did, this tab still answers from the lecture itself.
    const local = localAnswer(q, near, { instruction, en });
    say(local.text);
    chat.history.push({ role: 'model', parts: [{ text: local.text }] });
    keepSrc(local.line);
    if (down) note(down);
    note(byLabel(lec, 'lines'));
    finish();
    return;
  }

  let acc = '';
  const paint = () => {
    if (!body) return;
    body.innerHTML = isoText(acc.replace(/\[\[[\d,\s]+\]\]/g, '').trim());
    const log = $('#chat-log'); if (log) log.scrollTop = log.scrollHeight;
  };
  try {
    await streamAnswer({
      lec, lines: near,
      history: chat.history.slice(0, -1),
      question: q,
      instruction,
      onToken: (t) => { acc += t; paint(); }
    });
    let { text, used } = splitCitation(acc);
    if (isRefusal(text)) {
      // Same rule as the proxy path: never a denial with the lines in hand.
      const local = localAnswer(q, near, { instruction, en });
      text = local.text;
      say(text);
      keepSrc(local.line);
      note(byLabel(lec, 'lines'));
    } else {
      say(text || (en ? 'No answer came back. Ask again.' : 'مفيش رد. جرّب تسأل تاني.'));
      const usedOk = usedLines(used, near);
      if (usedOk.length) { keepSrc(usedOk[0]); note(byLabel(lec, 'model')); }
      else { keepSrc(null); note(byLabel(lec, 'outside')); }
    }
    chat.history.push({ role: 'model', parts: [{ text }] });
  } catch (e) {
    const why = String((e && e.message) || e);
    if (body) {
      body.textContent = why === 'no-key'
        ? 'محتاج مفتاح Gemini. حطّه في الخانة اللي فوق في نفس التاب.'
        : (navigator.onLine === false
          ? 'مفيش نت، والشات محتاج نت. باقي الأبلكيشن شغال عادي.'
          : why === 'all-models'
            ? 'جوجل مش بترد دلوقتي: كل الموديلات اللي جرّبناها رفضت. جرّب تاني بعد شوية.'
            : (why.indexOf('http-') === 0
              ? 'جوجل رفضت الطلب (' + why.slice(5) + ')' + ((e && e.detail) ? ' — ' + e.detail : '')
              : 'الشات مش عارف يوصل (' + why + ').'));
    }
    if (src) src.innerHTML = '<span class="nosrc">' + (why.indexOf('http-') === 0 ? 'Google رفضت المفتاح (' + escapeHtml(why.slice(5)) + ')' : 'من غير رد') + '</span>';
  }
  finish();
}

/* ---------- امتحني: an exam from the lecture, answers kept back ---------- */
const quiz = { busy: false };

/* The model is asked for numbered questions with the answer on the next line.
   Whatever comes back is split on that shape; a line that is not numbered stays
   with the question above it, so a wrapped question is not cut in half. */
function quizCards(text) {
  const lines = String(text || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
  const cards = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(/^(?:س|سؤال|Q|Question)?\s*([\d\u0660-\u0669]+)\s*[.):\-]\s*(.+)$/);
    if (m) {
      if (cur) cards.push(cur);
      // The answer is often on the same line, after a marker: split it off.
      const rest = m[2];
      const split = rest.match(/^(.*?)(?:\s*[—–-]\s*)?(?:الإجابة|الاجابة|الجواب|ج|A|Answer)\s*[:：]\s*(.+)$/);
      cur = split ? { q: split[1].trim(), a: split[2].trim() } : { q: rest.trim(), a: '' };
      continue;
    }
    const ans = line.match(/^(?:[•\-–—]\s*)?(?:الإجابة|الاجابة|الجواب|جواب|ج|A|Answer)\s*[\d\u0660-\u0669]*\s*[:：.\-)]?\s*(.+)$/);
    if (ans && cur && !cur.a) { cur.a = ans[1].trim(); continue; }
    // The answer is normally the next line, with no marker at all.
    if (cur && !cur.a) { cur.a = line.replace(/^(?:[•\-–—]\s*)/, '').trim(); continue; }
    if (cur && cur.a) { cur.a += ' ' + line; }
  }
  if (cur) cards.push(cur);
  // Anything still carrying an inline marker is split here, whatever shape it came in.
  for (const c of cards) {
    if (c.a) continue;
    const m = c.q.match(/^(.*?)\s*(?:الإجابة|الاجابة|الجواب)\s*[:：]\s*(.+)$/);
    if (m) { c.q = m[1].trim(); c.a = m[2].trim(); }
  }
  return cards.filter(c => c.q && c.q.length > 4);
}

function quizHtml(text) {
  const cards = quizCards(text);
  if (cards.length < 2) return isoText(text);
  return '<div class="quizbox">' + cards.map((c, i) =>
    '<div class="qcard"><div class="qq"><span class="qn" dir="ltr">' + (i + 1) + '.</span> ' + isoText(c.q) + '</div>' +
    (c.a ? '<button type="button" class="reveal">اعرض الإجابة</button><div class="qa" hidden>' + isoText(c.a) + '</div>' : '') +
    '</div>').join('') + '</div>';
}

function wireQuiz(box) {
  if (!box) return;
  box.querySelectorAll('.reveal').forEach(b => b.addEventListener('click', () => {
    const a = b.nextElementSibling;
    if (!a) return;
    a.hidden = false;
    b.remove();
  }));
}

async function startQuiz() {
  const lec = chat.lec || window.__curLec || lastLecture();
  if (!lec || quiz.busy) return;
  quiz.busy = true;
  const btn = $('#quiz-start');
  if (btn) btn.disabled = true;
  const empty = $('#chat-empty'); if (empty) empty.style.display = 'none';
  const me = chatBubble('me');
  if (me) me.querySelector('.bubble').textContent = 'امتحني';
  const a = chatBubble('bot');
  const body = a && a.querySelector('.bubble');
  if (a) a.classList.add('streaming');
  const near = lectureContext('امتحان');
  if (body) body.innerHTML = isoText('بجهز خمس أسئلة من المحاضرة…');
  const question = 'اعمل خمس أسئلة قصيرة من المحاضرة، كل سؤال في سطر، وإجابته في السطر اللي بعده.';
  let text = '';
  if (!hasKey() && near.length) {
    try {
      const r = await askProxy({ system: systemPrompt(lec, near, { instruction: true }), question, temperature: 0.3, maxOutputTokens: 900, timeoutMs: 12000 });
      if (r && r.ok && r.text) text = splitCitation(r.text).text;
    } catch (e) {}
  }
  if (!text && near.length) {
    try {
      let acc = '';
      await streamAnswer({ lec, lines: near, history: [], question, instruction: true, onToken: (t) => { acc += t; } });
      text = splitCitation(acc).text;
    } catch (e) {}
  }
  if (!text) {
    const local = localAnswer('اعمل امتحان من المحاضرة', near, { instruction: true, en: lecEn(lec) });
    text = local.text;
  }
  if (body) { body.innerHTML = quizHtml(text); wireQuiz(body); }
  chat.history.push({ role: 'user', parts: [{ text: 'امتحني' }] });
  chat.history.push({ role: 'model', parts: [{ text }] });
  if (a) a.classList.remove('streaming');
  const log = $('#chat-log'); if (log) log.scrollTop = log.scrollHeight;
  quiz.busy = false;
  if (btn) btn.disabled = false;
}

const qs = $('#quiz-start');
if (qs) qs.addEventListener('click', () => startQuiz());

$('#ask-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#ask-input');
  const q = (box.value || '').trim();
  if (!q) return;
  // A key pasted into the box is a key, not a question: save it and say so.
  if (/^AIza[0-9A-Za-z_\-]{30,}$/.test(q)) {
    setKey(q);
    box.value = '';
    paintKeyState();
    toast('المفتاح اتحفظ على اللابتوب ده.');
    return;
  }
  chatAsk(q).then(() => rememberLast(chat.lec));
});

$('#chat-quick').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  let q = b.dataset.q || b.textContent.trim();
  if (b.dataset.q === 'فسّر الجزء ده') {
    const line = chat.lastLine || (contextLines('', 1)[0] || null);
    if (line) q = 'فسّر السطر ده من المحاضرة: «' + line.text + '»';
  }
  chatAsk(q).then(() => rememberLast(chat.lec));
});

$('#ask-asked-clear').addEventListener('click', () => {
  const lec = chat.lec;
  if (!lec) return;
  const all = askedAll();
  delete all[lec.id];
  try { localStorage.setItem(ASKED_KEY, JSON.stringify(all)); } catch (e) {}
  paintAsked(lec);
  toast(askCopy(lec).clearDone);
});

/* ---------- settings: the key ---------- */
function paintKeyState() {
  // The way back out of Settings says where it actually goes: the open lecture
  // if there is one, otherwise the start.
  const back = $('#set-back');
  if (back) {
    const l = lectures().find(x => x.id === selLecId);
    back.textContent = l ? 'Back to the lecture' : 'Back to the start';
    back.dataset.go = l ? 'book' : 'home';
  }
  const el = $('#key-state');
  if (!el) return;
  const k = getKey();
  el.textContent = k
    ? 'Key saved, ending ' + keyTail() + '. Stored in this browser on this laptop.'
    : 'No key saved. The chat answers from the lecture\u2019s own lines until one is.';
  paintKeynote();
}
$('#key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = ($('#f-key').value || '').trim();
  if (!v) { toast('Paste a key first.'); return; }
  setKey(v);
  $('#f-key').value = '';
  paintKeyState();
  toast(keyLooksRight(v) ? 'Key saved on this laptop.' : 'Key saved, but it does not look like a Gemini key. Try "Check the key".');
});
const kc = $('#key-check');
if (kc) kc.addEventListener('click', async () => {
  const out = $('#key-check-out');
  if (out) out.textContent = 'بنسأل جوجل…';
  const r = await checkKey();
  if (out) {
    if (r.ok) {
      out.innerHTML = isoText('المفتاح شغال من اللابتوب ده، والموديل ' + r.model + ' بيرد.');
    } else {
      const head = 'جوجل ردت بـ ' + (r.status > 0 ? r.status : 'خطأ في الاتصال') +
        (r.model ? ' على ' + r.model : '');
      const hint = (r.status === 400 || r.status === 401 || r.status === 403)
        ? 'المفتاح نفسه مش مقبول. جرّب مفتاح جديد من AI Studio.'
        : 'دي مش مشكلة مفتاح: الموديلات مش متاحة دلوقتي. جرّب تاني بعد شوية.';
      out.innerHTML = isoText(head) + (r.message ? '<br>' + isoText(r.message) : '') +
        (hint ? '<br>' + isoText(hint) : '');
    }
  }
});
$('#key-clear').addEventListener('click', () => {
  clearKey();
  paintKeyState();
  toast('Key removed.');
});
/* The key screen is not part of the app a visitor sees. It stays for our own
   testing, behind #key, and the per-browser key path keeps working from there. */
if (location.hash === '#key') setTimeout(() => nav('set'), 0);

/* A key can also arrive in the link itself: #k=<key>. One tap and he is done.
   It is saved in the same place the settings field saves it, and the fragment is
   stripped from the address bar so it is left neither in the URL nor in history.
   A fragment never reaches a server, so it cannot land in a log. */
(function keyFromLink() {
  const m = /(?:^#|[#&])(?:k|key|apikey|gemini)=([^&]+)/i.exec(location.hash || '');
  if (!m) return;
  let v = '';
  try { v = decodeURIComponent(m[1]).trim(); } catch (e) { v = m[1].trim(); }
  if (!v) return;
  setKey(v);
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) {}
  paintKeyState();
  toast('المفتاح اتحفظ من اللينك.');
})();

/* The proxy needs the words too: it is the same instruction the keyed path sends. */
function generalSystemPrompt() {
  return [
    'إنت مساعد جوه أبلكيشن دراسة اسمه Datum. الطالب بيسألك في أي حاجة، مش عن محاضرة معيّنة.',
    'بتتكلم مصري زي الطالب. الرد قصير ومفيد، من غير حشو.',
    'مهم: ده شات عام. ممنوع تقول إن الإجابة جاية من المحاضرة أو من الدفتر، وممنوع تدّعي إنك بتقرا محاضرة.',
    'لو السؤال عن محتوى محاضرة معيّنة، قول له إن ده مكانه تاب المحاضرة نفسه، وجاوب على قد اللي تعرفه بشكل عام بس.',
    'لو في صور أو ملفات مرفقة، اتكلم عن اللي فيها بالظبط.'
  ].join('\n');
}

/* The lines from contextLines() carry their time as `at`, not as src/t0. Pick
   the one the answer leans on, and never invent a time that is not there. */
function bestLine(lines, text) {
  const words = new Set((String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
  const scored = (lines || []).map((l, i) => {
    const lw = (String(l.text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    let hits = 0;
    lw.forEach(w => { if (words.has(w)) hits += 1; });
    return { l, i, hits };
  }).sort((a, b) => b.hits - a.hits || a.i - b.i);
  if (!scored.length) return null;
  const withTime = scored.find(x => x.l.at && x.l.at !== '00:00');
  return (withTime || scored[0]).l;
}

/* ---------- the general chat: anything, and never dressed up as the lecture ---------- */
const GKEY = 'draft.gchat';
const gchat = { history: [], busy: false };

/* ---------- threads: one log per chat, all of them kept ----------
   A chat is a list of messages with a name taken from its first question. The
   panel shows the open one and lists the rest, one click away. Nothing here
   decides whether a chat knows about the open lecture: that stays the app's
   single behaviour until he settles it. */
const THREADS_KEY = 'draft.threads';
const THREAD_CUR = 'draft.thread';

function threadsSave(list) {
  try { localStorage.setItem(THREADS_KEY, JSON.stringify(list.slice(-60))); } catch (e) {}
}
function threadTitle(msgs) {
  const first = (msgs || []).find(m => m.role === 'me' && (m.text || '').trim());
  const t = first ? String(first.text).trim().replace(/\s+/g, ' ') : '';
  if (!t) return 'محادثة جديدة';
  return t.length > 34 ? t.slice(0, 34) + '…' : t;
}
function threadsAll() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(THREADS_KEY) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  if (!list.length) {
    // The log the app kept before threads existed becomes the first chat.
    let old = [];
    try { old = JSON.parse(localStorage.getItem(GKEY) || '[]'); } catch (e) { old = []; }
    if (Array.isArray(old) && old.length) {
      list = [{ id: 't-' + Date.now().toString(36), title: threadTitle(old), at: new Date().toISOString(), msgs: old }];
      threadsSave(list);
      try { localStorage.removeItem(GKEY); } catch (e) {}
    }
  }
  return list;
}
function threadCur() {
  let id = '';
  try { id = localStorage.getItem(THREAD_CUR) || ''; } catch (e) {}
  const list = threadsAll();
  if (id && list.some(t => t.id === id)) return id;
  return list.length ? list[0].id : '';
}
function threadSet(id) { try { localStorage.setItem(THREAD_CUR, id); } catch (e) {} }
function threadNew() {
  const list = threadsAll();
  const t = { id: 't-' + Date.now().toString(36), title: 'محادثة جديدة', at: new Date().toISOString(), msgs: [] };
  list.unshift(t);
  threadsSave(list);
  threadSet(t.id);
  paintThreads();
  paintGChat();
  const box = $('#gask-input');
  if (box) box.focus();
}
function paintThreads() {
  const box = $('#thread-list');
  if (!box) return;
  const list = threadsAll();
  const cur = threadCur();
  box.innerHTML = list.map(t => {
    const when = t.at ? new Date(t.at) : null;
    const stamp = when && !isNaN(when) ? when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    return '<button type="button" class="thread-chip' + (t.id === cur ? ' on' : '') + '" data-thread="' + escapeHtml(t.id) + '">' +
      '<span class="tt" dir="auto">' + escapeHtml(t.title || 'محادثة جديدة') + '</span>' +
      '<span class="tm">' + escapeHtml(stamp) + '</span></button>';
  }).join('');
  box.querySelectorAll('[data-thread]').forEach(b => b.addEventListener('click', () => {
    threadSet(b.dataset.thread);
    paintThreads();
    paintGChat();
  }));
}
function gchatStored() {
  const t = threadsAll().find(x => x.id === threadCur());
  return t && Array.isArray(t.msgs) ? t.msgs : [];
}
function gchatSave(list) {
  const all = threadsAll();
  let id = threadCur();
  let t = all.find(x => x.id === id);
  if (!t) {
    t = { id: 't-' + Date.now().toString(36), title: 'محادثة جديدة', at: new Date().toISOString(), msgs: [] };
    all.unshift(t);
    threadSet(t.id);
  }
  t.msgs = list.slice(-40);
  t.at = new Date().toISOString();
  if (!t.title || t.title === 'محادثة جديدة') t.title = threadTitle(t.msgs);
  threadsSave(all);
}
function gchatBubble(role, text, files) {
  const log = $('#gchat-log');
  if (!log) return null;
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  el.innerHTML = role === 'me'
    ? '<div class="who">إنت</div><div class="bubble" dir="auto"></div>'
    : '<div class="who">شات عام</div><div class="bubble" dir="auto"></div>';
  el.querySelector('.bubble').innerHTML = isoText(text || '');
  if (files && files.length) {
    const strip = document.createElement('div');
    strip.className = 'sent-files';
    files.forEach(f => {
      if (f.thumb) {
        const img = document.createElement('img');
        img.src = f.thumb;
        img.alt = f.name || 'attachment';
        strip.appendChild(img);
      } else {
        const chip = document.createElement('span');
        chip.className = 'sent-file';
        chip.textContent = f.name || 'file';
        strip.appendChild(chip);
      }
    });
    el.appendChild(strip);
  }
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}
function paintGChat() {
  const log = $('#gchat-log');
  if (!log) return;
  log.innerHTML = '';
  const stored = gchatStored();
  gchat.history = stored.map(m => ({ role: m.role === 'me' ? 'user' : 'model', parts: [{ text: m.text }] }));
  stored.forEach(m => gchatBubble(m.role, m.text, m.files));
  paintThreads();
  // A chat opens at its newest message, not at its beginning.
  log.scrollTop = log.scrollHeight;
  const empty = $('#gchat-empty');
  if (empty) empty.style.display = stored.length ? 'none' : '';
  const n = $('#gchat-keynote');
  if (n) n.hidden = !(location.hash === '#key' && !hasKey());
}
function gchatRecord(role, text, files) {
  const list = gchatStored();
  list.push({ role, text, files: (files || []).map(f => ({ name: f.name, kind: f.kind, thumb: f.thumb })), at: new Date().toISOString() });
  gchatSave(list);
}
async function gchatAsk(q, files) {
  const attached = files || [];
  if ((!q && !attached.length) || gchat.busy) return;
  gchat.busy = true;
  const empty = $('#gchat-empty'); if (empty) empty.style.display = 'none';
  const input = $('#gask-input'); if (input) input.value = '';
  const btn = $('#gask-form button[type="submit"]'); if (btn) btn.disabled = true;
  const shown = attached.map(f => ({ name: f.name, kind: f.kind, thumb: f.thumb }));
  gchatBubble('me', q, shown);
  gchatRecord('me', q, shown);
  clearFiles();
  const a = gchatBubble('bot', '');
  const body = a && a.querySelector('.bubble');
  if (a) a.classList.add('streaming');
  let acc = '';
  const plain = (t) => String(t || '').replace(/\*\*/g, '').replace(/`/g, '');
  const paint = () => { if (body) body.innerHTML = isoText(plain(acc)); const log = $('#gchat-log'); if (log) log.scrollTop = log.scrollHeight; };
  const parts = attached.map(f => f.part).filter(Boolean);
  try {
    if (parts.length || !hasKey()) {
      // No key, or files to carry: the proxy answers for anyone.
      const r = await askProxy({
        system: generalSystemPrompt(),
        question: q,
        parts,
        temperature: 0.7,
        maxOutputTokens: 900,
        timeoutMs: 15000
      });
      if (!r || !r.ok) throw proxyError(r);
      acc = String(r.text || '');
      paint();
    } else {
      await streamGeneral({
        history: gchat.history.slice(-12),
        question: q,
        onToken: (t) => { acc += t; paint(); }
      });
    }
    if (body && !acc.trim()) body.innerHTML = isoText('مفيش رد. جرّب تسأل تاني.');
    gchat.history.push({ role: 'user', parts: [{ text: q }] });
    gchat.history.push({ role: 'model', parts: [{ text: acc }] });
    gchatRecord('bot', plain(acc).trim());
  } catch (e) {
    const why = String((e && e.message) || e);
    const detail = (e && e.detail) ? ' — ' + e.detail : '';
    const msg = why === 'no-key' ? 'محتاج مفتاح Gemini.'
      : (navigator.onLine === false ? 'مفيش نت، والشات العام محتاج نت.'
        : why === 'all-models'
          ? 'جوجل مش بترد دلوقتي: كل الموديلات اللي جرّبناها رفضت. جرّب تاني بعد شوية.' + (detail ? ' (' + (e && e.detail ? e.detail : '') + ')' : '')
          : why === 'proxy-unreachable' || why === 'proxy-timeout' || why.indexOf('proxy-http') === 0
            ? 'الشات مش شغال دلوقتي: السيرفر اللي بيوصله لجوجل مش بيرد. باقي الأبلكيشن شغال عادي، وجرّب تاني بعد شوية.'
            : (why.indexOf('http-') === 0
              ? 'جوجل رفضت الطلب (' + why.slice(5) + ')' + detail
              : 'الشات مش عارف يوصل (' + why + ').'));
    if (body) body.innerHTML = isoText(msg);
    // A way out that does not need the question retyped.
    if (body) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'retry';
      retry.textContent = 'جرّب تاني';
      retry.addEventListener('click', () => {
        retry.remove();
        if (a && a.parentNode) a.parentNode.removeChild(a);
        gchatAsk(q, attached.slice());
      });
      body.appendChild(retry);
    }
    // The question that failed is not kept, so the history the next try sends
    // stays a clean back-and-forth instead of two questions in a row.
    const list = gchatStored();
    if (list.length && list[list.length - 1].role === 'me') { list.pop(); gchatSave(list); }
    gchat.history = list.map(m => ({ role: m.role === 'me' ? 'user' : 'model', parts: [{ text: m.text }] })).filter(m => m.parts[0].text);
  }
  if (a) a.classList.remove('streaming');
  gchat.busy = false;
  if (btn) btn.disabled = false;
}

function proxyError(r) {
  const e = new Error('proxy-' + ((r && r.status) || 0));
  e.detail = (r && r.message) || '';
  return e;
}

const newChatBtn = $('#thread-new');
if (newChatBtn) newChatBtn.addEventListener('click', () => threadNew());

const gform = $('#gask-form');
const gFiles = [];
function renderFiles() {
  const strip = $('#gask-attach-strip');
  if (!strip) return;
  strip.innerHTML = '';
  strip.hidden = !gFiles.length;
  gFiles.forEach((f, i) => {
    const box = document.createElement('div');
    box.className = 'att';
    if (f.thumb) {
      const img = document.createElement('img');
      img.src = f.thumb; img.alt = f.name || 'attachment';
      box.appendChild(img);
    }
    const label = document.createElement('span');
    label.className = 'att-name';
    label.textContent = f.name || 'file';
    box.appendChild(label);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'att-x';
    x.setAttribute('aria-label', 'Remove ' + (f.name || 'attachment'));
    x.textContent = '×';
    x.addEventListener('click', () => { gFiles.splice(i, 1); renderFiles(); });
    box.appendChild(x);
    strip.appendChild(box);
  });
}
function clearFiles() { gFiles.length = 0; renderFiles(); }
function totalBytes() { return gFiles.reduce((n, f) => n + (f.bytes || 0), 0); }

async function addFiles(list) {
  const incoming = Array.from(list || []);
  for (const file of incoming) {
    if (gFiles.length >= LIMITS.files) { toast('الحد ' + LIMITS.files + ' ملفات في الرسالة الواحدة.'); break; }
    const got = await prepare(file);
    if (got.error) { toast(got.error); continue; }
    if (totalBytes() + (got.bytes || 0) > LIMITS.totalB64) {
      toast('المرفقات كبيرة أوي مع بعض (الحد 4 ميجا). شيل واحد وجرّب تاني.');
      break;
    }
    gFiles.push(got);
  }
  renderFiles();
}

const attachBtn = $('#gask-attach');
const fileInput = $('#gask-file');
if (attachBtn && fileInput) {
  attachBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
}
const gwrapEl = $('#screen-chat .gwrap');
if (gwrapEl) {
  ['dragenter', 'dragover'].forEach(t => gwrapEl.addEventListener(t, (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    gwrapEl.classList.add('dropping');
  }));
  ['dragleave', 'dragend'].forEach(t => gwrapEl.addEventListener(t, () => gwrapEl.classList.remove('dropping')));
  gwrapEl.addEventListener('drop', (e) => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    gwrapEl.classList.remove('dropping');
    addFiles(e.dataTransfer.files);
  });
}
if (gform) gform.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#gask-input');
  const q = (box.value || '').trim();
  if (!q && !gFiles.length) return;
  if (/^AIza[0-9A-Za-z_\-]{30,}$/.test(q)) {
    setKey(q); box.value = ''; paintKeyState(); paintGChat(); toast('المفتاح اتحفظ على اللابتوب ده.');
    return;
  }
  gchatAsk(q, gFiles.slice());
});
const ginput = $('#gask-input');
if (ginput) {
  ginput.addEventListener('paste', (e) => {
    const items = (e.clipboardData && e.clipboardData.files) || [];
    if (items.length) { e.preventDefault(); addFiles(items); }
  });
}
const gquick = $('#gchat-quick');
if (gquick) gquick.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) gchatAsk(b.dataset.q || b.textContent.trim(), []);
});
const gkeyForm = $('#gask-key-form');
if (gkeyForm) gkeyForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = $('#gask-f-key');
  const v = (f && f.value || '').trim();
  if (!v) { toast('الصق المفتاح الأول.'); return; }
  setKey(v); if (f) f.value = '';
  paintKeyState(); paintGChat();
  toast(keyLooksRight(v) ? 'المفتاح اتحفظ على اللابتوب ده.' : 'المفتاح اتحفظ، بس شكله مش مفتاح Gemini. جرّب "اختبر المفتاح" في الإعدادات.');
});

/* A Gemini key is one shape. Saying so when it is pasted saves a whole round of
   "the chat cannot reach anything" later. */
function keyLooksRight(v) {
  return /^AIza[0-9A-Za-z_\-]{30,}$/.test(String(v || '').trim());
}
/* The key can be pasted right here in the Ask tab: no trip to another screen. */
const askKeyForm = $('#ask-key-form');
if (askKeyForm) askKeyForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = $('#ask-f-key');
  const v = (f && f.value || '').trim();
  if (!v) { toast('الصق المفتاح الأول.'); return; }
  setKey(v);
  if (f) f.value = '';
  paintKeyState();
  toast(keyLooksRight(v) ? 'المفتاح اتحفظ على اللابتوب ده.' : 'المفتاح اتحفظ، بس شكله مش مفتاح Gemini. جرّب "اختبر المفتاح" في الإعدادات.');
});

/* ---------- toast ---------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), 3000);
}
window.addEventListener('toast', (e) => toast(e.detail));
function escapeHtml(s) { return (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
window.__toast = toast;
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      // Ask for a new shell now and then, so a laptop left open overnight picks
      // the next build up instead of running yesterday's code.
      const ping = () => { reg.update().catch(() => {}); };
      setInterval(ping, 10 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
    }).catch(() => {});
  });
}
window.__feed = (f32) => rec && rec.engine && rec.engine._feed && rec.engine._feed(f32);
window.__flush = () => rec && rec.engine && rec.engine._flush && rec.engine._flush();

/* The product name lives in one place: change APP_NAME and the header wordmarks,
   the page title and the book spines follow. A rename also touches
   index.html (meta tags, aria-labels, the licence line) and manifest.json. */
const APP_NAME = 'Datum';
try {
  document.title = APP_NAME;
  document.querySelectorAll('.brand .word, .hero .word').forEach((e) => { e.textContent = APP_NAME; });
  const bc = document.getElementById('bc-spine');
  if (bc) bc.textContent = APP_NAME;
  document.querySelectorAll('[aria-label^="Datum"]').forEach((e) => {
    e.setAttribute('aria-label', e.getAttribute('aria-label').replace(/^Datum/, APP_NAME));
  });
} catch (e) {}

/* The right page of the ask screen: the sources this notebook holds.
   One lecture today; the notebook model takes any number. */
function renderSources(lec) {
  const box = document.querySelector('#ask-sources');
  const n = document.querySelector('#ask-side-n');
  if (!box) return;
  const secs = Number(lec && lec.duration) || 0;
  const mins = secs ? Math.max(1, Math.round(secs / 60)) + ' ' + T('min') : '';
  const segs = (lec && lec.segments ? lec.segments.length : 0);
  if (n) n.textContent = '1';
  box.innerHTML =
    '<div class="src used">' +
      '<span class="k">REC</span>' +
      '<span class="t">' + (lec && lec.title ? lec.title : 'Lecture') +
        '<span class="m">' + [mins, segs ? segs + ' ' + T('lines') : ''].filter(Boolean).join(' · ') + '</span>' +
      '</span>' +
    '</div>';
}

/* The interface has one language at a time, switched in the header. Mounted once
   the page exists; the observer in i18n.js then covers every panel that is built
   later, so a screen rendered after a click is translated as it appears. */
try { mountLang(); } catch (e) { console.warn('lang', e); }

/* ---------- first run: the stand never opens on an empty page ---------- */
(async function firstRun() {
  try {
    if (lectures().length) return;
    const D = await import('./demo.js');
    const lec = D.lecture(today());
    localStorage.setItem(KEY, JSON.stringify([lec]));
    // One sample part, so the drawings door is not an empty page either. It is
    // named a sample: nothing here pretends he traced it.
    const PKEY = 'draft.parts';
    const have = JSON.parse(localStorage.getItem(PKEY) || '[]');
    if (!Array.isArray(have) || !have.length) {
      const iso = new Date().toISOString();
      localStorage.setItem(PKEY, JSON.stringify([{
        id: 'part-sample', sample: true, name: 'Sample bracket 100 × 36',
        at: iso, date: iso.slice(0, 10), L: 100, H: 36, T: 24, unit: 'mm',
        shape: 'profile', profile: [[0,0],[100,0],[100,24],[24,24],[24,36],[0,36]],
        check: null, exported: null
      }]));
    }
    selLecId = lec.id;
    paintHome();
    nav('book', { lec: lec.id });   // over the home entry, so Back lands on the menu
    const closed = $('#book-closed'), spread = $('#book-open');
    if (closed) closed.style.display = 'none';
    if (spread) spread.style.display = 'flex';
    switchTab('expl');
  } catch (e) {}
})();


/* ---------- the source viewer: what the app actually keeps ----------
   A source is its text, not its file. The rows open the transcript with its
   timecodes, or the text an added file gave the lecture, and a line goes
   back into the notebook at that line. */
function svNorm(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

function paintSourceViewer(lec) {
  const segs = Array.isArray(lec.segments) ? lec.segments.filter(s => s && String(s.text || '').trim()) : [];
  const rows = document.querySelectorAll('#screen-lec .srow[data-src]');
  const box = document.getElementById('srcview');
  if (!box || !rows.length) return;
  const grid = document.querySelector('#screen-lec .work');
  if (grid && box.parentElement !== grid) grid.appendChild(box);
  const render = (kind) => {
    if (!segs.length) {
      box.hidden = false;
      box.innerHTML = '<div class="svh"><span>This source</span><button type="button" class="btn btn-sm" id="sv-close">Close</button></div>' +
        '<div class="svnote">This source was read for its text and the lecture keeps what it said. The original file itself is not kept in the app.</div>';
    } else {
      box.hidden = false;
      box.innerHTML = '<div class="svh"><span>' + (kind === 'REC' ? 'Lecture recording' : 'What this lecture holds') +
        '</span><span class="svn">' + segs.length + ' lines</span>' +
        '<button type="button" class="btn btn-sm" id="sv-close">Close</button></div>' +
        segs.map((sg, i) => '<button type="button" class="svline" data-line="' + i + '">' +
          '<span class="mono svt" dir="ltr">' + (sg.t0 != null ? mmss(sg.t0) : String(i + 1).padStart(2, '0')) + '</span>' +
          '<span class="svx" dir="auto">' + isoText(sg.text) + '</span></button>').join('');
    }
    const close = document.getElementById('sv-close');
    if (close) close.addEventListener('click', () => { box.hidden = true; });
    box.querySelectorAll('.svline').forEach(b => b.addEventListener('click', () => {
      const sg = segs[Number(b.dataset.line)];
      const words = svNorm((sg && sg.text) || '').split(' ').filter(Boolean);
      openBook(lec);
      if (!words.length) return;
      setTimeout(() => {
        const cover = document.getElementById('open-book');
        if (cover && cover.offsetParent !== null) cover.click();
      }, 320);
      setTimeout(() => {
        const root = document.getElementById('screen-book');
        if (!root) return;
        const els = [...root.querySelectorAll('p, li')].filter(el => el.textContent.trim().length > 8);
        let hit = null;
        for (const n of [10, 7, 5]) {
          const probe = words.slice(0, n).join(' ');
          if (!probe) continue;
          const found = els.filter(el => svNorm(el.textContent).indexOf(probe) >= 0);
          if (found.length) { found.sort((a, b) => a.textContent.length - b.textContent.length); hit = found[0]; break; }
        }
        if (!hit) return;
        hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
        hit.classList.add('sv-hit');
        setTimeout(() => hit.classList.remove('sv-hit'), 2200);
      }, 500);
    }));
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  rows.forEach(row => {
    const kind = row.dataset.src;
    row.addEventListener('click', () => render(kind));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); render(kind); } });
  });
}
