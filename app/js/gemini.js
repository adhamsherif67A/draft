// The chat, answered by a model that is only ever given this lecture.
//
// The key lives in this browser's local storage, never in the source: the repo
// is public, so a key written here would be a key anyone could take. With no
// key the chat says so and the rest of the app keeps working exactly as before.

const KEY = 'draft.geminiKey';
const MODEL = 'gemini-2.0-flash';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';

export function getKey() {
  try { return (localStorage.getItem(KEY) || '').trim(); } catch (e) { return ''; }
}
export function setKey(k) {
  try { localStorage.setItem(KEY, String(k || '').trim()); } catch (e) {}
}
export function clearKey() {
  try { localStorage.removeItem(KEY); } catch (e) {}
}
export function keyTail() {
  const k = getKey();
  return k ? k.slice(-4) : '';
}
export function hasKey() { return !!getKey(); }

/* The model is told what it is and what it may use. It is not a general
   assistant here: every fact has to come from the numbered lines below. */
export function systemPrompt(lec, lines, opts) {
  const o = opts || {};
  const list = lines.map((l, i) => `[${i + 1}] (${l.at}) ${l.text}`).join('\n');
  // A lecture given in English is answered in English. The rules are the same
  // in both languages: only these lines, and the numbers at the end.
  if (lec && lec.lang === 'en') {
    return [
      'You are a study assistant for one lecture. Its name: ' + (lec.title || 'Lecture') + (lec.code ? ' \u2014 ' + lec.code : '') + '.',
      'You talk like a student, in plain English. Short and useful, no padding.',
      'Rules:',
      '1. The numbered lines below are the lecture, and they are your first reference: use them whenever they carry the answer. When the question is not covered by them, or is about something else, answer it anyway from your own knowledge — but then say so, in one short clause, in the answer itself (for example: "this part is not from the lecture").',
      o.instruction
        ? '2. The student is asking you to produce something out of these lines: an exam, questions, a summary, a list. Produce it from the lines. You may turn a line into a question, but the answer has to stay what the line says. Never reply that the lecture does not cover it: the material is in front of you.'
        : '2. Prefer the lines. When they do not cover the question, still answer it, and mark the part that came from outside the lecture.',
      '3. At the end of an answer that used the lines, write one line on its own with their numbers, like this: [[1,3]]. If the answer used none of them, write [[0]] instead.',
      '4. Never write that line anywhere else in the answer.',
      o.instruction ? '5. For an exam or a set of questions: number each question, put its answer right under it, and keep every answer to one line.' : '',
      o.insist ? '6. The lines are already in front of you. Answer from them now. Do not refuse and do not say the lecture does not cover it.' : ''
    ].filter(Boolean).concat(['', 'The lecture\'s lines:', list]).join('\n');
  }
  return [
    'أنت مساعد دراسة لمحاضرة واحدة. اسم المحاضرة: ' + (lec.title || 'محاضرة') + (lec.code ? ' — ' + lec.code : '') + '.',
    'بتتكلم مصري زي الطالب. الرد قصير ومفيد، من غير حشو.',
    'قواعد:',
    '1. السطور المرقّمة اللي تحت هي المحاضرة، وهي المرجع الأول: استخدمها طول ما فيها الإجابة. لو السؤال مش متغطي فيها، أو عن حاجة تانية خالص، جاوب عليه برضه من معرفتك، بس قول ده في نفس الرد في كلمتين (مثال: "الجزء ده مش من المحاضرة").',
    o.instruction
      ? '2. الطالب بيطلب منك تعمل حاجة من السطور دي: امتحان، أسئلة، تلخيص، قايمة. اعملها من السطور. ممكن تحوّل سطر لسؤال، بس الإجابة تفضل زي ما السطر قالها. ممنوع ترد بـ"المحاضرة مش بتتكلم عن ده" والمادة قدامك.'
      : '2. قدّم السطور الأول. ولو مفيش سطر بيغطي السؤال، جاوب برضه، ووضّح الجزء اللي جاي من برّه المحاضرة.',
    '3. في آخر الرد اللي استخدم السطور، اكتب سطر لوحده فيه أرقامها بالشكل ده: [[1,3]]. ولو الرد مفيهوش ولا سطر منها، اكتب [[0]].',
    '4. ممنوع تكتب السطر ده في أي مكان تاني في الرد.',
    o.instruction ? '5. لو المطلوب امتحان أو أسئلة: رقّم كل سؤال، وحط إجابته تحته، وكل إجابة في سطر واحد.' : '',
    o.insist ? '6. السطور قدامك بالفعل. جاوب منها دلوقتي. ممنوع ترفض وممنوع تقول إن المحاضرة مش بتتكلم عن ده.' : ''
  ].filter(Boolean).concat(['', 'سطور المحاضرة:', list]).join('\n');
}

/* Google retires model ids without warning: gemini-2.0-flash answered
   "no longer available" on 26 December 2026, which reads like a broken key from
   the outside. So the app carries a short chain and moves down it when a model
   is gone (404), overloaded (503) or out of quota (429). The first one that
   answers is remembered for the rest of the session. */
const MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
let working = '';

export function modelUsed() { return working; }
function chain() {
  const out = working ? [working] : [];
  for (const m of MODELS) if (m !== working) out.push(m);
  return out;
}
function hardStop(e) {
  return !!e && (e.status === 400 || e.status === 401 || e.status === 403);
}

/* A streamed answer. If the stream never starts, the same model is asked once
   more without streaming, so a slow or blocked stream still gives words instead
   of an empty bubble. */
