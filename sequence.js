// Pure functions: turn settings + sentence into a flat list of steps.
export const DEFAULTS = {
  mode: 'arabic-first', arReps: 2, enReps: 1, pauseBetween: 2, pauseBeforeEn: 0, pauseAfterEn: 2, cycles: 2,
  autoNext: true, autoLesson: true, shuffle: false, continuous: false, theme: 'system', speed: 1, volume: 1,
  custom: [{ type: 'ar', count: 2, seconds: 2 }, { type: 'pause', count: 1, seconds: 2 }, { type: 'en', count: 1, seconds: 2 }]
};
const int = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d;
export function clean(raw = {}) {
  const s = { ...DEFAULTS, ...raw };
  s.arReps = int(s.arReps, 1, 10, 2); s.enReps = int(s.enReps, 1, 5, 1); s.cycles = int(s.cycles, 1, 10, 2);
  for (const k of ['pauseBetween', 'pauseBeforeEn', 'pauseAfterEn']) s[k] = int(s[k], 0, 10, DEFAULTS[k]);
  if (!['arabic-first', 'pair', 'custom'].includes(s.mode)) s.mode = 'arabic-first';
  if (!['system', 'light', 'dark'].includes(s.theme)) s.theme = 'system';
  s.speed = Math.min(2, Math.max(.5, +s.speed || 1));
  s.volume = Number.isFinite(+s.volume) ? Math.min(1, Math.max(0, +s.volume)) : 1;
  s.custom = (Array.isArray(s.custom) ? s.custom : DEFAULTS.custom)
    .filter(b => b && ['ar', 'en', 'pause'].includes(b.type))
    .map(b => ({ type: b.type, count: int(b.count, 1, 10, 1), seconds: int(b.seconds, 0, 10, 2) }));
  return s;
}
export function buildSteps(sentence, raw) {
  const s = clean(raw);
  const steps = [];
  const pause = (seconds, cycle) => { if (seconds > 0) steps.push({ type: 'pause', seconds, cycle }); };
  const clips = (type, n, gap, cycle) => {
    if (!sentence[type]) return;
    for (let i = 1; i <= n; i++) {
      steps.push({ type, rep: i, of: n, cycle });
      if (i < n) pause(gap, cycle);
    }
  };
  for (let c = 1; c <= s.cycles; c++) {
    if (sentence.combined) {
      clips('combined', 1, 0, c); pause(s.pauseAfterEn, c);
    } else if (s.mode === 'custom') {
      // "seconds" on an audio block is the gap between its own repeats.
      for (const b of s.custom) b.type === 'pause' ? pause(b.seconds * b.count, c) : clips(b.type, b.count, b.seconds, c);
    } else {
      clips('ar', s.mode === 'pair' ? 1 : s.arReps, s.pauseBetween, c);
      if (sentence.ar && sentence.en) pause(s.pauseBeforeEn, c);
      clips('en', s.mode === 'pair' ? 1 : s.enReps, s.pauseBetween, c);
      pause(s.pauseAfterEn, c);
    }
  }
  return { steps: steps.some(x => x.type !== 'pause') ? steps : [], cycles: s.cycles };
}
