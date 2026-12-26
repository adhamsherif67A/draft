// Attachments for the general chat: photos, PDFs and text or code files.
//
// Everything is prepared in the browser before it is sent: a photo is downscaled
// and re-encoded so the payload stays small, a PDF is base64 for Gemini to read
// as a document, a text file is read as text with its name on it. Nothing is sent
// half-prepared: a file either becomes a part or it is refused with a reason.

import { LIMITS } from './proxy.js';

const IMAGE = /^image\/(jpeg|png|webp)$/i;
const PDF = /^application\/pdf$/i;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|css|scss|js|mjs|cjs|ts|tsx|jsx|py|c|h|cpp|hpp|cc|java|kt|rs|go|rb|php|sh|bat|ps1|sql|ino|m|mm|swift|toml|ini|cfg|log|tex)$/i;
const MAX_IMAGE_SIDE = 1600;
const JPEG_QUALITY = 0.8;
const MAX_PDF_BYTES = 1.8 * 1024 * 1024;
const MAX_TEXT_BYTES = 400 * 1024;

export function fileKind(file) {
  if (IMAGE.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)) return 'image';
  if (PDF.test(file.type) || /\.pdf$/i.test(file.name)) return 'pdf';
  if (/^text\//i.test(file.type) || TEXT_EXT.test(file.name)) return 'text';
  if (/\.heic$|\.heif$/i.test(file.name) || /image\/hei[cf]/i.test(file.type)) return 'heic';
  return 'other';
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read-failed'));
    r.readAsDataURL(file);
  });
}
function readAsText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read-failed'));
    r.readAsText(file);
  });
}

/* Downscale in the browser, so a 12-megapixel photo does not become a 6 MB
   message. Returns { dataUrl, width, height }. */
async function shrinkImage(file) {
  const dataUrl = await readAsDataURL(file);
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('image-decode'));
    img.src = dataUrl;
  });
  const long = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = long > MAX_IMAGE_SIDE ? MAX_IMAGE_SIDE / long : 1;
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const out = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  return { dataUrl: out, width: w, height: h };
}

/* One file in, one part out, or a refusal with words a person can act on. */
export async function prepare(file) {
  const kind = fileKind(file);
  if (kind === 'heic') {
    return { error: 'صورة iPhone دي (HEIC) المتصفح مش قادر يفتحها. حوّلها JPEG أو PNG وجرّب تاني.' };
  }
  if (kind === 'image') {
    try {
      const { dataUrl, width, height } = await shrinkImage(file);
      const base64 = dataUrl.split(',')[1] || '';
      if (base64.length > LIMITS.oneB64) return { error: 'الصورة كبيرة أوي حتى بعد التصغير: ' + file.name };
      return {
        part: { inlineData: { mimeType: 'image/jpeg', data: base64 } },
        thumb: dataUrl, name: file.name, kind, width, height, bytes: base64.length
      };
    } catch (e) {
      return { error: 'مش عارف أقرا الصورة دي: ' + file.name + '. جرّب صيغة JPEG أو PNG.' };
    }
  }
  if (kind === 'pdf') {
    if (file.size > MAX_PDF_BYTES) {
      return { error: 'الـ PDF أكبر من 1.8 ميجا. اضغطه أو ابعت منه الصفحات اللي محتاجها.' };
    }
    const dataUrl = await readAsDataURL(file);
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return { error: 'مش عارف أقرا الـ PDF ده: ' + file.name };
    if (base64.length > LIMITS.oneB64) return { error: 'الـ PDF كبير أوي: ' + file.name };
    return { part: { inlineData: { mimeType: 'application/pdf', data: base64 } }, name: file.name, kind, bytes: base64.length };
  }
  if (kind === 'text') {
    if (file.size > MAX_TEXT_BYTES) return { error: 'الملف النصي أكبر من 400 كيلو: ' + file.name };
    const text = await readAsText(file);
    const clipped = text.slice(0, LIMITS.textChars);
    const body = 'الملف: ' + file.name + '\n```\n' + clipped + '\n```';
    return { part: { text: body }, name: file.name, kind, bytes: body.length, clipped: text.length > clipped.length };
  }
  return { error: 'النوع ده مش مدعوم: ' + (file.name || 'ملف') + '. المدعوم: صور JPEG/PNG/WebP، PDF، وملفات نص وكود.' };
}
