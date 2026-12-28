import * as db from './db.js';
import { clean, buildSteps, DEFAULTS } from './sequence.js';
import { Engine } from './engine.js';
import { autoPair, orderPair } from './match.js';
import { makeBackup, restoreBackup } from './backup.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let settings = clean(), playlists = [], playlist, lesson, sentence = null;
let repeatOne = false, order = [], failures = 0, staged = [], stagedMode = 'separate', wake = null;

const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); };
window.addEventListener('unhandledrejection', e => toast('Something went wrong: ' + (e.reason?.message || e.reason)));

const engine = new Engine(async type => (await db.get('audio', sentence?.[type]))?.blob, {
  change: () => renderPlayer(),
  time: () => renderTime(),
  done: ok => finished(ok),
  error: type => toast(`Could not play the ${({ ar: 'Arabic', en: 'English', combined: 'combined' })[type]} recording. It may be missing or unsupported.`),
  log: step => window.__log?.push({ t: performance.now(), type: step.type, id: sentence.id, seconds: step.seconds })
});

/* ---------- data ---------- */
const newLesson = (name = 'Lesson 1') => ({ id: db.uid(), name, sentences: [] });
const save = () => db.put('playlists', playlist);
const saveSettings = () => db.put('kv', settings, 'settings');
const savePos = () => db.put('kv', { playlist: playlist.id, lesson: lesson.id, sentence: sentence?.id }, 'position');
const everySentence = () => playlist.lessons.flatMap(l => l.sentences);
async function collectGarbage() {
  const used = new Set((await db.all('playlists')).flatMap(p => p.lessons.flatMap(l => l.sentences.flatMap(s => [s.ar, s.en, s.combined]))));
  for (const id of await db.keys('audio')) if (!used.has(id)) await db.del('audio', id);
}
async function loadAll(pos) {
  playlists = (await db.all('playlists')).sort((a, b) => a.created - b.created);
  if (!playlists.length) { const p = { id: db.uid(), name: 'My Arabic', created: Date.now(), lessons: [newLesson()] }; await db.put('playlists', p); playlists = [p]; }
  playlist = playlists.find(p => p.id === pos?.playlist) || playlists[0];
  if (!playlist.lessons.length) playlist.lessons.push(newLesson());
  lesson = playlist.lessons.find(l => l.id === pos?.lesson) || playlist.lessons[0];
  select(lesson.sentences.find(s => s.id === pos?.sentence) || lesson.sentences[0] || null);
  renderAll();
}

/* ---------- navigation and playback rules ---------- */
function reshuffle() {
  order = lesson.sentences.map(s => s.id);
  if (!settings.shuffle) return;
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  if (sentence && order.includes(sentence.id)) { order.splice(order.indexOf(sentence.id), 1); order.unshift(sentence.id); }
}
function select(s, autoplay = false) {
  sentence = s;
  if (s && !order.includes(s.id)) reshuffle();
  engine.load(s ? buildSteps(s, settings).steps : []);
  if (s) savePos();
  if (autoplay && s) engine.play();
  renderList();
}
function setLesson(l) { lesson = l; sentence = null; order = []; reshuffle(); renderHeader(); }
// Returns the neighbouring sentence, moving between lessons when allowed. null = end reached.
function neighbour(dir, crossLessons, wrap) {
  if (!lesson.sentences.length) return null;
  if (order.length !== lesson.sentences.length || !order.every(id => lesson.sentences.some(s => s.id === id))) reshuffle();
  const at = order.indexOf(sentence?.id) + dir;
  const byId = id => lesson.sentences.find(s => s.id === id);
  if (at >= 0 && at < order.length) return byId(order[at]);
  if (crossLessons) {
    const filled = playlist.lessons.filter(l => l.sentences.length);
    let n = filled.indexOf(lesson) + dir;
    if (n < 0 || n >= filled.length) { if (!wrap) return null; n = (n + filled.length) % filled.length; }
    if (filled[n] !== lesson) setLesson(filled[n]); else { sentence = null; reshuffle(); }
  } else if (!wrap) return null;
  else if (settings.shuffle) { sentence = null; reshuffle(); }
  return byId(order[dir > 0 ? 0 : order.length - 1]);
}
function finished(ok) {
  failures = ok ? 0 : failures + 1;
  if (failures >= Math.max(1, Math.min(3, everySentence().length))) { failures = 0; toast('Stopped: recordings could not be played. Check them in Playlist.'); return; }
  if (repeatOne) return select(sentence, true);
  if (!settings.autoNext) return;
  const n = neighbour(1, settings.autoLesson, settings.continuous);
  if (n) select(n, true); else toast(settings.autoLesson ? 'End of playlist' : 'End of lesson');
}
function skip(dir) {
  const playing = engine.status === 'playing';
  const n = neighbour(dir, true, true);
  if (n) select(n, playing);
}
async function keepAwake() {
  try {
    if (engine.status === 'playing' && !wake && document.visibilityState === 'visible') {
      wake = 'pending'; wake = await navigator.wakeLock?.request('screen') || null;
      wake?.addEventListener('release', () => wake = null);
    } else if (engine.status !== 'playing' && wake?.release) { await wake.release(); wake = null; }
  } catch { wake = null; }
}
document.addEventListener('visibilitychange', keepAwake);

