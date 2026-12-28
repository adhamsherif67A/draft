// Whisper runs here, off the main thread. Everything is local: no network, no key.
import { pipeline, env } from '../vendor/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('../models/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
const cores = (navigator.hardwareConcurrency || 4);
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, cores - 1)) : 1;

let asr = null;
let chain = Promise.resolve();

async function model(lang) {
  if (!asr) {
    asr = await pipeline('automatic-speech-recognition', 'whisper-base', {
      dtype: 'q8',
      progress_callback: (p) => self.postMessage({ type: 'progress', p })
    });
    self.postMessage({ type: 'loaded', threads: env.backends.onnx.wasm.numThreads });
  }
  return asr;
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'warm') {
    model(m.lang || 'ar').then(() => self.postMessage({ type: 'ready' }))
      .catch(err => self.postMessage({ type: 'error', fatal: true, error: String(err && err.message || err) }));
    return;
  }
  if (m.type === 'audio') {
    chain = chain.then(async () => {
      try {
        const m2 = await model(m.lang);
        const t = performance.now();
        const out = await m2(m.audio, { language: m.lang, task: 'transcribe' });
        const text = (out.text || '').trim();
        self.postMessage({ type: 'text', id: m.id, text, ms: Math.round(performance.now() - t), t0: m.t0 });
      } catch (err) {
        self.postMessage({ type: 'error', id: m.id, error: String(err && err.message || err) });
      }
    });
  }
};
