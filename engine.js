// Silence is generated in memory and played like any clip, so Android keeps the media
// session going in the background instead of throttling a JavaScript timer.
function silence(seconds) {
  const rate = 8000, n = Math.round(seconds * rate), v = new DataView(new ArrayBuffer(44 + n));
  const text = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, 'data'); v.setUint32(40, n, true);
  new Uint8Array(v.buffer, 44).fill(128);
  return new Blob([v.buffer], { type: 'audio/wav' });
}
// Playback state machine. One <audio> element, one "run" token.
// status: idle | playing | paused.  Every start/stop bumps `run`, so stale callbacks do nothing.
export class Engine {
  constructor(getBlob, on) {
    this.getBlob = getBlob; this.on = on; // {change, time, done, error, log?}
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.run = 0; this.status = 'idle'; this.steps = []; this.i = 0;
    this.url = null; this.speed = 1;
    this.audio.addEventListener('ended', () => { if (this.clipRun === this.run && this.audio.ended) this.next(); });
    this.audio.addEventListener('timeupdate', () => this.on.time());
    // Interruption from outside (call, headphones, another app).
    this.audio.addEventListener('pause', () => {
      if (this.status === 'playing' && this.clipRun === this.run && this.audio.paused && !this.audio.ended) {
        this.status = 'paused'; this.on.change();
      }
    });
    this.audio.addEventListener('error', () => { if (this.clipRun === this.run) this.fail(this.run); });
  }
  get step() { return this.steps[this.i]; }
  load(steps) { this.cancel(); this.steps = steps; this.i = 0; this.played = 0; this.status = 'idle'; this.on.change(); }
  cancel() {
    this.run++;
    this.clipRun = null; this.ready = false;
    this.audio.pause();
    if (this.url) { this.audio.removeAttribute('src'); this.audio.load(); URL.revokeObjectURL(this.url); this.url = null; }
  }
  stop() { this.cancel(); this.status = 'idle'; this.i = 0; this.on.change(); }
  play() {
    if (this.status === 'playing' || !this.steps.length) return;
    const resume = this.status === 'paused';
    this.status = 'playing';
    if (resume && this.ready) this.startAudio(this.run);
    else if (!resume || !this.loading) this.begin();
    this.on.change();
  }
  pause() {
    if (this.status !== 'playing') return;
    this.status = 'paused';
    this.audio.pause(); this.on.change();
  }
  async begin() {
    const step = this.step, run = ++this.run;
    this.ready = false;
    this.on.change();
    this.loading = true;
    let blob;
    try { blob = step.type === 'pause' ? silence(step.seconds) : await this.getBlob(step.type); } catch { blob = null; }
    if (run !== this.run) return;
    this.loading = false;
    if (!blob) return this.fail(run);
    this.audio.pause();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.clipRun = run; this.audio.src = this.url; this.ready = true;
    this.setSpeed(this.speed);
    if (this.status === 'playing') { this.on.log?.(step); this.startAudio(run); }
  }
  startAudio(run) {
    this.audio.play().then(() => { if (run === this.run) this.played++; }).catch(e => {
      if (run !== this.run || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') { this.status = 'paused'; this.on.change(); }
      else this.fail(run);
    });
  }
  fail(run) {
    if (run !== this.run) return;
    const type = this.step.type;
    this.on.error(type);
    // Drop every step that needs the broken clip and carry on with the rest.
    const rest = this.steps.slice(this.i + 1).filter(s => s.type !== type);
    while (rest[0]?.type === 'pause') rest.shift(); // no silence after a clip that never played
    this.steps = this.steps.slice(0, this.i).concat(this.steps[this.i], rest);
    this.next();
  }
  next() {
    if (this.i + 1 < this.steps.length) {
      this.i++; this.ready = false;
      if (this.status === 'playing') this.begin();
      return;
    }
    const wasPlaying = this.status === 'playing', ok = this.played > 0;
    this.cancel(); this.status = 'idle'; this.i = 0; this.on.change();
    if (wasPlaying) this.on.done(ok);
  }
  setSpeed(v) { this.speed = v;
    const rate = this.step?.type === 'pause' ? 1 : v; // pauses keep their real length
    this.audio.defaultPlaybackRate = rate; this.audio.playbackRate = rate; this.audio.preservesPitch = true; }
  setVolume(v) { this.audio.volume = v; }
}
