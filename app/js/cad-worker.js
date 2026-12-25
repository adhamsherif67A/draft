// The CAD model, in its own thread: download once into the browser's cache, run
// on the GPU through WebGPU, write OpenSCAD. Nothing leaves the machine.
import * as ort from '../vendor/ortweb/ort.webgpu.bundle.min.mjs';
import { Tokenizer } from '../vendor/ortweb/tokenizers.min.mjs';

const REPO = 'shriyamgera/gkod-1.5b-browser-int8';
const FILES = ['genai_config.json', 'tokenizer.json', 'tokenizer_config.json', 'model.onnx', 'model.onnx.data'];
const CACHE = 'draft-cad-model-v1';

ort.env.wasm.wasmPaths = { wasm: new URL('../vendor/ortweb/ort-wasm-simd-threaded.jsep.wasm', import.meta.url).href };
ort.env.wasm.numThreads = 1;

let session = null;
let tokenizer = null;
let cfg = null;
let files = null;

const post = (m) => self.postMessage(m);

async function fetchInto(url, cache, onBytes) {
  const hit = cache && await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(url);
  if (!res.ok) throw new Error('could not download ' + url.split('/').pop() + ' (' + res.status + ')');
  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(got, total);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  if (cache) { try { await cache.put(url, new Response(out, { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) {} }
  return out;
}

async function load() {
  try {
    if (!navigator.gpu) throw new Error('this browser has no WebGPU, so the model cannot run here');
    const cache = await caches.open(CACHE).catch(() => null);
    const urls = FILES.map(f => 'https://huggingface.co/' + REPO + '/resolve/main/' + f);
    let loaded = 0;
    let grandTotal = 0;
    const blobs = {};
    for (let i = 0; i < urls.length; i++) {
      blobs[FILES[i]] = await fetchInto(urls[i], cache, (got, total) => {
        grandTotal = Math.max(grandTotal, loaded + (total || 0));
        post({ type: 'progress', file: FILES[i], bytes: loaded + got, total: grandTotal || null, pct: grandTotal ? Math.min(100, Math.round(((loaded + got) / grandTotal) * 100)) : null });
      });
      loaded += blobs[FILES[i]].length;
    }
    cfg = JSON.parse(new TextDecoder().decode(blobs['genai_config.json']));
    const dec = cfg.model.decoder;
    tokenizer = new Tokenizer(JSON.parse(new TextDecoder().decode(blobs['tokenizer.json'])), JSON.parse(new TextDecoder().decode(blobs['tokenizer_config.json'])));
    const present = {};
    for (let i = 0; i < dec.num_hidden_layers; i++) {
      present['present.' + i + '.key'] = 'gpu-buffer';
      present['present.' + i + '.value'] = 'gpu-buffer';
    }
    post({ type: 'starting' });
    session = await ort.InferenceSession.create(blobs['model.onnx'], {
      executionProviders: ['webgpu'],
      externalData: [{ path: 'model.onnx.data', data: blobs['model.onnx.data'] }],
      preferredOutputLocation: present
    });
    files = { dec };
    post({ type: 'ready' });
  } catch (e) {
    session = null;
    post({ type: 'failed', message: (e && e.message) || String(e) });
  }
}

function argmaxLast(logits, dims) {
  const seq = dims[dims.length - 2];
  const vocab = dims[dims.length - 1];
  const base = (seq - 1) * vocab;
  let best = 0, bestV = -Infinity;
  for (let i = 0; i < vocab; i++) {
    const v = logits[base + i];
    if (v > bestV) { bestV = v; best = i; }
  }
  return best;
}

async function write(prompt, maxTokens) {
  const dec = files.dec;
  const eos = new Set(cfg.model.eos_token_id || []);
  const ids = tokenizer.encode(prompt, { add_special_tokens: false }).ids;
  let past = {};
  for (let i = 0; i < dec.num_hidden_layers; i++) {
    for (const kind of ['key', 'value']) {
      past['past_key_values.' + i + '.' + kind] = new ort.Tensor('float16', new Uint16Array(0), [1, dec.num_key_value_heads, 0, dec.head_size]);
    }
  }
  const outIds = [];
  let total = ids.length;
  let feed = ids;
  for (let step = 0; step < maxTokens; step++) {
    const feeds = {
      input_ids: new ort.Tensor('int64', BigInt64Array.from(feed.map(BigInt)), [1, feed.length]),
      attention_mask: new ort.Tensor('int64', BigInt64Array.from(new Array(total).fill(1n)), [1, total]),
      ...past
    };
    const res = await session.run(feeds);
    const logits = res.logits;
    const next = argmaxLast(logits.data, logits.dims);
    if (eos.has(next)) break;
    outIds.push(next);
    post({ type: 'token', text: tokenizer.decode([next], { skip_special_tokens: false }) });
    past = {};
    for (let i = 0; i < dec.num_hidden_layers; i++) {
      past['past_key_values.' + i + '.key'] = res['present.' + i + '.key'];
      past['past_key_values.' + i + '.value'] = res['present.' + i + '.value'];
    }
    feed = [next];
    total += 1;
  }
  return tokenizer.decode(outIds, { skip_special_tokens: false });
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'load') { if (!session) await load(); else post({ type: 'ready' }); return; }
  if (m.type === 'write') {
    if (!session) { post({ type: 'answer', text: '', failed: true, message: 'the model is not loaded' }); return; }
    try {
      const text = await write(m.prompt, m.maxTokens || 420);
      post({ type: 'answer', text });
    } catch (err) {
      post({ type: 'answer', text: '', failed: true, message: (err && err.message) || String(err) });
    }
  }
};
