// Sound: generated samples in assets/sfx (tools/gen_sfx.py) when present, otherwise the WebAudio synth below.
// PS-01 tiers (dB on the sfx bus) and the event table: docs/AUDIO.md. PS-02 key: G major pentatonic (G A B D E),
// one small warm room. PS-10: frequent sounds get random pitch, a minimum gap and a voice cap.
// Context handling (iOS interruptions, background, ad mute) reused from 元素精灵消消乐 src/audio.js.
import { BUILD } from './build.js';
const TIER_DB = { hero: 0, key: -3, accent: -6, ui: -10, warn: -12, frequent: -14, soft: -20, raw: 0 };   // raw: rendered tones (below)
const g = db => Math.pow(10, db / 20);
const loadBytes = url => fetch(url).then(r => ((r.ok || r.status === 0) ? r.arrayBuffer() : null)).then(ab => (ab && ab.byteLength ? ab : null));
const MUSIC_DB = -9;
const PENTA = [392.0, 440.0, 493.88, 587.33, 659.25];   // G A B D E
export const note = i => PENTA[((i % 5) + 5) % 5] * Math.pow(2, Math.floor(i / 5));
const MIN_GAP = { scrape: 0.03, roll: 0.06, bonk: 0.12, thud: 0.08, ui: 0.05 };
// PS-01 tier of each sampled sound (names = files in assets/sfx). Everything listed is downloaded at boot, so only
// sounds the current levels use are listed: the prototype's live_whale/fawn/kitten/dragon/castle and scrape_snow/moss
// stay in assets/sfx unused (add them back here if a level uses them again).
const SAMPLE_TIER = {
  scrape_sand: 'frequent', scrape_soil: 'frequent', scrape_dust: 'frequent', thud: 'accent', bonk: 'warn', undo: 'soft', ui: 'ui', whoosh: 'soft',
  win: 'hero', reveal: 'key', star: 'accent',
  live_ruins: 'key', live_art: 'key', live_magic: 'key', live_deep: 'key', live_garden: 'key',
  scrape_fog: 'frequent', scrape_silt: 'frequent', scrape_grass: 'frequent',
  ...Object.fromEntries(['duster', 'broom', 'sub', 'mower'].flatMap(t => [['move_' + t, 'soft'], ['stop_' + t, 'accent']])),
};
const HIT = /^(scrape_\w+|thud|bonk|stop_\w+)$/;
// Tones built live with WebAudio. Builds without live synthesis (src/build.js) play rendered copies of them instead:
// tools/render_synth.py makes assets/sfx/syn_<name>.mp3 with these same functions, at the level the game plays them.
export const TONES = {
  pluck: (s, k, detune = 1) => s._pluck(note(k) * detune, 'frequent', 0.55),   // under each scrape, climbing the scale (k 3-12)
  thud: (s, n = 3) => s._osc('sine', 120, 45, 'accent', 0.003, 0.8, 0.16 + Math.min(n, 6) * 0.02),   // body under the wall hit
  roll: s => s._noise('soft', 0.01, 0.8, 0.12, 'lowpass', 500, 300, 0.8),
  // one star fewer for this round: a single soft falling step, quieter than any success (PS-02)
  starloss: s => { s._pluck(note(5), 'soft', 0.45); s._pluck(note(2), 'soft', 0.4, 0.11); },
  // a dead end: two soft notes falling, darker and quieter than any success (PS-02)
  stuck: s => { [4, 1].forEach((k, i) => s._pluck(note(k), 'warn', 0.55, i * 0.13)); s._osc('triangle', note(1), note(1) * 0.94, 'warn', 0.02, 0.35, 0.45, 0.13); },
  hint: s => [5, 7, 9].forEach((k, i) => s._pluck(note(k), 'accent', 0.7, i * 0.06)),
};
const LIVE_ONLY = ['roll', 'starloss', 'stuck', 'hint'];   // tones with no recorded sample
export const RENDERED = [...LIVE_ONLY, 'thud', ...[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(k => 'pluck_' + k)].map(n => 'syn_' + n);
export const SAMPLE_NAMES = [...Object.keys(SAMPLE_TIER), ...(BUILD.synth ? [] : RENDERED)];

export class Sfx {
  constructor() { this.ctx = null; this._on = true; this.last = {}; this.live = 0; this.buf = {}; this.raw = {}; this.mbuf = {}; this.want = null; this.cur = null; this.long = new Map(); }
  get on() { return this._on; }
  set on(v) {
    this._on = v;
    if (this.mbus && !this.held) { const t = this.ctx.currentTime; this.mbus.gain.cancelScheduledValues(t); this.mbus.gain.setTargetAtTime(v ? g(MUSIC_DB) : 0, t, 0.08); }
  }
  // Sound held down whatever the player's own switch says: an ad on screen (adMute), or the portal's mute setting
  // (portalMute; portal rule: it takes priority over the in-game switch, which must not bring the sound back).
  get held() { return !!(this.adMuted || this.portalMuted); }

  music(name) {
    this.want = name;
    if (!this.ctx || (this.cur && this.cur.name === name)) return;
    if (this.cur) { const c = this.cur, t = this.ctx.currentTime; c.v.gain.setTargetAtTime(0, t, 0.25); c.src.stop(t + 1.5); this.cur = null; }
    if (!name) return;
    const start = b => {
      if (this.want !== name || (this.cur && this.cur.name === name)) return;
      const src = this.ctx.createBufferSource(), v = this.ctx.createGain(), t = this.ctx.currentTime;
      src.buffer = b; src.loop = true; src.loopStart = 0.03; src.loopEnd = b.duration - 0.03;
      v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(1, t + 1.2);
      src.connect(v); v.connect(this.mbus); src.start(t, 0.03);
      this.cur = { name, src, v };
    };
    if (this.mbuf[name]) return start(this.mbuf[name]);
    loadBytes(`assets/music/${name}.mp3`).then(ab => ab && this.ctx.decodeAudioData(ab, b => { this.mbuf[name] = b; start(b); }, () => {})).catch(() => {});
  }
  duck(db = -10, hold = 1.6) {
    if (!this.mbus || !this._on || this.held) return;   // a duck ends by raising the music again: never while held
    const t = this.ctx.currentTime, gn = this.mbus.gain;
    gn.cancelScheduledValues(t); gn.setTargetAtTime(g(MUSIC_DB + db), t, 0.03); gn.setTargetAtTime(g(MUSIC_DB), t + hold, 0.4);
  }

  preload(names) {
    for (const n of names) loadBytes(`assets/sfx/${n}.mp3`).then(ab => { if (ab) { this.raw[n] = ab; this._decode(n); } }).catch(() => {});
  }
  _decode(n) {
    if (!this.ctx || !this.raw[n]) return;
    const ab = this.raw[n]; delete this.raw[n];
    this.ctx.decodeAudioData(ab, b => {
      // trim leading silence (PS-03: attack within ~6 ms of the trigger) and peak-normalise
      const d = b.getChannelData(0); let start = 0, peak = 0, pk = 0;
      for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c); for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) { peak = v; pk = i; } } }
      const floor = n.startsWith('syn_') ? peak * 0.05 : 0.02;   // rendered tones keep their (sometimes very low) level
      while (start < d.length && Math.abs(d[start]) < floor) start++;
      if (HIT.test(n)) start = Math.max(start, pk - Math.round(0.006 * b.sampleRate));
      // PS-01: level by loudness (RMS of the audible part to -18 dBFS), not by peak: generated takes differ by up to
      // 16 dB in crest factor, so peak-normalised files would break the tier order. Peaks stay below 0.98.
      let sum = 0, cnt = 0;
      for (let i = start; i < d.length; i++) { const v = d[i]; if (Math.abs(v) > 0.01) { sum += v * v; cnt++; } }
      const rms = cnt ? Math.sqrt(sum / cnt) : 0;
      const norm = n.startsWith('syn_') ? 1 : rms > 0 ? Math.min(g(-18) / rms, 0.98 / peak) : 1;   // rendered tones keep their level
      // loudest 50 ms window (for scheduling a sound so its climax lands on the picture's climax, PS-03)
      let best = 0, bestAt = 0; const win = Math.round(b.sampleRate * 0.05);
      for (let i = start; i + win < d.length; i += win) { let e = 0; for (let j = i; j < i + win; j++) e += d[j] * d[j]; if (e > best) { best = e; bestAt = i + win / 2; } }
      this.buf[n] = { b, off: Math.max(0, start - 64) / b.sampleRate, norm, peak: (bestAt - Math.max(0, start - 64)) / b.sampleRate };
    }, () => {});
  }
  peakOf(n) { return this.buf[n]?.peak ?? 0; }
  has(n) { return !!this.buf[n]; }
  _sample(n, tier, rate = 1, gainMul = 1, skip = 0) {
    const s = this.buf[n]; if (!s) return false;
    const src = this.ctx.createBufferSource(), v = this.ctx.createGain();
    src.buffer = s.b; src.playbackRate.value = rate;
    v.gain.value = g(TIER_DB[tier]) * s.norm * gainMul;
    src.connect(v); v.connect(this.wet); src.start(0, s.off + skip);
    this.live++; src.onended = () => { this.live--; this.long.delete(src); };
    if (s.b.duration > 1) this.long.set(src, v);   // finale one-shots (win, reveal, live_*): see fadeLong
    return true;
  }
  // leaving a level: long one-shots fade out instead of playing over the next level or the gallery
  fadeLong() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const [src, v] of this.long) { v.gain.cancelScheduledValues(t); v.gain.setTargetAtTime(0, t, 0.06); try { src.stop(t + 0.4); } catch (_) { /* already stopped */ } }
    this.long.clear();
  }

  // See 元素精灵消消乐: after the background or an iOS interruption, the first touch builds a fresh context.
  unlock(gesture = true) {
    const fresh = this.builtAt && performance.now() - this.builtAt < 1000;
    if (!this.ctx || (gesture && !fresh && (this.stale || this.ctx.state !== 'running'))) this._build();
    if (this.ctx && this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => {});
  }
  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (this.ctx) { try { this.ctx.close(); } catch (_) { /* already closed */ } }
    this.stale = false; this.cur = null; this.live = 0; this.last = {}; this.long = new Map();
    const ctx = this.ctx = new AC();
    this.builtAt = performance.now();
    ctx.onstatechange = () => { if (ctx === this.ctx && ctx.state !== 'running' && !this.suspending) this.stale = true; };
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -8; this.comp.ratio.value = 6; this.comp.knee.value = 6;
    this.comp.attack.value = 0.002; this.comp.release.value = 0.15;
    this.out = ctx.createGain(); this.out.gain.value = this.held ? 0 : 1.0;
    this.comp.connect(this.out); this.out.connect(ctx.destination);
    // PS-02: one shared small warm room for every sound effect (short synthetic impulse, 0.35 s)
    this.wet = ctx.createGain(); this.wet.connect(this.comp);
    const ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * 0.35), ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / x.length, 3); }
    const verb = ctx.createConvolver(); verb.buffer = ir;
    const send = ctx.createGain(); send.gain.value = 0.16;
    this.wet.connect(send); send.connect(verb); verb.connect(this.comp);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.mbus = ctx.createGain(); this.mbus.gain.value = this._on && !this.held ? g(MUSIC_DB) : 0; this.mbus.connect(ctx.destination);
    for (const n of Object.keys(this.raw)) this._decode(n);
    if (this.want) this.music(this.want);
  }
  adMute(on) { this.adMuted = on; this._hold(); }
  portalMute(on) { this.portalMuted = on; this._hold(); }
  _hold() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, h = this.held;
    this.out.gain.cancelScheduledValues(t); this.out.gain.setTargetAtTime(h ? 0 : 1, t, 0.03);
    this.mbus.gain.cancelScheduledValues(t); this.mbus.gain.setTargetAtTime(h || !this._on ? 0 : g(MUSIC_DB), t, 0.03);
  }
  suspend() {
    if (!this.ctx) return;
    this.stale = true;
    if (this.ctx.state === 'running') { this.suspending = true; this.ctx.suspend().catch(() => {}).finally(() => { this.suspending = false; }); }
  }
  // window blur: only a context that really stopped needs rebuilding on the next touch. A plain blur (a click on the
  // portal page around the game, alt-tab) leaves it running, and rebuilding it would restart the music from the top.
  interrupted() { if (this.ctx && this.ctx.state !== 'running') this.stale = true; }

  _ok(name) {
    if (!this.on || this.portalMuted || !this.ctx || this.ctx.state !== 'running') return false;
    const now = this.ctx.currentTime, gap = MIN_GAP[name] || 0;
    if (gap && this.last[name] && now - this.last[name] < gap) return false;
    if (this.live > 14) return false;
    this.last[name] = now; return true;
  }
  _env(tier, a, peak, dur, t0) {
    const v = this.ctx.createGain(), t = t0 ?? this.ctx.currentTime;
    v.gain.setValueAtTime(0.0001, t);
    v.gain.linearRampToValueAtTime(g(TIER_DB[tier]) * peak, t + a);
    v.gain.exponentialRampToValueAtTime(0.0001, t + a + dur);
    v.connect(this.wet);
    this.live++; setTimeout(() => { this.live--; }, (a + dur) * 1000 + 50);
    return v;
  }
  _osc(type, f0, f1, tier, a, peak, dur, delay = 0) {
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + a + dur);
    o.connect(this._env(tier, a, peak, dur, t)); o.start(t); o.stop(t + a + dur + 0.05);
  }
  _noise(tier, a, peak, dur, filt, f0, f1, q = 1, delay = 0) {
    const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    s.buffer = this.noise; s.loop = true; f.type = filt; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + a + dur);
    s.connect(f); f.connect(this._env(tier, a, peak, dur, t));
    s.start(t, Math.random()); s.stop(t + a + dur + 0.05);
  }
  // soft wooden pluck in the game's key
  _pluck(f, tier, peak, delay = 0) {
    this._osc('sine', f, null, tier, 0.002, peak, 0.28, delay);
    this._osc('triangle', f * 2, null, tier, 0.002, peak * 0.25, 0.08, delay);
  }

  // o.k: index of the fresh cell within this slide (the scrape's note climbs the scale along a slide)
  play(name, o = {}) {
    if (!this._ok(name)) return;
    const j = 1 + (Math.random() - 0.5) * (name === 'scrape' ? 0.3 : 0.08);     // PS-10 pitch spread
    if (!BUILD.synth) return this._rendered(name, o, j);
    if (name === 'scrape') {
      if (!this._sample('scrape_' + o.cover, 'frequent', j)) this._noise('frequent', 0.003, 1, 0.09, 'bandpass', 1800 * j, 700, 1.4);
      TONES.pluck(this, 3 + Math.min(o.k || 0, 9), 1 + (Math.random() - 0.5) * 0.01);
      return;
    }
    if (SAMPLE_TIER[name] && this._sample(name, SAMPLE_TIER[name], name === 'thud' || name === 'bonk' ? j : 1, o.gain || 1, o.skip || 0)) {
      if (name === 'thud') TONES.thud(this, o.n || 0);
      return;
    }
    if (LIVE_ONLY.includes(name)) return TONES[name](this);
    switch (name) {
      case 'thud':     // the dozer reaches the wall; heavier after a long fresh slide
        this._osc('sine', 130, 45, 'accent', 0.003, 1, 0.16 + Math.min(o.n || 0, 6) * 0.02);
        this._noise('accent', 0.002, 0.7, 0.12, 'lowpass', 1400, 200, 0.8); break;
      case 'bonk':     // blocked: falls and darkens (PS-02), quieter than successes
        this._osc('triangle', 300, 190, 'warn', 0.003, 0.8, 0.12);
        this._noise('warn', 0.002, 0.5, 0.06, 'lowpass', 900, 300, 0.8); break;
      case 'undo': this._noise('soft', 0.03, 1, 0.16, 'bandpass', 2400, 700, 1.2); this._osc('sine', note(6), note(3), 'soft', 0.01, 0.6, 0.14); break;
      case 'ui': this._pluck(note(7), 'ui', 1); break;
      case 'whoosh': this._noise('soft', 0.08, 1, 0.25, 'bandpass', 500, 2200, 1); break;
      case 'star': this._pluck(note(8 + (o.k || 0) * 2), 'accent', 1); this._osc('sine', note(13 + (o.k || 0) * 2), null, 'accent', 0.005, 0.3, 0.4); break;
      case 'win':      // PS-04 celebration frame: rising arpeggio and a held chord
        [0, 1, 2, 3, 4, 5].forEach((k, i) => this._pluck(note(5 + k), 'hero', 0.8, i * 0.06));
        [5, 7, 9].forEach(k => this._osc('sine', note(k), null, 'hero', 0.05, 0.45, 1.5, 0.36));
        this._noise('hero', 0.01, 0.4, 0.6, 'highpass', 6000, 9000, 0.7, 0.36); break;
      case 'reveal': this._noise('key', 0.25, 0.6, 0.5, 'bandpass', 600, 4000, 0.9); [7, 9, 10].forEach((k, i) => this._pluck(note(k), 'key', 0.5, 0.15 + i * 0.08)); break;
      default:
        if (name.startsWith('live_')) { this._noise('key', 0.05, 0.7, 0.5, 'bandpass', 500, 2500, 1); [10, 12, 14].forEach((k, i) => this._pluck(note(k), 'key', 0.6, i * 0.07)); }
    }
  }
  // builds without live synthesis: the recorded samples, and the tones from their rendered files (nothing is built live;
  // a sample that failed to load stays silent)
  _rendered(name, o, j) {
    if (name === 'scrape') {
      this._sample('scrape_' + o.cover, 'frequent', j);
      this._sample('syn_pluck_' + (3 + Math.min(o.k || 0, 9)), 'raw', 1 + (Math.random() - 0.5) * 0.01);
    } else if (SAMPLE_TIER[name]) {
      this._sample(name, SAMPLE_TIER[name], name === 'thud' || name === 'bonk' ? j : 1, o.gain || 1, o.skip || 0);
      if (name === 'thud') this._sample('syn_thud', 'raw');
    } else if (LIVE_ONLY.includes(name)) this._sample('syn_' + name, 'raw');
  }
}
