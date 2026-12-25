import { createEngine, hasGoogle, warmLocal } from './stt.js';
import { mountBook, ask, renderAsk } from './book.js';
import { partSVG } from './geometry.js';
import { parts, renamePart, rangeLabel } from './parts.js';
import { mmss } from './text.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ---------- logo mark ---------- */
const MARK = `<svg viewBox="0 0 120 120" width="100%" height="100%" aria-hidden="true">
  <path d="M14 30 H78 M14 30 V112 H96 V34" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="square"/>
  <path d="M96 6 L114 15 L96 24 L78 15 Z" fill="var(--logo-top,#FBF6EE)" stroke="currentColor" stroke-width="3.4" stroke-linejoin="round"/>
  <path d="M78 15 L96 24 L96 34 L78 25 Z" fill="currentColor"/>
  <path d="M114 15 L96 24 L96 34 L114 25 Z" fill="currentColor" opacity=".5"/>
  <path d="M78 25 L96 34" stroke="#C25A3A" stroke-width="3" fill="none"/>
</svg>`;
$$('.mark').forEach(el => { el.innerHTML = MARK; });

/* ---------- theme ---------- */
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('draft.theme', t);
  $('#theme-name') && ($('#theme-name').textContent = t === 'dark' ? 'Dark' : 'Light');
  document.querySelector('meta[name=theme-color]').setAttribute('content', t === 'dark' ? '#0B0B0C' : '#FBF6EE');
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
let drawReady = false;
function show(id) {
  $$('.screen').forEach(s => s.classList.toggle('on', s.id === 'screen-' + id));
  if (id === 'home' && typeof paintParts === 'function') paintParts();
  window.scrollTo(0, 0);
  if (id === 'draw' && !drawReady) {
    drawReady = true;
    import('./draw.js').then(m => {
      m.initDraw();
      window.__drawTheme = m.setDrawTheme;
      window.__drawTheme(document.documentElement.getAttribute('data-theme') === 'dark');
      const loop = () => { if ($('#screen-draw').classList.contains('on')) m.tick(); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
  }
}
$$('[data-go]').forEach(b => b.addEventListener('click', () => {
  const to = b.dataset.go;
  if (to === 'home') show('home');
}));
$$('#obj-draw').forEach(el => el.addEventListener('click', () => show('draw')));
$$('#obj-lec').forEach(el => el.addEventListener('click', () => {
  const last = lastLecture();
  if (last) openBook(last); else show('setup');
}));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.activeElement && document.activeElement.id === 'obj-draw') show('draw');
});

/* ---------- store ---------- */
const KEY = 'draft.lectures';
function lectures() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
function saveLecture(lec) {
  const all = lectures();
  all.unshift(lec);
  localStorage.setItem(KEY, JSON.stringify(all.slice(0, 40)));
}
function lastLecture() { return lectures()[0] || null; }

function paintHome() {
  const all = lectures();
  const last = all[0];
  if (last) {
    $('#cover-course').textContent = last.code || '';
    fitOneLine($('#cover-course'), 8.5, 6);
    const secs = Number(last.duration);
    const mins = Number.isFinite(secs) && secs > 0 ? Math.max(1, Math.round(secs / 60)) : null;
    if ($('#cover-title')) $('#cover-title').textContent = last.title || 'Lecture';
    $('#cover-date').textContent = [fmtShort(last.date), mins ? mins + ' min' : null].filter(Boolean).join(' · ');
    const term = termOf(last.date);
    if ($('#cover-term')) $('#cover-term').textContent = term;
    $('#cover-spine').textContent = last.course || 'Datum';
    $('#shelf-label').textContent = `Your shelf · ${all.length} lecture${all.length > 1 ? 's' : ''}`;
  } else {
    $('#cover-course').textContent = 'No lectures yet';
    $('#cover-date').textContent = 'Record one to begin';
    if ($('#cover-title')) $('#cover-title').textContent = 'Lectures';
  }
  paintShelf(all);
}

function paintPart() {
  const host = document.querySelector('#obj-draw .art');
  if (!host) return;
  let spec = null;
  try { spec = JSON.parse(localStorage.getItem('draft.lastPart') || 'null'); } catch (e) {}
  if (!spec) return;
  const svg = partSVG(spec, 420, 300);
  if (!svg) return;
  host.innerHTML = svg;
  const dims = $('#sheet-dims');
  if (dims) dims.textContent = `${spec.L} × ${spec.H} × ${spec.T}`;
}

