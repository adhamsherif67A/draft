// One language for the whole interface, switched in one place.
//
// The app's own words live in i18n-strings.js as [Arabic, English] pairs. Every
// string on screen is looked up there, both ways: an Arabic interface shows the
// Arabic side, an English interface the English side, and a string with no pair
// stays as written rather than shipping half-translated.
//
// Nothing inside a lecture, a part or a question is touched: those are his
// words, not the interface's.
import { PAIRS } from './i18n-strings.js';

const toEn = new Map();
const toAr = new Map();
for (const p of PAIRS) {
  const ar = p[0], en = p[1];
  if (ar && en) {
    if (!toEn.has(ar)) toEn.set(ar, en);
    if (!toAr.has(en)) toAr.set(en, ar);
  }
}

const KEY = 'draft.lang';
let lang = 'ar';
try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'ar'; } catch (e) {}

export function getLang() { return lang; }
export function isEn() { return lang === 'en'; }

/* The one translation call: a string in either language comes back in the
   interface's language, with its surrounding whitespace left alone. */
export function T(s) {
  if (s == null) return s;
  const str = String(s);
  const k = str.trim();
  if (!k) return str;
  const hit = lang === 'en' ? toEn.get(k) : toAr.get(k);
  if (!hit) return str;
  return str.replace(k, hit);
}

/* ---------- the page ---------- */
const textOrig = new WeakMap();
const attrOrig = new WeakMap();
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1 };
/* Content, never interface: a lecture's own lines, his questions, a part's name. */
const SKIP_SEL = '#expl-body,#prob-body,#as-src,#lec-answers,.bubble,.asked-row .q,.asked-row .a,.srcline .t,#chat-log .who,#gchat-log .who';

function inContent(el) {
  try { return !!(el && el.closest && el.closest(SKIP_SEL + ',[data-no-i18n]')); } catch (e) { return false; }
}

function doText(node) {
  const p = node.parentElement;
  if (!p || SKIP_TAGS[p.tagName] || inContent(p)) return;
  if (!textOrig.has(node)) textOrig.set(node, node.nodeValue);
  const want = T(textOrig.get(node));
  if (node.nodeValue !== want) node.nodeValue = want;
}

function doAttrs(el) {
  if (!el.getAttribute || inContent(el)) return;
  let map = attrOrig.get(el);
  if (!map) { map = {}; attrOrig.set(el, map); }
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    if (!(a in map)) map[a] = el.getAttribute(a);
    const want = T(map[a]);
    if (el.getAttribute(a) !== want) el.setAttribute(a, want);
  }
}

function walk(root) {
  if (!root) return;
  if (root.nodeType === 3) { doText(root); return; }
  if (root.nodeType !== 1) return;
  if (SKIP_TAGS[root.tagName]) return;
  doAttrs(root);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, null);
  let n = tw.nextNode();
  while (n) {
    if (n.nodeType === 3) doText(n);
    else if (n.nodeType === 1) doAttrs(n);
    n = tw.nextNode();
  }
}

let obs = null;
function startObserving() {
  if (obs || !document.body) return;
  obs = new MutationObserver((muts) => {
    obs.disconnect();
    for (const m of muts) {
      if (m.type === 'childList') { for (const n of m.addedNodes) walk(n); }
      else if (m.type === 'attributes') { doAttrs(m.target); }
    }
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS });
  });
  obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS });
}

export function applyAll() {
  if (obs) obs.disconnect();
  walk(document.body);
  if (obs) obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS });
}

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'ar';
  try { localStorage.setItem(KEY, lang); } catch (e) {}
  document.documentElement.lang = lang;
  // Arabic reads right to left, and the page is laid out that way too: flex
  // rows, margins and the header order all follow the document direction.
  document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  paintToggle();
  paintHeadline();
  applyAll();
  window.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
}

/* The switch itself: one small button beside the theme switch, on every
   screen, saying which language you would get if you pressed it. */
/* One headline is written as three pieces of markup, so it cannot be looked up
   as a single string: it is set whole, in the language on screen. */
export function paintHeadline() {
  const hl = document.getElementById('draw-hl');
  if (!hl) return;
  hl.innerHTML = lang === 'en' ? 'From paper<br>to <em>part.</em>' : 'من الورق<br>لـ <em>جزء.</em>';
}

export function paintToggle() {
  document.querySelectorAll('[data-lang-btn]').forEach((b) => {
    b.textContent = lang === 'en' ? 'عربي' : 'EN';
    b.setAttribute('aria-label', lang === 'en' ? 'Switch the interface to Arabic' : 'Switch the interface to English');
    b.title = lang === 'en' ? 'Switch the interface to Arabic' : 'Switch the interface to English';
  });
}

export function mountLang() {
  document.documentElement.lang = lang;
  document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  paintHeadline();
  document.querySelectorAll('[data-theme-btn]').forEach((theme) => {
    if (theme.parentElement.querySelector('[data-lang-btn]')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-tgl lang-tgl';
    b.setAttribute('data-lang-btn', '');
    b.setAttribute('data-no-i18n', '');
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); setLang(lang === 'en' ? 'ar' : 'en'); });
    theme.insertAdjacentElement('afterend', b);
  });
  paintToggle();
  startObserving();
  applyAll();
}
