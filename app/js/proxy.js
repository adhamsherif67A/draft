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

export async function askProxy({ system, question, parts, temperature, maxOutputTokens, signal }) {
  const payload = {
    system: system || '',
    question: question || '',
    parts: parts || [],
    temperature: typeof temperature === 'number' ? temperature : 0.6,
    maxOutputTokens: maxOutputTokens || 800
  };
  let first = null;
  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal
    });
    const text = await res.text();
    const json = parse(text);
    if (json) return json;
    first = new Error('proxy-http-' + res.status);
  } catch (e) {
    first = e;
  }
  // A message with files cannot go in a URL: report the failure instead.
  if ((payload.parts || []).length) throw first || new Error('proxy-unreachable');
  return await jsonp(payload);
}

function jsonp(payload) {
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
    const timer = setTimeout(() => finish(reject, new Error('proxy-timeout')), 45000);
    window[name] = (data) => finish(resolve, data);
    script.onerror = () => finish(reject, new Error('proxy-unreachable'));
    script.src = url;
    document.head.appendChild(script);
  });
}