function shortName(f) {
  const b = String(f || '').split(/[\\/]/).pop();
  return b.length > 26 ? b.slice(0, 23) + '…' : b;
}

function paintShelf(all) {
  const host = $('#shelf');
  const cnt = $('#lec-count');
  const n = $('#n-lec');
  if (n) n.textContent = all.length;
  if (cnt) cnt.textContent = all.length ? `${all.length} lecture${all.length === 1 ? '' : 's'}` : 'no lectures yet';
  if (!host) return;
  if (!all.length) {
    host.innerHTML = '<div class="lec-empty">Nothing here yet. Record a lecture or add one from a file, and it lands here as its own notebook, holding its own sources.</div>';
    return;
  }
  host.innerHTML = all.slice(0, 12).map(l => {
    const secs = Number(l.duration);
    const mins = Number.isFinite(secs) && secs > 0 ? Math.max(1, Math.round(secs / 60)) : null;
    const lines = Array.isArray(l.segments) ? l.segments.length : 0;
    const srcs = [];
    if (mins) srcs.push(['REC', 'Lecture recording', mins + ' min']);
    if (l.source) {
      const ext = (String(l.source).split('.').pop() || '').toLowerCase();
      const kind = ext === 'pdf' ? 'PDF' : (ext === 'pptx' ? 'DECK' : (ext === 'docx' ? 'DOC' : (ext === 'md' || ext === 'txt' ? 'NOTE' : 'FILE')));
      srcs.push([kind, shortName(l.source), lines ? lines + ' lines read' : 'imported']);
    }
    if (lines) srcs.push(['TXT', 'Transcript', lines + ' lines']);
    if (!srcs.length) srcs.push(['—', 'No sources yet', '']);
    const asked = (l.askLog || []).slice(0, 3);
    const meta = [l.code || l.course || 'Lecture', fmtBookDate(l.date), mins ? mins + ' min' : null].filter(Boolean).join(' · ');
    return `<article class="lec-card" data-id="${l.id}">
      <h3>${escapeHtml(l.title || 'Lecture')}</h3>
      <div class="lm">${escapeHtml(meta)}</div>
      <div class="srcs">${srcs.map(([k, t, m]) => `<div class="srow"><span class="k">${escapeHtml(k)}</span><span class="t">${escapeHtml(t)}</span><span class="m">${escapeHtml(m)}</span></div>`).join('')}</div>
      ${asked.length ? `<div class="asked-h">Recent answers</div>` + asked.map(a =>
        `<div class="srow"><span class="k">Q</span><span class="t">${escapeHtml(a.q)}</span><span class="m">${escapeHtml(a.cite || '')}</span></div>`).join('') : ''}
      <div class="acts"><button data-open="${l.id}">Open</button><button class="ghost" data-ask="${l.id}">Ask this lecture</button></div>
    </article>`;
  }).join('');
  host.querySelectorAll('.lec-card').forEach(el => {
    const l = all.find(x => x.id === el.dataset.id);
    if (!l) return;
    el.querySelector('h3').addEventListener('click', () => openBook(l));
    el.querySelector('[data-open]').addEventListener('click', () => openBook(l));
    el.querySelector('[data-ask]').addEventListener('click', () => askFromCard(l));
  });
}

function logAsk(q, entry) {
  const lec = window.__curLec;
  if (!lec || !q || !entry || entry.failed) return;
  let cite = '';
  try {
    const raw = JSON.stringify(entry);
    const m = raw.match(/(RECORDING|PDF|SLIDES|NOTES|DRAWING)\\s*·\\s*[^"<\\\\]{1,16}/);
    if (m) cite = m[0].replace(/\\s+/g, ' ').trim();
  } catch (e) {}
  const all = lectures();
  const hit = all.find(x => x.id === lec.id);
  if (!hit) return;
  hit.askLog = [{ q, cite, at: new Date().toISOString() }].concat(hit.askLog || []).slice(0, 3);
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, 40))); } catch (e) {}
  paintShelf(all);
}

function askFromCard(l) {
  openBook(l);
  const c = $('#book-closed'), o = $('#book-open');
  if (c) c.style.display = 'none';
  if (o) o.style.display = 'flex';
  switchTab('ask');
}

