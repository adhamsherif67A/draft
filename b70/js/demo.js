// The demo: a lecture that plays itself, the same way every time.
// Nothing here is spoken and nothing is heard — the lines below are the
// lecture's own script, fed through the same recorder, the same book, the same
// retrieval and the same answer sheet a real lecture goes through. That is why
// it works in a hall with a hundred people talking over it.
import { index, search, mmss } from './text.js';

export const META = {
  title: 'التحكم في الضغط — pressure control',
  course: 'Hydraulics',
  code: 'MEC 312',
  lang: 'ar'
};

export const QUESTION = 'ايه اللي بيحدد الـ pressure في الدايره؟';

const LINES = [
  'النهاردة هنتكلم عن الـ pressure control في الـ hydraulic system، وهنربطه بالـ ROV اللي شفناه الأسبوع اللي فات.',
  'في أي hydraulic circuit فيه حاجتين بنتحكم فيهم: الـ flow rate والـ pressure.',
  'الـ pump هي اللي بتدي الـ flow، بس هي مش اللي بتحدد الـ pressure.',
  'الـ pressure بيتحدد بالـ load: كل ما الـ load يزيد، الـ pressure يزيد معاه.',
  'لو الـ load زاد والـ pump لسه بيدي نفس الـ flow، الـ pressure بيطلع لحد ما حاجة تفتح.',
  'عشان كده بنحط relief valve مضبوط على pressure أقصى، بيفتح ويرجع الزيادة للـ tank.',
  'الـ relief valve أمان، مش وسيلة تحكم. لو شغال على طول يبقى فيه مشكلة في التصميم.',
  'مسألة: عندنا pump بيدي 20 liter per minute، والـ relief valve مضبوط على 150 bar.',
  'لو الـ load محتاج 100 bar بس، الـ pressure هيقف عند 100، والباقي بيرجع من الـ relief valve.',
  'السرعة مش بتتحدد بالـ pressure، بتتحدد بالـ flow. عشان كده بنستخدم proportional valve.',
  'الـ proportional valve بيقلل الـ flow اللي رايح للـ actuator، فالحركة تبقى أبطأ، والـ pressure يفضل زي ما هو.',
  'خلاصة المحاضرة: الـ load بيحدد الـ pressure، والـ relief valve بيحمي، والـ proportional valve بيتحكم في الـ flow وبالتالي في السرعة.'
];

const GAP = 2200;          // ms a line takes to be "said"

export function segments() {
  let t = 0;
  return LINES.map((text) => {
    const s = { text, t0: t, t1: t + GAP / 1000 };
    t += GAP / 1000;
    return s;
  });
}

/* The same retrieval the Ask tab uses, so the answer the demo gives and the
   answer the notebook is seeded with are the same answer, every run. */
export function answerFor(segs, q) {
  const idx = index(segs);
  const hits = search(idx, q, 3);
  if (!hits.length || hits[0].s < 0.45) return { q, none: true, lines: [] };
  const top = hits.filter(h => h.s >= hits[0].s * 0.45).slice(0, 2).map(h => segs[h.i]);
  return { q, lines: top };
}

function say(lines) {
  const seen = new Set();
  return lines.map(l => (l.text || '').trim()).filter(t => t && !seen.has(t) && seen.add(t)).join(' ');
}

/* A complete notebook, for the moment before anything has been recorded on this
   laptop: the same lecture the demo plays, already settled, with its answer. */
export function lecture(date) {
  const segs = segments();
  const entry = answerFor(segs, QUESTION);
  const first = entry.lines[0];
  const askLog = first ? [{
    q: QUESTION,
    a: say(entry.lines),
    cite: 'REC ' + mmss(first.t0),
    at: new Date().toISOString(),
    lines: entry.lines.slice(0, 3).map(l => ({ t: l.text.trim(), at: mmss(l.t0) })),
    none: false
  }] : [];
  return {
    id: 'lec-demo',
    demo: true,
    title: META.title,
    course: META.course,
    code: META.code,
    date: date || '',
    lang: META.lang,
    duration: Math.round(segs[segs.length - 1].t1),
    segments: segs,
    askLog,
    createdAt: Date.now()
  };
}

/* api: { line(text), rms(v), wait(ms), stop(), ask(q), openAnswer(i), openSource() } */
export async function drive(api) {
  for (let i = 0; i < LINES.length; i++) {
    const beats = 8;
    for (let b = 0; b < beats; b++) {
      api.rms(0.3 + Math.random() * 0.6);
      await api.wait(GAP / beats);
    }
    api.line(LINES[i]);
  }
  await api.wait(600);
  const lec = await api.stop();        // settles, saves, the cover comes up
  await api.wait(1200);                // the cover, so the lecture has a name
  api.openBook();                      // the spread opens
  await api.wait(1400);
  await api.ask(QUESTION);             // the question, answered from this lecture
  await api.wait(2000);
  api.openAnswer(0);                   // the answer in full, with the line it came from
  await api.wait(2600);
  api.openSource();                    // the notebook, at that line
  return lec;
}
