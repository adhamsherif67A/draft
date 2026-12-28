import { repairTerms } from './terms.js';

// Two recognizers behind one interface.
//  local  : Whisper (bundled model, offline, no key)
//  google : Chrome's own recognizer (online, no key, strongest on Egyptian Arabic)
export function hasGoogle() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/* ---------------- Google ---------------- */
function googleEngine(opts) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) throw new Error('no-speech-recognition');
  let rec = null, running = false, stopRequested = false, t0 = 0;

  const spawn = () => {
    rec = new SR();
    rec.lang = opts.lang === 'ar' ? 'ar-EG' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => { t0 = Date.now(); };
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const txt = (r[0] && r[0].transcript || '').trim();
        if (!txt) continue;
        if (r.isFinal) {
          // The decoder is single-language, so an English term inside an Arabic
          // sentence arrives transliterated. The lecture's own vocabulary puts
          // it back, and only when the match is unambiguous.
          const fixed = repairTerms(txt, opts.terms || []);
          opts.onLine({ text: fixed.text, lang: opts.lang, t0: (t0 - opts.origin) / 1000, t1: (Date.now() - opts.origin) / 1000, fixed: fixed.hits });
        } else interim += txt + ' ';
      }
      if (interim.trim()) opts.onInterim(interim.trim());
    };
    rec.onerror = (e) => {
      const err = e.error;
      if (err === 'no-speech' || err === 'aborted') return;
      if (err === 'network' || err === 'service-not-allowed' || err === 'not-allowed') {
        stopRequested = true;
        opts.onFail(err);
      }
    };
    rec.onend = () => {
      if (running && !stopRequested) { try { spawn(); } catch (e) {} }
    };
    try { rec.start(); } catch (e) { opts.onFail('start-failed'); }
  };

  return {
    name: 'google',
    start() { running = true; stopRequested = false; spawn(); },
    stop() { stopRequested = true; running = false; try { rec && rec.stop(); } catch (e) {} },
    setLang(l) { opts.lang = l; if (running) { stopRequested = false; try { rec && rec.abort(); } catch (e) {} spawn(); } },
    pause() { stopRequested = true; running = false; try { rec && rec.stop(); } catch (e) {} },
    resume() { running = true; stopRequested = false; spawn(); },
    close() { this.stop(); }
  };
}

/* ---------------- Local (Whisper) ---------------- */
// One worker for the whole page, so the model can be woken before he starts talking.
let sharedWorker = null;
export function warmLocal(lang) {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
    sharedWorker.postMessage({ type: 'warm', lang: lang || 'ar' });
  }
  return sharedWorker;
}

function localEngine(opts) {
  const worker = sharedWorker || warmLocal(opts.lang);
  const ownWorker = !sharedWorker;
  let ctx = null, stream = null, node = null, srcNode = null;
  let running = false, seq = 0;
  let noise = 0.004;
  let speaking = false, frames = [], speechSec = 0, silenceSec = 0, uttStart = 0;
  const SR = 16000;

  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') { if (m.p && m.p.status==='ready') console.log('[stt] model ready'); opts.onProgress && opts.onProgress(m.p); return; }
    if (m.type === 'loaded') { opts.onStatus && opts.onStatus('ready', m.threads); return; }
    if (m.type === 'ready') { opts.onStatus && opts.onStatus('ready'); return; }
    if (m.type === 'text') {
      const fixed = repairTerms(m.text, opts.terms || []);
      if (fixed.hits.length) console.log('[stt] terms', JSON.stringify(fixed.hits));
      opts.onLine({ text: fixed.text, lang: opts.lang, id: m.id, ms: m.ms, t0: m.t0, fixed: fixed.hits });
      return;
    }
    if (m.type === 'error') { console.log('[stt] error', m.error); opts.onFail(m.error); }
  };

  function downsample(buf, from, to) {
    if (from === to) return buf;
    const ratio = from / to, len = Math.floor(buf.length / ratio), out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const a = Math.floor(i * ratio), b = Math.min(buf.length, Math.floor((i + 1) * ratio));
      let s = 0; for (let j = a; j < b; j++) s += buf[j];
      out[i] = s / Math.max(1, b - a);
    }
    return out;
  }

  function flush(force) {
    if (!frames.length) return;
    const total = frames.reduce((a, f) => a + f.length, 0);
    if (!force && speechSec < 0.55) { frames = []; speechSec = 0; silenceSec = 0; return; }
    if (total < SR * 0.4) { frames = []; speechSec = 0; silenceSec = 0; return; }
    const audio = new Float32Array(total);
    let o = 0; for (const f of frames) { audio.set(f, o); o += f.length; }
    frames = []; speechSec = 0; silenceSec = 0;
    const id = ++seq;
    worker.postMessage({ type: 'audio', id, lang: opts.lang, audio, t0: uttStart }, [audio.buffer]);
    console.log('[stt] flush', id, 'samples', total);
    opts.onWorking && opts.onWorking(true, id);
  }

  function frame(f32) {
    let sum = 0;
    for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
    const rms = Math.sqrt(sum / f32.length);
    opts.onRms && opts.onRms(rms);
    const thresh = Math.max(0.0075, noise * 2.6);
    if (rms > thresh) {
      if (!speaking) { speaking = true; uttStart = (Date.now() - opts.origin) / 1000; }
      silenceSec = 0; speechSec += f32.length / SR;
      frames.push(new Float32Array(f32));
    } else {
      if (speaking) {
        silenceSec += f32.length / SR;
        frames.push(new Float32Array(f32));
        if (silenceSec > 0.45) { speaking = false; flush(false); }
      } else {
        noise = noise * 0.95 + rms * 0.05;
      }
    }
    if (speaking && speechSec > 8) { speaking = false; flush(true); }
  }

  return {
    name: 'local',
    async start() {
      running = true;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      const track = stream.getAudioTracks()[0];
      const st = track.getSettings ? track.getSettings() : {};
      opts.onMic && opts.onMic(st.sampleRate || 48000, track.label);
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
      srcNode = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(4096, 1, 1);
      const inRate = ctx.sampleRate;
      node.onaudioprocess = (ev) => {
        if (!running) return;
        frame(downsample(ev.inputBuffer.getChannelData(0), inRate, SR));
      };
      const mute = ctx.createGain(); mute.gain.value = 0;
      srcNode.connect(node); node.connect(mute); mute.connect(ctx.destination);
      worker.postMessage({ type: 'warm', lang: opts.lang });
    },
    stop() {
      running = false;
      if (speaking) { speaking = false; flush(true); }
      setTimeout(() => {
        try { node && node.disconnect(); } catch (e) {}
        try { srcNode && srcNode.disconnect(); } catch (e) {}
        try { stream && stream.getTracks().forEach(t => t.stop()); } catch (e) {}
        try { ctx && ctx.close(); } catch (e) {}
      }, 1200);
    },
    setLang(l) { opts.lang = l; },
    _feed(f32) { if (running) frame(f32); },
    _flush() { speaking = false; flush(true); },
    pause() { running = false; try { ctx && ctx.suspend(); } catch (e) {} },
    resume() { running = true; try { ctx && ctx.resume(); } catch (e) {} },
    close() { this.stop(); if (ownWorker) { try { worker.terminate(); } catch (e) {} } }
  };
}

export function createEngine(name, opts) {
  return name === 'google' ? googleEngine(opts) : localEngine(opts);
}
