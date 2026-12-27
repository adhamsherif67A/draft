// The chat proxy.
//
// Visitors get an answer without a key: the app asks a small Apps Script web app
// that holds the key in its own script properties, and that script calls Gemini.
// The key is never in this file, the page, the zip or the repo.
//
// Apps Script does not stream, so an answer arrives whole. It also answers CORS
// badly, so the first try is a text/plain POST (no preflight) and the fallback is
// a JSONP script tag, which works cross-origin by definition. JSONP goes in the
// URL, so it is only used for messages with no attachments.

const PROXY = 'https://script.google.com/macros/s/AKfycbwWvJp0mRetm9Hft4ERBozKSpG58Vjj9vGwu6qc1Iv2HRpPRq4TfDe_5Yiz-MsO2SFD/exec';

/* What one message may carry. The same numbers are enforced inside the script,
   because the script's URL is public. */
export const LIMITS = {
  files: 6,
  totalB64: 4 * 1024 * 1024,
  oneB64: 2.5 * 1024 * 1024,
  textChars: 20000
};

function parse(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

export async function askProxy({ system, question, parts, temperature, maxOutputTokens, signal, timeoutMs }) {
  const payload = {
    system: system || '',
    question: question || '',
    parts: parts || [],
    temperature: typeof temperature === 'number' ? temperature : 0.6,
    maxOutputTokens: maxOutputTokens || 800
  };
  // A caller that needs a bounded wait passes timeoutMs. Nothing may spin forever:
  // a proxy that does not answer in the time it was given is treated as down, and
  // the caller decides what to say or which local path to use.
  const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 45000;
  const own = signal ? null : new AbortController();
  const timer = own ? setTimeout(() => { try { own.abort(); } catch (e) {} }, ms) : null;
  let first = null;
  let timedOut = false;
  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: signal || (own && own.signal)
    });
    const text = await res.text();
    const json = parse(text);
    if (json) return json;
    first = new Error('proxy-http-' + res.status);
  } catch (e) {
    if (e && e.name === 'AbortError') { timedOut = true; first = new Error('proxy-timeout'); }
    else first = e;
  } finally {
    if (timer) clearTimeout(timer);
  }
  // A message with files cannot go in a URL: report the failure instead.
  if ((payload.parts || []).length) throw first || new Error('proxy-unreachable');
  // A timeout is not a CORS problem, so the JSONP retry would only add more waiting.
  if (timedOut) throw first;
  return await jsonp(payload, ms);
}

function jsonp(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const name = 'datumProxy' + Math.random().toString(36).slice(2);
    const url = PROXY + '?callback=' + name + '&d=' + encodeURIComponent(JSON.stringify(payload));
    const script = document.createElement('script');
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      if (script.parentNode) script.parentNode.removeChild(script);
      fn(value);
    };
    const wait = Number(timeoutMs) > 0 ? Number(timeoutMs) : 45000;
    const timer = setTimeout(() => finish(reject, new Error('proxy-timeout')), wait);
    window[name] = (data) => finish(resolve, data);
    script.onerror = () => finish(reject, new Error('proxy-unreachable'));
    script.src = url;
    document.head.appendChild(script);
  });
}
