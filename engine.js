// Playback state machine. One <audio> element, one silence timer, one "run" token.
// status: idle | playing | paused.  Every start/stop bumps `run`, so stale callbacks do nothing.
export class Engine {
  constructor(getBlob, on) {
    this.getBlob = getBlob; this.on = on; // {change, time, done, error, log?}
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.run = 0; this.status = 'idle'; this.steps = []; this.i = 0;
    this.timer = null; this.url = null; this.speed = 1;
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
    clearTimeout(this.timer); this.timer = null;
    this.clipRun = null; this.ready = false; this.remaining = null;
    this.audio.pause();
    if (this.url) { this.audio.removeAttribute('src'); this.audio.load(); URL.revokeObjectURL(this.url); this.url = null; }
  }
  stop() { this.cancel(); this.status = 'idle'; this.i = 0; this.on.change(); }
  play() {
    if (this.status === 'playing' || !this.steps.length) return;
    const resume = this.status === 'paused';
    this.status = 'playing';
    if (resume && this.step.type === 'pause') this.wait();
    else if (resume && this.ready) this.startAudio(this.run);
    else if (!resume || !this.loading) this.begin();
    this.on.change();
  }
  pause() {
    if (this.status !== 'playing') return;
    this.status = 'paused';
    if (this.timer) {
      clearTimeout(this.timer); this.timer = null;
      this.remaining = Math.max(0, this.remaining - (performance.now() - this.since));
    }
    this.audio.pause(); this.on.change();
  }
  async begin() {
    const step = this.step, run = ++this.run;
    clearTimeout(this.timer); this.timer = null; this.ready = false; this.remaining = null;
    this.on.change();
    if (step.type === 'pause') { this.remaining = step.seconds * 1000; this.on.log?.(step); return this.wait(); }
    this.loading = true;
    let blob;
    try { blob = await this.getBlob(step.type); } catch { blob = null; }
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
  wait() {
    this.since = performance.now();
    const run = this.run;
    this.timer = setTimeout(() => { if (run === this.run) { this.timer = null; this.next(); } }, this.remaining);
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
  setSpeed(v) { this.speed = v; this.audio.defaultPlaybackRate = v; this.audio.playbackRate = v; this.audio.preservesPitch = true; }
  setVolume(v) { this.audio.volume = v; }
}
