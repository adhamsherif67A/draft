// The small model runs in its own thread so a slow first load, or a machine
// that cannot hold it, never freezes the page.
import { pipeline, env } from '../vendor/transformers.min.js';

env.allowLocalModels = false;
env.allowRemoteModels = true;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1;

const MODEL = 'HuggingFaceTB/SmolLM2-135M-Instruct';
let gen = null;

const SYS = [
  'You answer questions about one recorded lecture.',
  'Use only the transcript lines you are given. They are the whole of what you know.',
  'If they do not answer the question, reply with exactly: Not in this lecture.',
  'Never add a number, a name or a fact that is not in the lines.',
  'Answer in two sentences at most, in the language the question was asked in.'
].join(' ');

async function load() {
  const progress = (p) => {
    if (p && p.status === 'progress' && p.total) {
      self.postMessage({ type: 'progress', pct: Math.round((p.loaded / p.total) * 100) });
    }
  };
  const tries = navigator.gpu
    ? [{ device: 'webgpu', dtype: 'q4f16' }, { device: 'wasm', dtype: 'q4' }]
    : [{ device: 'wasm', dtype: 'q4' }];
  for (const t of tries) {
    try {
      gen = await pipeline('text-generation', MODEL, { device: t.device, dtype: t.dtype, progress_callback: progress });
      self.postMessage({ type: 'ready', device: t.device });
      return;
    } catch (e) {
      self.postMessage({ type: 'tryfail', device: t.device, error: (e && e.message) || String(e) });
    }
  }
  self.postMessage({ type: 'failed' });
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'load') { await load(); return; }
  if (m.type === 'ask') {
    if (!gen) { self.postMessage({ type: 'answer', id: m.id, text: '', failed: true }); return; }
    try {
      const transcript = (m.lines || []).map(l => '- ' + String(l).trim()).join('\n');
      const out = await gen([
        { role: 'system', content: SYS },
        { role: 'user', content: 'TRANSCRIPT LINES:\n' + transcript + '\n\nQUESTION: ' + m.question }
      ], { max_new_tokens: 90, do_sample: false, temperature: 0, repetition_penalty: 1.1 });
      const text = (out[0].generated_text.slice(-1)[0].content || '').trim();
      self.postMessage({ type: 'answer', id: m.id, text });
    } catch (err) {
      self.postMessage({ type: 'answer', id: m.id, text: '', failed: true });
    }
  }
};
