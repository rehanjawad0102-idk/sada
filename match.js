// Pair recordings by filename. Manual correction happens in the Import screen.
const AR = /(^|[\s_.\-()]|(?<=\d))(arabic|arab|ara|ar|a|عربي)(?=$|[\s_.\-()]|\d)/i;
const EN = /(^|[\s_.\-()]|(?<=\d))(english|eng|en|e)(?=$|[\s_.\-()]|\d)/i;
export const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
export function parse(name) {
  const base = name.replace(/\.[^.]+$/, '');
  const lang = AR.test(base) ? 'ar' : EN.test(base) ? 'en' : null;
  const rest = lang ? base.replace(lang === 'ar' ? AR : EN, '$1') : base;
  const key = rest.toLowerCase().replace(/[\s_.\-()]+/g, ' ').trim().replace(/\b0+(?=\d)/g, '');
  return { lang, key };
}
export function autoPair(files) {
  const rows = [], byKey = new Map();
  for (const f of [...files].sort(natural)) {
    const { lang, key } = parse(f.name);
    let row = byKey.get(key);
    if (!row || (lang && row[lang]) || (!lang)) {
      row = { key, ar: null, en: null };
      rows.push(row); if (lang) byKey.set(key, row);
    }
    row[lang || 'ar'] = f;
  }
  return rows;
}
// Two separate picks: first Arabic file goes with first English file, and so on.
export function orderPair(arabic, english) {
  const a = [...arabic].sort(natural), e = [...english].sort(natural);
  return Array.from({ length: Math.max(a.length, e.length) }, (_, i) => ({ ar: a[i] || null, en: e[i] || null }));
}