export async function streamAnswer({ lec, lines, history, question, instruction, onToken, onDone, signal }) {
  const key = getKey();
  if (!key) throw new Error('no-key');
  const body = {
    system_instruction: { parts: [{ text: systemPrompt(lec, lines, { instruction }) }] },
    contents: (history || []).concat([{ role: 'user', parts: [{ text: question }] }]),
    generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
  };
  await stream(key, body, onToken, signal);
  onDone && onDone();
}

/* The general chat. Same model chain and the same streaming, with no lecture and
   no lecture lines: it is told plainly that it is not the lecture, so it cannot
   pass an answer off as one that came from the notebook. */
export function generalPrompt() {
  return [
    'إنت مساعد جوه أبلكيشن دراسة اسمه Datum. الطالب بيسألك في أي حاجة، مش عن محاضرة معيّنة.',
    'بتتكلم مصري زي الطالب. الرد قصير ومفيد، من غير حشو.',
    'مهم: ده شات عام. ممنوع تقول إن الإجابة جاية من المحاضرة أو من الدفتر، وممنوع تدّعي إنك بتقرا محاضرة.',
    'لو السؤال عن محتوى محاضرة معيّنة، قول له إن ده مكانه تاب المحاضرة نفسه، وجاوب على قد اللي تعرفه بشكل عام بس.'
  ].join('\n');
}

export async function streamGeneral({ history, question, onToken, onDone, signal }) {
  const key = getKey();
  if (!key) throw new Error('no-key');
  const body = {
    system_instruction: { parts: [{ text: generalPrompt() }] },
    contents: (history || []).concat([{ role: 'user', parts: [{ text: question }] }]),
    generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
  };
  await stream(key, body, onToken, signal);
  onDone && onDone();
}

/* Walk the chain until one model answers. Throws an error whose message says
   what happened: 'no-key', 'all-models' (every model refused, with their
   reasons in .detail) or the last hard stop (a 400/401/403 with Google's words). */
async function stream(key, body, onToken, signal) {
  const tried = [];
  let last = null;
  for (const model of chain()) {
    let got = false;
    try {
      await streamFrom(key, model, body, (t) => { got = true; onToken && onToken(t); }, signal);
      if (got) { working = model; return model; }
    } catch (e) {
      last = e;
      tried.push(model + ': ' + (e.status || e.message) + (e.detail ? ' ' + e.detail : ''));
      if (hardStop(e)) { e.tried = tried; throw e; }
      // A retired model will not answer a plain request either: move on.
      if (e.status === 404) continue;
    }
    if (!got) {
      // Same model, no stream: one plain request before moving on.
      try {
        const text = await once(key, model, body, signal);
        if (text) { onToken && onToken(text); working = model; return model; }
        tried.push(model + ': empty');
      } catch (e) {
        last = e;
        tried.push(model + ' (plain): ' + (e.status || e.message) + (e.detail ? ' ' + e.detail : ''));
        if (hardStop(e)) { e.tried = tried; throw e; }
      }
    }
  }
  const err = new Error('all-models');
  err.status = (last && last.status) || 0;
  err.detail = tried.join(' | ');
  throw err;
}

async function streamFrom(key, model, body, onToken, signal) {
  const url = ENDPOINT + model + ':streamGenerateContent?alt=sse&key=' + encodeURIComponent(key);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) throw await failed(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const line of parts) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let obj = null;
      try { obj = JSON.parse(payload); } catch (e) { continue; }
      const txt = (obj.candidates && obj.candidates[0] && obj.candidates[0].content &&
        obj.candidates[0].content.parts || []).map(p => p.text || '').join('');
      if (txt) onToken && onToken(txt);
    }
  }
}

async function once(key, model, body, signal) {
  const res = await fetch(ENDPOINT + model + ':generateContent?key=' + encodeURIComponent(key), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) throw await failed(res);
  const data = await res.json().catch(() => null);
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
    data.candidates[0].content.parts || [];
  return parts.map(p => p.text || '').join('');
}

async function failed(res) {
  const e = new Error('http-' + res.status);
  e.status = res.status;
  e.detail = await googleSays(res);
  return e;
}

/* What Google itself said, in its own words, so a failure can name the reason
   instead of saying the chat could not reach anything. */
async function googleSays(res) {
  try {
    const t = await res.text();
    try {
      const j = JSON.parse(t);
      return (j.error && (j.error.message || j.error.status)) || t.slice(0, 160);
    } catch (e) { return t.slice(0, 160).replace(/\s+/g, ' ').trim(); }
  } catch (e) { return ''; }
}

/* A one-tap answer to "does this key work from this laptop?": walk the same
   model chain with a one-word request and report which model answered, or what
   Google said instead. */
export async function checkKey() {
  const key = getKey();
  if (!key) return { ok: false, status: 0, message: 'no key saved', model: '' };
  const body = { contents: [{ role: 'user', parts: [{ text: 'say ok' }] }], generationConfig: { maxOutputTokens: 8 } };
  const tried = [];
  for (const model of chain()) {
    try {
      const text = await once(key, model, body, undefined);
      working = model;
      return { ok: true, status: 200, message: text ? '' : 'empty reply', model };
    } catch (e) {
      tried.push(model + ': ' + (e.status || e.message) + (e.detail ? ' ' + e.detail : ''));
      if (hardStop(e)) return { ok: false, status: e.status, message: e.detail || e.message, model, tried };
    }
  }
  return { ok: false, status: 0, message: 'no model answered', model: '', tried };
}

/* The model names the lines it used as [[1,3]]. Take them out of the words the
   reader sees, and hand back the numbers so the answer can carry its source. */
export function splitCitation(text) {
  const m = String(text || '').match(/\[\[([\d,\s]+)\]\]/);
  if (!m) return { text: String(text || '').trim(), used: [] };
  const used = m[1].split(',').map(n => parseInt(n, 10)).filter(n => Number.isFinite(n));
  return { text: String(text || '').replace(m[0], '').trim(), used };
}
