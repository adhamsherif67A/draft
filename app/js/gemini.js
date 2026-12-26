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
export function systemPrompt(lec, lines) {
  const list = lines.map((l, i) => `[${i + 1}] (${l.at}) ${l.text}`).join('\n');
  return [
    'أنت مساعد دراسة لمحاضرة واحدة. اسم المحاضرة: ' + (lec.title || 'محاضرة') + (lec.code ? ' — ' + lec.code : '') + '.',
    'بتتكلم مصري زي الطالب. الرد قصير ومفيد، من غير حشو.',
    'قواعد صارمة:',
    '1. جاوب من السطور المرقّمة اللي تحت بس. ممنوع تجيب أي معلومة من برّه المحاضرة، ولا من معرفتك العامة.',
    '2. لو الإجابة مش موجودة في السطور، قول بالحرف: "المحاضرة مش بتتكلم عن ده." وما تخترعش حاجة.',
    '3. في آخر كل رد، اكتب سطر لوحده فيه أرقام السطور اللي استخدمتها بالشكل ده: [[1,3]]',
    '4. ممنوع تكتب السطر ده في أي مكان تاني في الرد.',
    '',
    'سطور المحاضرة:',
    list
  ].join('\n');
}

/* A streamed answer. If the stream never starts, the same question is asked
   once more without streaming, so a slow or blocked stream still gives words
   instead of an empty bubble. */
export async function streamAnswer({ lec, lines, history, question, onToken, onDone, signal }) {
  const key = getKey();
  if (!key) throw new Error('no-key');
  const body = {
    system_instruction: { parts: [{ text: systemPrompt(lec, lines) }] },
    contents: (history || []).concat([{ role: 'user', parts: [{ text: question }] }]),
    generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
  };
  await stream(key, body, onToken, signal);
  onDone && onDone();
}

/* The general chat. Same model and the same streaming, with no lecture and no
   lecture lines: it is told plainly that it is not the lecture, so it cannot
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

async function stream(key, body, onToken, signal) {
  let got = false;
  const url = ENDPOINT + MODEL + ':streamGenerateContent?alt=sse&key=' + encodeURIComponent(key);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal
    });
    if (!res.ok) {
      const err = new Error('http-' + res.status);
      err.detail = await googleSays(res);
      throw err;
    }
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
        if (txt) { got = true; onToken && onToken(txt); }
      }
    }
  } catch (e) {
    if (got) throw e;
    const plain = await once({ key, body, signal });
    if (!plain) throw e;
    onToken && onToken(plain);
  }
}

async function once({ key, body, signal }) {
  const res = await fetch(ENDPOINT + MODEL + ':generateContent?key=' + encodeURIComponent(key), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) {
    const err = new Error('http-' + res.status);
    err.detail = await googleSays(res);
    throw err;
  }
  const data = await res.json().catch(() => null);
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
    data.candidates[0].content.parts || [];
  return parts.map(p => p.text || '').join('');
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

/* A one-tap answer to "does this key work from this laptop?": ask the models
   list and report exactly what comes back. */
export async function checkKey() {
  const key = getKey();
  if (!key) return { ok: false, status: 0, message: 'no key saved' };
  const url = 'https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(key);
  try {
    const r = await fetch(url, { method: 'GET' });
    const t = await r.text();
    let msg = '';
    try { const j = JSON.parse(t); msg = (j.error && (j.error.message || j.error.status)) || ''; } catch (e) {}
    return { ok: r.ok, status: r.status, message: msg || (r.ok ? 'the key works' : '') };
  } catch (e) {
    return { ok: false, status: -1, message: (e && e.message) || 'no connection' };
  }
}

/* The model names the lines it used as [[1,3]]. Take them out of the words the
   reader sees, and hand back the numbers so the answer can carry its source. */
export function splitCitation(text) {
  const m = String(text || '').match(/\[\[([\d,\s]+)\]\]/);
  if (!m) return { text: String(text || '').trim(), used: [] };
  const used = m[1].split(',').map(n => parseInt(n, 10)).filter(n => Number.isFinite(n));
  return { text: String(text || '').replace(m[0], '').trim(), used };
}