const lecAskForm = $('#lec-ask-form');
if (lecAskForm) lecAskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#lec-ask-input');
  const q = box.value.trim();
  const l = lectures()[0];
  if (!q || !l) return;
  box.value = '';
  askFromCard(l);
  const ai = $('#ask-input');
  const f = $('#ask-form');
  if (ai && f) {
    ai.value = q;
    if (f.requestSubmit) f.requestSubmit(); else f.dispatchEvent(new Event('submit', { cancelable: true }));
  }
});

/* the two areas: counted tabs, one obvious step between them */
(function areaTabs() {
  const tabs = $$('#swtabs .swtab');
  if (!tabs.length) return;
  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => x.classList.toggle('on', x === t));
    const want = t.dataset.area;
    const note = $('#area-note');
    if (note) note.textContent = want === 'lec' ? 'Every lecture keeps its own sources' : 'Every sheet keeps its own dimensions and export';
    const target = want === 'lec' ? $('#area-lec') : $('#area-dwg');
    if (target && window.matchMedia('(max-width: 880px)').matches) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
})();

$('#shelf-new') && $('#shelf-new').addEventListener('click', () => show('setup'));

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

/* ---------- the drawings: saved parts ---------- */
function paintParts() {
  const host = $('#parts');
  const list = parts();
  const cnt = $('#sheet-parts');
  const rng = $('#sheet-range');
  const nd = $('#n-dwg');
  const dc = $('#dwg-count');
  if (nd) nd.textContent = list.length;
  if (dc) dc.textContent = list.length ? `${list.length} sheet${list.length === 1 ? '' : 's'}` : 'no sheets yet';
  if (cnt) cnt.textContent = list.length ? `${list.length} part${list.length === 1 ? '' : 's'}` : 'No parts yet';
  if (rng) rng.textContent = rangeLabel(list);
  if (!host) return;
  if (!list.length) {
    host.innerHTML = '<div class="parts-empty">No parts yet. Trace a drawing and download the model, and it lands here with its outline and its size.</div>';
    return;
  }
  host.innerHTML = list.map(p => {
    const svg = partSVG({ L: p.L, H: p.H, T: p.T, profile: p.profile, shape: 'profile' }, 120, 100) || '';
    const d = p.date ? new Date(p.date + 'T00:00:00') : null;
    const when = d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    const chk = p.check ? (p.check.ok ? 'passed' : 'refused') : 'not checked';
    const exp = p.exported ? new Date(p.exported).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'never';
    return `<div class="part" data-id="${p.id}">
      <div class="thumb">${svg}</div>
      <div class="meta">
        <div class="nm">${escapeHtml(p.name || 'Part')}</div>
        <div class="dt">${escapeHtml(when)} · Open</div>
        <div class="rows">
          <div class="pr"><span class="k">Size</span><span class="t">${Math.round(p.L)} × ${Math.round(p.H)} × ${Math.round(p.T)} mm</span></div>
          <div class="pr"><span class="k">Parts</span><span class="t">1</span></div>
          <div class="pr"><span class="k">Checker</span><span class="t">${chk}</span></div>
          <div class="pr"><span class="k">Export</span><span class="t">${exp}</span></div>
        </div>
      </div>
      <button class="ren" title="Rename" data-ren="${p.id}">✎</button>
    </div>`;
  }).join('');

  host.querySelectorAll('.part').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-ren]')) return;
      localStorage.setItem('draft.openPart', el.dataset.id);
      show('draw');
    });
  });
  host.querySelectorAll('[data-ren]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const row = btn.closest('.part');
      const nm = row.querySelector('.nm');
      const p = parts().find(x => x.id === btn.dataset.ren);
      if (!p || !nm) return;
      const input = document.createElement('input');
      input.className = 'nm';
      input.value = p.name || '';
      nm.replaceWith(input);
      input.focus(); input.select();
      const done = (save) => {
        if (save) renamePart(p.id, input.value);
        paintParts();
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') done(true);
        if (ev.key === 'Escape') done(false);
      });
      input.addEventListener('blur', () => done(true));
    });
  });
}
$('#draws-new') && $('#draws-new').addEventListener('click', () => show('draw'));
paintParts();
window.addEventListener('focus', paintParts);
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
paintPart();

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
  $('#foot-right').innerHTML = 'Becomes a book — <b>' + escapeHtml([meta.course, meta.title].filter(Boolean).join(', ')) + '</b>';
  $('#rec-timer').textContent = '00:00:00';
  $('#rec-state').textContent = 'Recording';
  $('#rec-dot').style.display = '';
  $('#btn-pause').textContent = 'Pause';
  show('record');
  bootEngine();
  startClock();
}