/* ---------- player view ---------- */
const fmt = s => Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
function renderPlayer() {
  const i = lesson ? lesson.sentences.indexOf(sentence) : -1;
  const st = engine.status, step = engine.step;
  $('#counter').textContent = sentence ? `Sentence ${i + 1} of ${lesson.sentences.length}` : '';
  $('#arabic').textContent = sentence ? sentence.arabicText || sentence.name : 'أهلاً';
  $('#english').textContent = sentence ? sentence.englishText : 'Go to Import to add your recordings.';
  $('#cycle').textContent = step?.cycle ? `Cycle ${step.cycle} of ${settings.cycles}` : '';
  let text = sentence && !engine.steps.length ? 'No recording for this sentence' : sentence ? 'Ready' : '';
  if (sentence && st !== 'idle' && step) {
    text = step.type === 'pause' ? `Silence · ${step.seconds}s` : `${({ ar: 'Arabic', en: 'English', combined: 'Recording' })[step.type]}${step.of > 1 ? ` · repeat ${step.rep} of ${step.of}` : ''}`;
    if (st === 'paused') text = 'Paused · ' + text;
  }
  $('#stage').textContent = text;
  $('#steps').innerHTML = engine.steps.map((s, n) => `<i class="${s.type === 'pause' ? 'p ' : ''}${st === 'idle' ? '' : n < engine.i ? 'done' : n === engine.i ? 'now' : ''}"></i>`).join('');
  $('#play').textContent = st === 'playing' ? '⏸' : '▶';
  $('#play').setAttribute('aria-label', st === 'playing' ? 'Pause' : 'Play');
  for (const id of ['#play', '#restart', '#prev', '#next']) $(id).disabled = !sentence;
  $('#repeat').setAttribute('aria-pressed', repeatOne);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = st === 'playing' ? 'playing' : 'paused';
    if (window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: sentence?.englishText || sentence?.name || 'Sada', artist: playlist?.name || '' });
  }
  renderTime(); keepAwake();
}
function renderTime() {
  const a = engine.audio, live = engine.ready && engine.step?.type !== 'pause';
  const d = live && Number.isFinite(a.duration) ? a.duration : 0;
  $('#seek').disabled = !d;
  $('#seek').value = d ? Math.round(a.currentTime / d * 1000) : 0;
  $('#tNow').textContent = fmt(d ? a.currentTime : 0); $('#tDur').textContent = fmt(d);
}
function applySettings() {
  engine.setSpeed(settings.speed); engine.setVolume(settings.volume);
  $('#speed').value = settings.speed; $('#speedOut').textContent = (+settings.speed).toFixed(2) + '×';
  $('#volume').value = settings.volume; $('#volOut').textContent = Math.round(settings.volume * 100) + '%';
  const dark = settings.theme === 'dark' || settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name=theme-color]').content = dark ? '#0f1413' : '#f4f3ef';
}
// Sequence changes apply immediately when stopped, otherwise from the next sentence or restart.
function changed() {
  settings = clean(settings); saveSettings(); applySettings();
  if (engine.status === 'idle') engine.load(sentence ? buildSteps(sentence, settings).steps : []);
  else renderPlayer();
}

