// The CAD model, spoken to from the page. It only writes OpenSCAD; what comes
// back is compiled and checked before anyone sees a part.
let worker = null;
let state = 'idle';   // idle | loading | ready | failed
let lastError = '';
let onProgress = null;

export function cadStatus() { return { state, error: lastError }; }

function spawn() {
  if (worker) return worker;
  worker = new Worker(new URL('./cad-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'progress' && onProgress) onProgress(m);
    else if (m.type === 'starting') { if (onProgress) onProgress({ pct: null, phase: 'starting' }); }
    else if (m.type === 'ready') state = 'ready';
    else if (m.type === 'failed') { state = 'failed'; lastError = m.message || 'the model could not start'; if (onProgress) onProgress({ phase: 'failed', message: lastError }); }
  };
  worker.onerror = (e) => {
    state = 'failed';
    lastError = (e && e.message) || 'the model could not start on this device';
    if (onProgress) onProgress({ phase: 'failed', message: lastError });
  };
  return worker;
}

export function startCAD(onProgress) {
  onProgress = onProgress || null;
  if (state === 'ready' || state === 'loading') return;
  state = 'loading';
  spawn().postMessage({ type: 'load' });
}

// Ask for a part. Resolves with the OpenSCAD text, or a plain reason why not.
export function writePart(description, onToken) {
  return new Promise((resolve) => {
    const w = spawn();
    const begin = () => {
    const onMsg = (e) => {
      const m = e.data || {};
      if (m.type === 'token' && onToken) onToken(m.text);
      if (m.type === 'answer') {
        w.removeEventListener('message', onMsg);
        if (m.failed) resolve({ ok: false, reason: m.message || 'the model could not write the part' });
        else resolve({ ok: true, code: m.text || '' });
      }
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'write', prompt: promptFor(description), maxTokens: 420 });
    };
    if (state === 'ready') { begin(); return; }
    if (state === 'failed') { resolve({ ok: false, reason: lastError }); return; }
    if (state === 'idle') { state = 'loading'; w.postMessage({ type: 'load' }); }
    const watch = (e) => {
      const m = e.data || {};
      if (m.type === 'ready') { w.removeEventListener('message', watch); begin(); }
      else if (m.type === 'failed') { w.removeEventListener('message', watch); resolve({ ok: false, reason: m.message || lastError || 'the model could not start' }); }
    };
    w.addEventListener('message', watch);
  });
}

// The prompt is the contract: OpenSCAD only, millimetres, named sizes, nothing else.
export function promptFor(description) {
  return [
    'Write OpenSCAD code for this part, and nothing else.',
    'Rules: millimetres; one solid object; every size in the request must appear as a number in the code;',
    'no colours, no imports, no $fn above 64; put the part on the origin with its base at z = 0.',
    '',
    'Part: ' + description,
    '',
    'Code:'
  ].join('\n');
}
