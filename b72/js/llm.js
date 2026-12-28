// The on-device model, spoken to through a worker.
// Downloaded once, kept in the browser's cache, then it works with no network,
// no key and no server. It only ever rewrites the lecture's own lines into an
// answer; it is never asked what it knows on its own.
let worker = null;
let state = 'idle';      // idle | loading | ready | failed
let device = '';
let pct = 0;
let lastError = '';
let seq = 0;
const waiting = new Map();
let onPct = null;

export function llmStatus() { return { state, device, pct, error: lastError }; }

function spawn() {
  if (worker) return worker;
  worker = new Worker(new URL('./ask-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'progress') { pct = m.pct; if (onPct) onPct(pct); return; }
    if (m.type === 'ready') { state = 'ready'; device = m.device; return; }
    if (m.type === 'tryfail') { lastError = m.error || ''; return; }
    if (m.type === 'failed') {
      state = 'failed';
      for (const [, cb] of waiting) cb({ text: '', failed: true });
      waiting.clear();
      return;
    }
    if (m.type === 'answer') {
      const cb = waiting.get(m.id);
      if (cb) { waiting.delete(m.id); cb(m); }
    }
  };
  worker.onerror = (e) => {
    // A machine that cannot hold the model lands here: say so, do not pretend.
    lastError = (e && e.message) || 'the model could not start on this device';
    state = 'failed';
    for (const [, cb] of waiting) cb({ text: '', failed: true });
    waiting.clear();
  };
  return worker;
}

export function startLLM(onProgress) {
  if (state === 'ready') return;
  onPct = onProgress || null;
  state = 'loading';
  spawn().postMessage({ type: 'load' });
}

// Answer from the lines only. { text, refused, failed }
export function answerFromLines(question, lines) {
  return new Promise((resolve) => {
    if (state === 'failed') { resolve({ text: '', refused: false, failed: true }); return; }
    const w = spawn();
    if (state === 'idle') { state = 'loading'; w.postMessage({ type: 'load' }); }
    const id = ++seq;
    waiting.set(id, (m) => {
      if (m.failed) { resolve({ text: '', refused: false, failed: true }); return; }
      const text = (m.text || '').trim();
      if (!text) { resolve({ text: '', refused: false, failed: true }); return; }
      resolve({ text, refused: /not in this lecture/i.test(text) });
    });
    w.postMessage({ type: 'ask', id, question, lines: lines.map(l => l.text || l) });
  });
}