function renderHeader() {
  const opts = (items, cur) => items.map(x => `<option value="${x.id}" ${x === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  $('#playlistSel').innerHTML = opts(playlists, playlist);
  $('#lessonSel').innerHTML = opts(playlist.lessons, lesson);
}

/* ---------- playlist view ---------- */
function renderList() {
  if ($('#list').hidden || !playlist) return;
  $('#list').innerHTML = `<div class="row">
    <button data-a="newPlaylist">＋ Playlist</button><button data-a="renPlaylist">Rename</button><button data-a="delPlaylist" class="danger">Delete</button></div>
    <div class="row"><button data-a="newLesson">＋ Lesson</button><button data-a="renLesson">Rename lesson</button><button data-a="delLesson" class="danger">Delete lesson</button><button data-a="bulk">Paste texts</button></div>
    <p class="hint">Tap a sentence to select it, ✎ to edit. Drag ≡ to reorder.</p>
    <div id="items">${lesson.sentences.map((s, i) => `<div class="item ${s === sentence ? 'current' : ''}" data-id="${s.id}">
      <span class="handle" aria-label="Drag to reorder">≡</span>
      <button class="txt" data-a="pick"><b dir="auto">${esc(s.arabicText || s.name)}</b><small>${i + 1}. ${esc(s.englishText || 'No translation text')} · ${s.combined ? 'combined' : [s.ar ? 'Arabic ✓' : 'Arabic missing', s.en ? 'English ✓' : 'English missing'].join(', ')}</small></button>
      <button data-a="edit" aria-label="Edit sentence">✎</button></div>`).join('') || '<p class="hint">This lesson is empty. Use Import to add recordings.</p>'}</div>`;
}
let drag = null;
$('#list').addEventListener('pointerdown', e => {
  if (!e.target.closest('.handle')) return;
  drag = e.target.closest('.item'); drag.classList.add('dragging'); e.preventDefault();
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#items .item');
  if (over && over !== drag) { const r = over.getBoundingClientRect(); over[e.clientY < r.top + r.height / 2 ? 'before' : 'after'](drag); }
  if (e.clientY < 80) scrollBy(0, -14); else if (e.clientY > innerHeight - 130) scrollBy(0, 14);
});
const drop = () => {
  if (!drag) return;
  drag = null;
  const ids = [...document.querySelectorAll('#items .item')].map(x => x.dataset.id);
  lesson.sentences.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  save(); reshuffle(); renderList(); renderPlayer();
};
document.addEventListener('pointerup', drop); document.addEventListener('pointercancel', drop);

/* ---------- dialogs ---------- */
const dlg = $('#dlg');
let preview = new Audio(), previewUrl = null;
function stopPreview() { preview.pause(); if (previewUrl) { preview.removeAttribute('src'); URL.revokeObjectURL(previewUrl); previewUrl = null; } }
function playPreview(blob) {
  if (!blob) return toast('No recording to preview');
  engine.pause(); stopPreview();
  previewUrl = URL.createObjectURL(blob); preview.src = previewUrl;
  preview.play().catch(() => toast('This file cannot be played by your browser.'));
}
dlg.addEventListener('close', stopPreview);
function open(html, handlers) {
  dlg.innerHTML = html; dlg.showModal();
  dlg.onclick = e => { const b = e.target.closest('[data-d]'); if (b) handlers[b.dataset.d]?.(b); };
}
function ask(title, value) {
  return new Promise(res => {
    let out = null;
    open(`<h2>${esc(title)}</h2>${value === undefined ? '' : `<input type="text" id="ans" value="${esc(value)}">`}<div class="row"><button data-d="no">Cancel</button><button data-d="yes" class="primary">OK</button></div>`,
      { no: () => dlg.close(), yes: () => { out = value === undefined ? true : $('#ans').value.trim(); dlg.close(); } });
    dlg.addEventListener('close', () => res(out), { once: true });
  });
}
function pickFiles(multiple, accept = 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.amr,.3gp') {
  return new Promise(res => {
    const p = $('#picker'); p.value = ''; p.multiple = multiple; p.accept = accept;
    p.onchange = () => res([...p.files]); p.click();
  });
}
const storeAudio = async file => { const id = db.uid(); await db.put('audio', { id, name: file.name, blob: file }); return id; };

async function editSentence(s) {
  const d = { ...s }, fresh = {};
  const names = {};
  for (const k of ['ar', 'en', 'combined']) if (d[k]) names[k] = (await db.get('audio', d[k]))?.name || 'file missing';
  const slot = (k, label) => `<div class="pair"><b>${label}</b><div class="hint">${esc(fresh[k]?.name || (d[k] ? names[k] : 'No file'))}</div><div class="row">
    <button data-d="play" data-k="${k}">▶ Preview</button><button data-d="replace" data-k="${k}">${d[k] || fresh[k] ? 'Replace' : 'Add'}</button><button data-d="remove" data-k="${k}" class="danger">Remove</button></div></div>`;
  const slots = () => (d.combined || fresh.combined ? slot('combined', 'Combined recording') : slot('ar', 'Arabic') + slot('en', 'English') + '<button data-d="swap">⇅ Swap Arabic and English</button>');
  const refresh = () => $('#slots').innerHTML = slots();
  open(`<h2>Edit sentence</h2>
    <label class="block">Name<input type="text" id="eName" value="${esc(d.name)}"></label>
    <label class="block">Arabic text<textarea id="eAr" dir="rtl" lang="ar" rows="2">${esc(d.arabicText)}</textarea></label>
    <label class="block">English text<textarea id="eEn" rows="2">${esc(d.englishText)}</textarea></label>
    <div id="slots">${slots()}</div>
    <label class="block">Lesson<select id="eLesson">${playlist.lessons.map(l => `<option value="${l.id}" ${l === lesson ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
    <div class="row"><button data-d="del" class="danger">Delete sentence</button><button data-d="cancel">Cancel</button><button data-d="ok" class="primary">Save</button></div>`, {
    cancel: () => dlg.close(),
    play: async b => playPreview(fresh[b.dataset.k] || (await db.get('audio', d[b.dataset.k]))?.blob),
    replace: async b => { const [f] = await pickFiles(false); if (f) { fresh[b.dataset.k] = f; refresh(); } },
    remove: b => { const k = b.dataset.k; d[k] = null; delete fresh[k]; refresh(); },
    swap: () => { [d.ar, d.en] = [d.en, d.ar]; [names.ar, names.en] = [names.en, names.ar]; [fresh.ar, fresh.en] = [fresh.en, fresh.ar]; refresh(); },
    del: async () => {
      dlg.close(); if (!await ask('Delete this sentence and its recordings?')) return;
      lesson.sentences.splice(lesson.sentences.indexOf(s), 1); await save(); await collectGarbage();
      select(s === sentence ? lesson.sentences[0] || null : sentence); renderList();
    },
    ok: async () => {
      for (const k of Object.keys(fresh)) if (fresh[k]) d[k] = await storeAudio(fresh[k]);
      Object.assign(s, d, { name: $('#eName').value.trim(), arabicText: $('#eAr').value.trim(), englishText: $('#eEn').value.trim() });
      const to = playlist.lessons.find(l => l.id === $('#eLesson').value);
      if (to !== lesson) { lesson.sentences.splice(lesson.sentences.indexOf(s), 1); to.sentences.push(s); }
      dlg.close(); await save(); await collectGarbage();
      if (s === sentence) select(lesson.sentences.includes(s) ? s : lesson.sentences[0] || null);
      renderList(); renderPlayer();
    }
  });
}
function bulkTexts() {
  if (!lesson.sentences.length) return toast('Import recordings first, then paste the texts.');
  open(`<h2>Paste texts</h2><p class="hint">One sentence per line, in list order: Arabic | English. Lines update sentences from the top; blank parts are left unchanged.</p>
    <textarea id="bulk" rows="10" dir="auto" placeholder="شحالك؟ | How are you?">${esc(lesson.sentences.map(s => s.arabicText || s.englishText ? `${s.arabicText} | ${s.englishText}` : '').join('\n').trimEnd())}</textarea>
    <div class="row"><button data-d="no">Cancel</button><button data-d="yes" class="primary">Apply</button></div>`, {
    no: () => dlg.close(),
    yes: async () => {
      $('#bulk').value.split('\n').forEach((line, i) => {
        const s = lesson.sentences[i]; if (!s) return;
        const [a, ...e] = line.split('|');
        if (a.trim()) s.arabicText = a.trim();
        if (e.join('|').trim()) s.englishText = e.join('|').trim();
      });
      dlg.close(); await save(); renderList(); renderPlayer();
    }
  });
}

const actions = {
  pick: s => { select(s, engine.status === 'playing'); },
  edit: s => editSentence(s),
  bulk: bulkTexts,
  async newPlaylist() {
    const name = await ask('New playlist name', ''); if (!name) return;
    const p = { id: db.uid(), name, created: Date.now(), lessons: [newLesson()] };
    await db.put('playlists', p); await loadAll({ playlist: p.id });
  },
  async renPlaylist() { const n = await ask('Rename playlist', playlist.name); if (n) { playlist.name = n; await save(); renderHeader(); } },
  async delPlaylist() { if (await ask(`Delete playlist "${playlist.name}" and its recordings?`)) { engine.stop(); await db.del('playlists', playlist.id); await collectGarbage(); await loadAll(); } },
  async newLesson() {
    const name = await ask('New lesson name', `Lesson ${playlist.lessons.length + 1}`); if (!name) return;
    const l = newLesson(name); playlist.lessons.push(l); await save(); setLesson(l); select(null); renderList(); renderImport();
  },
  async renLesson() { const n = await ask('Rename lesson', lesson.name); if (n) { lesson.name = n; await save(); renderHeader(); } },
  async delLesson() {
    if (!await ask(`Delete lesson "${lesson.name}" and its recordings?`)) return;
    playlist.lessons.splice(playlist.lessons.indexOf(lesson), 1);
    if (!playlist.lessons.length) playlist.lessons.push(newLesson());
    await save(); await collectGarbage(); setLesson(playlist.lessons[0]); select(lesson.sentences[0] || null); renderList();
  }
};
$('#list').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const id = b.closest('.item')?.dataset.id;
  actions[b.dataset.a](lesson.sentences.find(s => s.id === id));
});