function engineOpts() {
  return {
    lang: rec.lang,
    origin: rec.origin,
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
}

/* ---------- book ---------- */
function openBook(lec) {
  window.__curLec = lec;
  mountBook(lec);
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
  $$('#mtabs button, #rail button').forEach(b => b.classList.toggle('on', b.dataset.tab === which));
  const isAsk = which === 'ask';
  const narrow = window.matchMedia('(max-width: 820px)').matches;
  $('#page-ask').style.display = isAsk ? 'block' : 'none';
  if (isAsk) {
    $('#page-expl').classList.add('hide-sm');
    $('#page-prob').classList.add('hide-sm');
  } else {
    $('#page-expl').classList.toggle('hide-sm', narrow && which !== 'expl');
    $('#page-prob').classList.toggle('hide-sm', narrow && which !== 'prob');
  }
  if (isAsk) setTimeout(() => $('#ask-input') && $('#ask-input').focus(), 60);
}
$$('#mtabs button, #rail button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

$('#ask-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#ask-input').value.trim();
  if (!q) return;
  $('#ask-input').value = '';
  $('#page-ask').classList.add('asked');
  const rest = $('#ask-rest'); if (rest) rest.style.display = 'none';
  runAsk(q);
});
$('#ask-suggest').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $('#page-ask').classList.add('asked');
  const rest = $('#ask-rest'); if (rest) rest.style.display = 'none';
  runAsk(b.textContent);
});

async function runAsk(q) {
  const btn = $('#ask-form button');
  if (btn) btn.disabled = true;
  const pending = renderAsk({ q, pending: 'Reading the lecture…' });
  let shown = false;
  const onPct = (pct) => {
    if (!pending) return;
    if (!shown) { pending.querySelector('.t').textContent = 'Downloading the on-device model once (about 180 MB). It stays on this device and works offline after.'; shown = true; }
    pending.querySelector('.t').textContent = 'Downloading the on-device model once — ' + pct + '%. It stays on this device and works offline after.';
  };
  let entry = null;
  try {
    entry = await ask(q, onPct);
  } catch (e) {
    entry = { q, none: true, failed: true, why: (e && e.message) || String(e) };
  }
  if (pending) pending.remove();
  window.__lastEntry = entry;
  logAsk(q, entry);
  if (btn) btn.disabled = false;
  try {
    const { llmStatus } = await import('./llm.js');
    const st = $('#model-state');
    const ready = llmStatus().state === 'ready';
    if (st) {
      st.classList.toggle('on', ready);
      const lab = st.querySelector('span');
      if (lab) lab.textContent = 'on-device model · ' + (ready ? 'on' : 'off');
    }
  } catch (e) {}
  if (entry) renderAsk({ ...entry, skipQ: true });
  else renderAsk({ q, none: true, skipQ: true });
}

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
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
window.__feed = (f32) => rec && rec.engine && rec.engine._feed && rec.engine._feed(f32);
window.__flush = () => rec && rec.engine && rec.engine._flush && rec.engine._flush();

/* The product name lives in one place: change APP_NAME and the header wordmarks,
   the page title and the book spines follow. A rename also touches
   index.html (meta tags, aria-labels, the licence line) and manifest.json. */
const APP_NAME = 'Datum';
try {
  document.title = APP_NAME;
  document.querySelectorAll('.brand .word').forEach((e) => { e.textContent = APP_NAME; });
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
  const mins = secs ? Math.max(1, Math.round(secs / 60)) + ' min' : '';
  const segs = (lec && lec.segments ? lec.segments.length : 0);
  if (n) n.textContent = '1';
  box.innerHTML =
    '<div class="src used">' +
      '<span class="k">REC</span>' +
      '<span class="t">' + (lec && lec.title ? lec.title : 'Lecture') +
        '<span class="m">' + [mins, segs ? segs + ' lines' : ''].filter(Boolean).join(' · ') + '</span>' +
      '</span>' +
    '</div>';
}
