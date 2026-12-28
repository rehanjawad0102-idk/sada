import * as db from './db.js';
import { clean } from './sequence.js';
const toData = blob => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob);
});
const refs = p => p.lessons.flatMap(l => l.sentences.flatMap(s => [s.ar, s.en, s.combined])).filter(Boolean);
export async function makeBackup(settings, withAudio) {
  const playlists = await db.all('playlists');
  const parts = [JSON.stringify({ app: 'sada', version: 1, settings, playlists }).slice(0, -1), ',"audio":['];
  if (withAudio) {
    let first = true;
    for (const id of new Set(playlists.flatMap(refs))) {
      const a = await db.get('audio', id); if (!a) continue;
      // Each clip becomes its own Blob part so we never build one giant string.
      parts.push(new Blob([(first ? '' : ',') + JSON.stringify({ id, name: a.name, data: await toData(a.blob) })]));
      first = false;
    }
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}
const str = v => typeof v === 'string' ? v : '';
const id = v => /^[a-z0-9]{4,40}$/i.test(v) ? v : null;
export async function restoreBackup(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { throw new Error('That file is not a readable backup.'); }
  if (d?.app !== 'sada' || !Array.isArray(d.playlists)) throw new Error('That file is not a backup from this app.');
  const playlists = d.playlists.map(p => ({
    id: id(p.id) || db.uid(), name: str(p.name) || 'Playlist', created: +p.created || Date.now(),
    lessons: (p.lessons || []).map(l => ({ id: id(l.id) || db.uid(), name: str(l.name) || 'Lesson',
      sentences: (l.sentences || []).map(s => ({ id: id(s.id) || db.uid(), name: str(s.name),
        arabicText: str(s.arabicText), englishText: str(s.englishText), ar: id(s.ar), en: id(s.en), combined: id(s.combined) })) }))
  }));
  for (const a of d.audio || []) {
    if (!id(a.id) || !/^data:[^,]*;base64,/.test(a.data)) continue;
    const [head, body] = a.data.split(',');
    const bytes = Uint8Array.from(atob(body), c => c.charCodeAt(0));
    await db.put('audio', { id: a.id, name: str(a.name), blob: new Blob([bytes], { type: head.slice(5).split(';')[0] }) });
  }
  for (const p of playlists) await db.put('playlists', p);
  return { ids: playlists.map(p => p.id), count: playlists.length, settings: d.settings ? clean(d.settings) : null };
}