/* ---------- import view ---------- */
const stagedFiles = () => staged.flatMap(r => [r.ar, r.en]).filter(Boolean);
function renderImport() {
  const files = stagedFiles();
  const sel = (r, i, k) => `<div class="row"><span class="tag">${k === 'ar' ? 'AR' : 'EN'}</span>
    <select data-row="${i}" data-k="${k}"><option value="">— none —</option>${files.map((f, n) => `<option value="${n}" ${f === r[k] ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
    <button data-i="preview" data-row="${i}" data-k="${k}" aria-label="Preview">▶</button></div>`;
  $('#import').innerHTML = `<p class="hint">Adding to <b>${esc(playlist.name)} › ${esc(lesson.name)}</b> (change at the top).</p>
    <div class="card"><h3>Separate Arabic and English recordings</h3>
      <p class="hint">Pick all files at once; names like 01_arabic / 01_english pair automatically.</p>
      <div class="row"><button data-i="auto" class="primary">Choose files</button></div>
      <p class="hint">Other names? Pick each language separately. They pair in filename order.</p>
      <div class="row"><button data-i="pickAr">1. Arabic files</button><button data-i="pickEn">2. English files</button></div></div>
    <div class="card"><h3>Combined recordings</h3><p class="hint">Each file already has Arabic and English.</p><button data-i="combined">Choose combined files</button></div>
    ${staged.length ? `<h2>Check the pairs (${staged.length})</h2>${staged.map((r, i) => `<div class="pair"><div class="row"><b>${i + 1}</b><span style="flex:1"></span><button data-i="drop" data-row="${i}" class="danger" aria-label="Remove row">✕</button></div>
      ${stagedMode === 'combined' ? `<div class="row"><span class="hint" style="flex:1">${esc(r.ar.name)}</span><button data-i="preview" data-row="${i}" data-k="ar">▶</button></div>` : sel(r, i, 'ar') + sel(r, i, 'en')}</div>`).join('')}
      <div class="row"><button data-i="cancel">Cancel</button><button data-i="save" class="primary">Add ${staged.length} sentence${staged.length > 1 ? 's' : ''}</button></div>` : ''}`;
}
let pickedAr = [], pickedEn = [];
const resetStaged = () => { staged = []; pickedAr = []; pickedEn = []; };
$('#import').addEventListener('change', e => {
  const { row, k } = e.target.dataset; if (row === undefined) return;
  const file = e.target.value === '' ? null : stagedFiles()[+e.target.value];
  const old = staged[row][k];
  // Moving a file into a slot swaps it with what was there, so nothing gets lost.
  for (const r of staged) for (const key of ['ar', 'en']) if (file && r[key] === file) r[key] = old;
  staged[row][k] = file;
  if (!file && old) staged.push({ ar: null, en: null, [k]: old });
  staged = staged.filter(r => r.ar || r.en);
  renderImport();
});
$('#import').addEventListener('click', async e => {
  const b = e.target.closest('[data-i]'); if (!b) return;
  const a = b.dataset.i, { row, k } = b.dataset;
  if (a === 'auto' || a === 'combined') {
    const f = await pickFiles(true); if (!f.length) return;
    resetStaged(); stagedMode = a === 'auto' ? 'separate' : 'combined';
    staged = a === 'auto' ? autoPair(f) : f.sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true })).map(x => ({ ar: x, en: null }));
  } else if (a === 'pickAr' || a === 'pickEn') {
    const f = await pickFiles(true); if (!f.length) return;
    if (a === 'pickAr') pickedAr = f; else pickedEn = f;
    stagedMode = 'separate'; staged = orderPair(pickedAr, pickedEn);
  } else if (a === 'preview') return playPreview(staged[row][k]);
  else if (a === 'drop') staged.splice(row, 1);
  else if (a === 'cancel') resetStaged();
  else if (a === 'save') {
    b.disabled = true; stopPreview();
    const added = [];
    try {
      for (const r of staged) {
        const first = r.ar || r.en;
        const s = { id: db.uid(), name: first.name.replace(/\.[^.]+$/, ''), arabicText: '', englishText: '', ar: null, en: null, combined: null };
        if (stagedMode === 'combined') s.combined = await storeAudio(r.ar);
        else { if (r.ar) s.ar = await storeAudio(r.ar); if (r.en) s.en = await storeAudio(r.en); }
        added.push(s);
      }
      lesson.sentences.push(...added); await save();
    } catch (err) {
      lesson.sentences = lesson.sentences.filter(s => !added.includes(s)); await collectGarbage().catch(() => {});
      b.disabled = false; return toast('Could not save. The tablet may be low on storage.');
    }
    navigator.storage?.persist?.();
    resetStaged(); reshuffle(); if (!sentence) select(added[0]);
    toast(`Added ${added.length}. Use “Paste texts” to add Arabic and English text.`); show('list');
  }
  renderImport();
});

/* ---------- settings view ---------- */
const stepper = (key, label, min, max, unit = '') => `<div class="field"><span>${label}</span><span class="stepper">
  <button data-s="${key}" data-v="-1" aria-label="Less: ${label}" ${settings[key] <= min ? 'disabled' : ''}>−</button><output>${settings[key]}${unit}</output>
  <button data-s="${key}" data-v="1" aria-label="More: ${label}" ${settings[key] >= max ? 'disabled' : ''}>＋</button></span></div>`;
const toggle = (key, label) => `<label class="field"><span>${label}</span><input type="checkbox" data-t="${key}" ${settings[key] ? 'checked' : ''}></label>`;
function renderSettings() {
  const m = settings.mode;
  const custom = settings.custom.map((b, i) => `<div class="pair"><div class="row">
      <select data-c="${i}" data-f="type">${[['ar', 'Arabic'], ['en', 'English'], ['pause', 'Silence']].map(([v, l]) => `<option value="${v}" ${b.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button data-c="${i}" data-f="up" aria-label="Move up">↑</button><button data-c="${i}" data-f="down" aria-label="Move down">↓</button><button data-c="${i}" data-f="remove" class="danger" aria-label="Remove block">✕</button></div>
    <div class="row">${b.type === 'pause' ? '' : `Times <input type="number" min="1" max="10" data-c="${i}" data-f="count" value="${b.count}">`}
      ${b.type === 'pause' ? 'Seconds' : 'Gap (s)'} <input type="number" min="0" max="10" data-c="${i}" data-f="seconds" value="${b.seconds}"></div></div>`).join('');
  $('#settings').innerHTML = `<div class="card"><h2>Sequence</h2>
    <select data-sel="mode" style="width:100%"><option value="arabic-first">Repeat Arabic, then English</option><option value="pair">Repeat the pair: Arabic → English</option><option value="custom">Custom sequence</option></select>
    ${m === 'arabic-first' ? stepper('arReps', 'Arabic repetitions', 1, 10) + stepper('enReps', 'English repetitions', 1, 5) + stepper('pauseBetween', 'Pause between repeats', 0, 10, 's') : ''}
    ${m === 'custom' ? `<p class="hint">Blocks play top to bottom.</p>${custom}<button data-add>＋ Add block</button>` : stepper('pauseBeforeEn', 'Pause before English', 0, 10, 's') + stepper('pauseAfterEn', 'Pause after English', 0, 10, 's')}
    ${stepper('cycles', 'Complete cycles per sentence', 1, 10)}
    <p class="hint">Combined recordings simply play once per cycle${m === 'custom' ? ', with the “pause after English” gap' : ''}. Changes made while playing apply from the next sentence or ↺.</p></div>
    <div class="card"><h2>Playback</h2>${toggle('autoNext', 'Auto-advance to next sentence')}${toggle('autoLesson', 'Auto-advance to next lesson')}${toggle('shuffle', 'Shuffle')}${toggle('continuous', 'Continuous (start again at the end)')}</div>
    <div class="card"><h2>Appearance</h2><select data-sel="theme" style="width:100%"><option value="system">Follow tablet</option><option value="light">Light</option><option value="dark">Dark</option></select></div>
    <div class="card"><h2>Backup</h2><label class="field"><span>Include recordings</span><input type="checkbox" id="withAudio" checked></label>
      <div class="row"><button data-export class="primary">Export backup</button><button data-restore>Restore backup</button><button data-reset>Reset settings</button></div>
      <p class="hint">Keep a copy outside the browser. Clearing site data erases everything stored here.</p></div>`;
  for (const k of ['mode', 'theme']) $(`[data-sel=${k}]`).value = settings[k];
}
$('#settings').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.s) settings[b.dataset.s] += +b.dataset.v;
  else if (b.dataset.c !== undefined) {
    const i = +b.dataset.c, c = settings.custom, f = b.dataset.f;
    if (f === 'remove') c.splice(i, 1);
    else { const j = i + (f === 'up' ? -1 : 1); if (j >= 0 && j < c.length) [c[i], c[j]] = [c[j], c[i]]; }
  } else if ('add' in b.dataset) settings.custom.push({ type: 'ar', count: 1, seconds: 2 });
  else if ('reset' in b.dataset) settings = clean({ ...DEFAULTS, custom: DEFAULTS.custom.map(x => ({ ...x })) });
  else if ('export' in b.dataset) {
    b.disabled = true;
    const url = URL.createObjectURL(await makeBackup(settings, $('#withAudio').checked));
    Object.assign(document.createElement('a'), { href: url, download: `sada-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000); b.disabled = false;
    return toast('Backup saved to Downloads');
  } else if ('restore' in b.dataset) {
    const [f] = await pickFiles(false, '.json,application/json'); if (!f) return;
    if (!await ask('Restore this backup? Playlists with the same identity are replaced; others are kept.')) return;
    try {
      engine.stop();
      const r = await restoreBackup(f);
      if (r.settings) { settings = r.settings; await saveSettings(); applySettings(); }
      // Drop empty starter playlists, then open a restored one.
      for (const p of await db.all('playlists')) if (!r.ids.includes(p.id) && !p.lessons.some(l => l.sentences.length)) await db.del('playlists', p.id);
      await collectGarbage(); await loadAll({ playlist: r.ids[0] }); renderSettings(); toast(`Restored ${r.count} playlist(s)`);
    } catch (err) { toast(err.message); }
    return;
  } else return;
  changed(); renderSettings();
});
$('#settings').addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (d.t) { settings[d.t] = t.checked; if (d.t === 'shuffle') { settings.shuffle = t.checked; reshuffle(); } }
  else if (d.sel) settings[d.sel] = t.value;
  else if (d.c !== undefined) settings.custom[d.c][d.f] = t.value;
  else return;
  changed(); renderSettings();
});

/* ---------- shell ---------- */
function show(view) {
  stopPreview();
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== view;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.view === view);
  ({ list: renderList, import: renderImport, settings: renderSettings, player: renderPlayer })[view]();
}
function renderAll() { renderHeader(); renderPlayer(); renderList(); if (!$('#import').hidden) renderImport(); }
$('nav').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.view); };
$('#playlistSel').onchange = async e => { engine.stop(); resetStaged(); order = []; await loadAll({ playlist: e.target.value }); };
$('#lessonSel').onchange = e => { setLesson(playlist.lessons.find(l => l.id === e.target.value)); select(lesson.sentences[0] || null); savePos(); renderAll(); };
const toggle_ = () => { stopPreview(); engine.status === 'playing' ? engine.pause() : engine.play(); };
$('#play').onclick = toggle_;
$('#prev').onclick = () => skip(-1);
$('#next').onclick = () => skip(1);
$('#restart').onclick = () => select(sentence, engine.status === 'playing');
$('#repeat').onclick = () => { repeatOne = !repeatOne; renderPlayer(); };
$('#seek').oninput = e => { const d = engine.audio.duration; if (Number.isFinite(d)) engine.audio.currentTime = Math.min(d - .05, e.target.value / 1000 * d); };
for (const k of ['speed', 'volume']) $('#' + k).oninput = e => { settings[k] = +e.target.value; applySettings(); saveSettings(); };
if ('mediaSession' in navigator) {
  const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
  h('play', () => engine.play()); h('pause', () => engine.pause()); h('previoustrack', () => skip(-1)); h('nexttrack', () => skip(1));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);

(async () => {
  try {
    settings = clean(await db.get('kv', 'settings') || {});
    applySettings();
    await loadAll(await db.get('kv', 'position'));
    document.body.dataset.ready = '1';
  } catch (e) { toast('Storage is unavailable. Do not use private/incognito mode.'); console.error(e); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => toast('Offline mode could not be set up.'));
})();
