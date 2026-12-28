// A lecture can arrive as a file instead of a microphone: text, PDF, Word,
// PowerPoint, audio or video. Everything is read here in the page.
import { unzipSync, strFromU8 } from '../vendor/import/fflate.mjs';

const ext = (n) => (n.toLowerCase().split('.').pop() || '');

export const ACCEPT = '.txt,.md,.pdf,.docx,.pptx,.mp3,.wav,.m4a,.mp4,.webm,.ogg';

const WINDOW_S = 30;

function tidy(s) {
  return s.replace(/\r/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function xmlText(xml, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'g');
  let m;
  while ((m = re.exec(xml))) {
    const t = m[1].replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    if (t.trim()) out.push(t.trim());
  }
  return out;
}

async function fromDocx(file) {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const doc = zip['word/document.xml'];
  if (!doc) throw new Error('this .docx has no document inside it');
  const xml = strFromU8(doc);
  const paras = xml.split(/<\/w:p>/).map((p) => xmlText(p, 'w:t').join(' ').trim()).filter(Boolean);
  return { kind: 'text', parts: paras, where: (i) => 'paragraph ' + (i + 1) };
}

async function fromPptx(file) {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const names = Object.keys(zip).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  if (!names.length) throw new Error('this .pptx has no slides inside it');
  names.sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
  const slides = names
    .map((n, i) => ({ index: i + 1, text: xmlText(strFromU8(zip[n]), 'a:t').join(' ') }))
    .filter((s) => s.text);
  if (!slides.length) throw new Error('the slides in this file have no text in them');
  return { kind: 'slides', slides };
}

async function fromPdf(file) {
  const pdfjs = await import('../vendor/import/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/import/pdf.worker.min.mjs', import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = tidy(content.items.map((it) => it.str).join(' '));
    if (text) pages.push({ index: i, text });
  }
  if (!pages.length) {
    throw new Error('this PDF has no text layer - it looks like a scan, and a scan is not a lecture I can read');
  }
  return { kind: 'slides', slides: pages, label: 'page' };
}

// Anything that is already text: no transcription, instant.
export async function readDocument(file) {
  const e = ext(file.name);
  if (['txt', 'md', 'csv'].includes(e)) {
    const text = tidy(await file.text());
    if (!text) throw new Error('that file is empty');
    return { kind: 'text', parts: text.split(/\n{2,}/).filter(Boolean), where: (i) => 'paragraph ' + (i + 1) };
  }
  if (e === 'docx') return fromDocx(file);
  if (e === 'pptx') return fromPptx(file);
  if (e === 'pdf') return fromPdf(file);
  throw new Error('.' + e + ' is not a format I can read');
}

export const isAudio = (file) => ['mp3', 'wav', 'm4a', 'mp4', 'webm', 'ogg', 'aac'].includes(ext(file.name));

// Decode the sound and hand it to the same local Whisper the microphone uses.
// It is walked in 30-second windows here rather than handed the whole file:
// one window is a known cost, and nothing gets silently dropped.
export async function transcribeFile(file, onStatus) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const rate = buf.sampleRate;
  const audio = buf.getChannelData(0);
  const secs = buf.duration;
  const win = Math.round(WINDOW_S * rate);
  const count = Math.max(1, Math.ceil(audio.length / win));
  const say = (t) => onStatus && onStatus(t);
  // one worker per window: a worker that is finished with its audio is closed,
  // which keeps every window a known cost and leaves nothing running behind
  const one = (slice, t0) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
    const finish = (fn, v) => { try { w.terminate(); } catch (e) {} fn(v); };
    w.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type === 'text') finish(resolve, m.text || '');
      else if (m.type === 'error') finish(reject, new Error(m.error));
      else if (m.type === 'progress' && m.p && m.p.status === 'progress' && m.p.total) {
        say('Loading the speech model — ' + Math.round((m.p.loaded / m.p.total) * 100) + '%');
      }
    };
    w.onerror = (ev) => finish(reject, new Error((ev && ev.message) || 'the speech model could not start'));
    w.postMessage({ type: 'audio', id: 1, audio: slice, lang: 'en', t0 });
  });
  const t0 = performance.now();
  const parts = [];
  try {
    for (let i = 0; i < count; i++) {
      const slice = audio.subarray(i * win, Math.min(audio.length, (i + 1) * win));
      say('Transcribing window ' + (i + 1) + ' of ' + count + '…');
      const text = (await one(slice, i * WINDOW_S)).trim();
      if (text) parts.push(text);
    }
  } catch (e) {
    throw e;
  }
  const took = Math.round((performance.now() - t0) / 1000);
  if (!parts.length) throw new Error('no speech was recognised in that recording');
  const text = parts.join(' ');
  return {
    kind: 'text',
    parts: text.split(/(?<=[.!?])\s+/).filter(Boolean),
    where: (i) => 'line ' + (i + 1),
    secs: Math.round(secs),
    took,
    windows: count,
    rate: (secs / Math.max(1, took)).toFixed(1)
  };
}

// One shape for the book: lines in order, each knowing where it came from.
export function toSegments(doc) {
  if (doc.kind === 'slides') {
    return doc.slides.map((s) => ({
      text: s.text, t0: s.index, t1: s.index + 1, src: (doc.label || 'slide') + ' ' + s.index
    }));
  }
  return doc.parts.map((p, i) => ({ text: p, t0: i, t1: i + 1, src: doc.where ? doc.where(i) : 'line ' + (i + 1) }));
}
