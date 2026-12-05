// Boot, scaling, main loop, input (swipe, arrows/WASD), gallery screen and save.
// Web portals (user 2026-12-03, 2026-12-04): the primary layout is a desktop landscape frame (16:9); phones in
// portrait get a stacked layout. Everything is laid out in CSS pixels and drawn at devicePixelRatio (capped at 2 for power).
import { Clock, Ease, clamp } from './core.js';
import { PlayScene } from './play.js';
import { LEVELS } from './levels.js';
import { platform } from './platform.js';
import { BUILD } from './build.js';
import { Sfx, SAMPLE_NAMES } from './audio.js';
import { detectLang, setLang, t, getLang, LANGS, LANG_NAMES } from './i18n.js';
import { UI, button, hit, icon, star, text, rr, plaque, engraved, FONT, setFontLang } from './ui.js';
import { softDot } from './fx.js';
import { ALL_TOOL_IMAGES, categoryOf, toolImages } from './categories.js';

const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
// Development hooks (?perf, ?rec, window.__game). The web builds (tools/web_build.py) rewrite the next line to false.
const DEV = false;
const PERF = DEV && /[?&]perf\b/.test(location.search);
// ?rec: store videos (tools/record_preview.py). The game's own loop never starts; __game.step() moves the clock.
const REC = DEV && /[?&]rec\b/.test(location.search);
// v2 (2026-12-01): the 100-level set replaced the 5-level prototype, whose stars (stored by level index) would mark
// new levels 1-5 as finished. Sound and language settings carry over from v1; stars start fresh.
const SAVE_KEY = 'hc_save_v2', OLD_SAVE_KEY = 'hc_save_v1';
const COARSE = matchMedia('(pointer: coarse)').matches;
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(safeProbe);

// Shared at boot: dozer, frame, walls, backdrop and the small gallery thumbnails. Each level's painting set and cover
// load when it starts (and the next one is warmed while playing): the first download stays small (portal limits).
const BOOT = [...ALL_TOOL_IMAGES, 'frame', 'wall_tile', 'bg_studio', 'ui_plaque', 'ui_cloth', ...['ruins', 'magic', 'deep', 'garden'].map(c => 'wall_' + c)];   // gallery thumbnails load per page
// everything a level may use; only what exists in assets/sprites.json is requested (no 404s in the console)
const levelImages = li => { const L = LEVELS[li]; if (!L) return []; const p = L.painting;
  const want = ['paint_' + p, 'cover_' + L.cover, 'paint_' + p + '_after', 'depth_' + p, 'mask_' + p, 'paint_' + p + '_lit',
    'paint_' + p + '_empty', 'subj_' + p, 'pose_' + p + '_1', 'pose_' + p + '_2'];
  return want.filter((n, i) => i < 2 || META[n]); };
let META = {};
const loading = new Map();
function loadImages(names, onEach) {   // onEach: called once per image, already loaded ones included (loading bar)
  const todo = names.filter(n => !game.img[n]);
  if (onEach) for (let i = names.length - todo.length; i > 0; i--) onEach();
  return Promise.all(todo.map(n => (loading.get(n) || loading.set(n, new Promise(res => {
    const im = new Image();
    im.onload = () => {
      const dec = im.decode ? im.decode().catch(() => {}) : Promise.resolve();
      Promise.race([dec, new Promise(r => setTimeout(r, 250))]).then(() => { im.meta = META[n] || {}; game.img[n] = im; res(); });
    };
    im.onerror = () => { console.warn('missing', n); loading.delete(n); res(); };
    im.src = (META[n] && META[n].url) || `assets/img/${n}.webp`;
  })).get(n)).then(() => onEach && onEach())));
}

// through the portal's storage when there is one (the player's portal account or the portal's own store), localStorage otherwise
function loadSave() {
  try { const s = JSON.parse(platform.getItem(SAVE_KEY)); if (s && Array.isArray(s.stars)) return s; } catch (_) { /* private mode */ }
  let old = null;
  try { old = JSON.parse(platform.getItem(OLD_SAVE_KEY)); } catch (_) { /* none */ }
  return { stars: [], sound: old?.sound !== false, lang: old?.lang || null };
}

const game = {
  img: {}, sfx: new Sfx(), save: loadSave(), scene: null, W: 0, H: 0, dpr: 1, safeTop: 0, safeBottom: 0, busy: false,
  persist() { platform.setItem(SAVE_KEY, JSON.stringify(this.save)); },
  saveResult(li, stars) { this.save.stars[li] = Math.max(this.save.stars[li] || 0, stars); this.persist(); },
  unlocked(li) { return true; },   // review link: every level open
  next() { const i = LEVELS.findIndex((_, k) => !(this.save.stars[k] > 0)); return i < 0 ? LEVELS.length - 1 : i; },
  toggleSound() { this.sfx.on = !this.sfx.on; this.save.sound = this.sfx.on; this.persist(); },
  // PS-09: phones only, and only once the player has touched the page (browsers log an error otherwise)
  haptic(ms) {
    if (platform.adActive || this.save.haptics === false || !navigator.vibrate || !COARSE || !navigator.userActivation?.hasBeenActive) return;
    try { navigator.vibrate(ms); } catch (_) { /* unsupported */ }
  },
  action(act, li) {
    if (this.busy) return;
    this.sfx.fadeLong();     // the finale's long sounds end with the card instead of running into the next screen
    if (act === 'next') this.startLevel(li + 1, 'next');
    else if (act === 'retry') this.startLevel(li, 'retry');
    else this.showGallery();
  },
  // the old scene frees its WebGL context and big canvases as soon as it is replaced
  setScene(s) { const old = this.scene; this.scene = s; if (old && old !== s) old.dispose?.(); },
  // a token per request: a slower, older load can never replace the level that was asked for later
  // at: where the request came from ('next' / 'retry' on the result card, 'menu' in the gallery); src/platform.js
  async startLevel(li, at = 'menu') {
    if (this.busy) return;    // a second tap while the first one is still loading (or the ad runs) changes nothing
    if (li >= LEVELS.length) return this.showGallery();
    const token = this.token = (this.token || 0) + 1;
    this.busy = true;
    // a natural break before the level, never before the first play of the session; the portal decides whether an ad
    // shows there (no-op without a portal)
    if (this.played) await platform.ad(at);   // played: set on the first move of any level (play.js)
    const need = levelImages(li);
    await loadImages(need);
    if (need.some(n => !this.img[n])) await loadImages(need);
    this.busy = false;
    if (token !== this.token) return;
    if (need.slice(0, 2).some(n => !this.img[n])) { this.toast(t('load_failed')); return; }
    this.setScene(new PlayScene(this, li));
    // the level can be played from this frame: gameplayStart now, not at the first move (portals count gameplay from
    // the level's start; their load time runs until this event, and a player looking at the board is playing)
    if (this.booted) platform.start();
    // keep this level and the next decoded; drop older level art
    const keep = new Set([...need, ...levelImages(li + 1)]);
    for (const k of Object.keys(this.img)) if (/^(paint_|subj_|cover_|depth_|mask_|pose_)/.test(k) && !keep.has(k)) { delete this.img[k]; loading.delete(k); }
    loadImages(levelImages(li + 1));
  },
  showGallery() { this.token = (this.token || 0) + 1; this.busy = false; platform.stop(); this.sfx.fadeLong(); this.setScene(new GalleryScene(this)); },
  async setLanguage(l) { await setLang(l); setFontLang(getLang()); this.save.lang = getLang(); this.persist(); document.title = t('title'); this.showGallery(); },
  toast(s) { this.toastMsg = { s, t: 2.4 }; this.sfx.play('bonk'); },
  // studio backdrop: dark, low detail (PS-07), cover-fit, with a warm pool of light where the picture hangs
  drawBackdrop(c) {
    const W = this.W, H = this.H, bg = this.img.bg_studio;
    c.fillStyle = '#1B100B'; c.fillRect(0, 0, W, H);
    if (bg) { const s = Math.max(W / bg.width, H / bg.height); c.globalAlpha = 0.85; c.drawImage(bg, (W - bg.width * s) / 2, (H - bg.height * s) / 2, bg.width * s, bg.height * s); c.globalAlpha = 1; }
    const r = Math.max(W, H) * 0.55; c.globalAlpha = 0.22; c.drawImage(softDot('rgba(255,200,130,1)', 128), W / 2 - r, H / 2 - r, r * 2, r * 2); c.globalAlpha = 1;
  },
};
game.sfx.on = game.save.sound !== false;
game.sfx.preload(SAMPLE_NAMES);

// A covered picture's teaser: blurred, greyed and darkened once into a tiny canvas that is drawn scaled up (the
// smoothing does the blur). Not ctx.filter: Safari before 18 ignores it and would show the hidden painting sharp.
const veils = new WeakMap();
function veiled(im) {
  let v = veils.get(im);
  if (!v) {
    v = document.createElement('canvas'); v.width = v.height = 14;
    const x = v.getContext('2d');
    x.drawImage(im, 0, 0, 14, 14);
    x.globalCompositeOperation = 'saturation'; x.globalAlpha = 0.6; x.fillStyle = '#808080'; x.fillRect(0, 0, 14, 14);
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 0.45; x.fillStyle = '#000'; x.fillRect(0, 0, 14, 14);
    veils.set(im, v);
  }
  return v;
}

// --------------------------------------------------------------- gallery ----
// The museum wall (UI upgrade 2026-12-02, user: "按建议升级"). Up front, big: the next picture, still under its cover
// with one lane already pushed clear and its tool waiting at the end of it (a teaser: what is under there?), its brass
// label and the one primary button. Beside it (wide screens) or under it (phones): the collection, eight framed
// pictures at a time. Finished ones show their painting and stars over a small brass label; the next one is a blurred
// hint with a "?"; later ones hang under a dust sheet.

// The next picture's teaser: its blurred hint under the level's cover material, one lane cleared. Cached per level.
const teasers = new Map();
function teaser(L, I) {
  const th = I['thumb_' + L.painting], cov = I['cover_' + L.cover];
  if (!th || !cov) return null;
  let cv = teasers.get(L.id);
  if (!cv) {
    teasers.clear();   // only the current next picture is ever shown
    cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const x = cv.getContext('2d'), m = document.createElement('canvas'), tiny = document.createElement('canvas');
    m.width = m.height = 256; tiny.width = tiny.height = 20;
    tiny.getContext('2d').drawImage(th, 0, 0, 20, 20);   // the lane shows the painting's colours, too blurred to spoil it
    x.imageSmoothingQuality = 'high'; x.drawImage(tiny, 0, 0, 256, 256);
    const mx = m.getContext('2d');
    mx.drawImage(cov, 0, 0, 256, 256);
    mx.globalCompositeOperation = 'destination-out'; mx.shadowColor = '#000'; mx.shadowBlur = 5;   // soft pushed edge
    rr(mx, -12, 148, 172, 46, 12); mx.fill();
    x.drawImage(m, 0, 0);
    teasers.set(L.id, cv);
  }
  return cv;
}

const PER = 8;   // pictures per gallery page; pages start at multiples of 8
const pageStart = cur => Math.floor(Math.max(0, cur - 1) / PER) * PER;   // the page with the latest finished picture
// what the gallery's first screen shows: that page's thumbnails, and the next picture's teaser (thumbnail and cover)
const galleryImages = cur => [...new Set([...LEVELS.slice(pageStart(cur), pageStart(cur) + PER).map(L => 'thumb_' + L.painting),
  'thumb_' + LEVELS[cur].painting, 'cover_' + LEVELS[cur].cover])];

class GalleryScene {
  // Thumbnails load per page, so the first download only carries what is on screen. Arrows, a horizontal swipe or the
  // arrow keys turn pages; Enter, the play button or the big picture plays the next level.
  constructor(g) {
    this.g = g; this.ui = new Clock(); this.a = 0; this.ui.tween(this, { a: 1 }, 0.4, Ease.outCubic);
    this.cur = g.next(); g.sfx.music('menu');
    this.per = PER;
    this.first = pageStart(this.cur);
    this.layout(g.W, g.H);
    this.loadPage();
    const L = LEVELS[this.cur], done = g.save.stars[this.cur] > 0;   // everything finished: the last picture, full size
    loadImages(['thumb_' + L.painting, 'cover_' + L.cover, ...(done ? ['paint_' + L.painting] : [])]).then(() => { dirty = true; });
  }
  loadPage() {
    const names = LEVELS.slice(this.first, this.first + this.per).map(L => 'thumb_' + L.painting);
    loadImages(names).then(() => { dirty = true; });
    const ahead = LEVELS.slice(this.first + this.per, this.first + 2 * this.per).map(L => 'thumb_' + L.painting);   // warm the next page
    setTimeout(() => loadImages(ahead), 400);
  }
  turn(d) {
    const f = this.first + d * this.per;
    if (f < 0 || f >= LEVELS.length) { this.g.sfx.play('bonk'); return; }
    this.first = f; this.ui.killTweensOf(this, 'slide'); this.slide = d;   // the new page comes in from the side it was asked from
    this.ui.tween(this, { slide: 0 }, 0.3, Ease.outCubic);
    this.g.sfx.play('whoosh'); this.loadPage();
  }
  layout(W, H) {
    this.W = W; this.H = H;
    const land = W / H > 1.15, top = this.g.safeTop, bot = this.g.safeBottom;
    const b = Math.max(48, Math.min(land ? 76 : 64, H * 0.08, W * (land ? 1 : 0.13)));
    this.sound = { x: W - b - 16, y: top + 16, w: b, h: b, icon: this.g.sfx.on ? 'sound' : 'mute' };
    this.langBtn = { x: 16, y: top + 16, w: b, h: b, icon: 'globe' };
    const bh = Math.max(56, Math.min(80, H * 0.08));
    let s, cx, cy, grid;
    if (land) {
      const s0 = Math.min(H * 0.44, W * 0.27);   // hero, plaque and play button must all end above the bottom edge (640x360)
      s = Math.min(s0, (H * 0.55 - 32 - clamp(s0 * 0.17, 26, 44) - bh) / 0.585); cx = W * 0.28; cy = H * 0.45;
      this.titleY = H * 0.085; this.tagY = H * 0.145; this.titleS = Math.min(W * 0.05, H * 0.075);
      grid = { x: W * 0.53, y: H * 0.22, w: W * 0.42, h: H * 0.56 };
    } else {
      const avail = H - top - bot;
      this.titleY = top + 16 + b / 2; this.tagY = this.titleY + b * 0.62; this.titleS = Math.min(W * 0.08, 32);
      s = Math.min(W * 0.56, avail * 0.27); cx = W / 2; cy = this.tagY + 22 + s * 0.6;
      grid = { x: W * 0.03, w: W * 0.94 };
    }
    const outer = s * 1.17, ph = clamp(s * 0.17, 26, 44);
    this.hero = { cx, cy, s, x: cx - outer / 2, y: cy - outer / 2, w: outer, h: outer, ph, py: cy + outer / 2 + 8 + ph / 2 };
    const bw = Math.min(land ? W * 0.3 : W * 0.7, bh * 4.2);
    this.play = { x: cx - bw / 2, y: this.hero.py + ph / 2 + 14, w: bw, h: bh, primary: true, pulse: true, icon: 'play' };
    if (!land) {   // the collection fills what is left under the play button, the page row at the very bottom
      grid.y = this.play.y + bh + 22; grid.h = H - bot - b - 28 - grid.y;
    }
    this.grid = grid;
    const cols = 4, rows = 2, cw = grid.w / cols, rh = grid.h / rows;
    this.size = Math.max(24, Math.min(cw * 0.8, rh * 0.64)); this.cell = { w: cw, h: rh };
    // page row: arrows at both ends, the collection count between them
    this.pageY = land ? grid.y + grid.h + b * 0.55 : H - bot - 16 - b / 2;
    this.prev = { x: grid.x + 4, y: this.pageY - b / 2, w: b, h: b, icon: 'prev' };
    this.nextBtn = { x: grid.x + grid.w - b - 4, y: this.pageY - b / 2, w: b, h: b, icon: 'next' };
    if (land || W >= 560) {   // language list: two columns
      const lw = Math.min(W * 0.42, 300), lh = Math.min(60, (H - top - 120) / 7);
      this.langItems = LANGS.map((l, i) => ({ l, x: W / 2 - lw - 8 + (i % 2) * (lw + 16), y: top + 90 + Math.floor(i / 2) * (lh + 12), w: lw, h: lh, label: LANG_NAMES[l], primary: l === getLang() }));
    } else {                  // narrow phones: one column, so the longest name still reads at a normal size
      const lw = Math.min(W * 0.8, 320), lh = Math.min(52, (H - top - 110) / LANGS.length - 8);
      this.langItems = LANGS.map((l, i) => ({ l, x: W / 2 - lw / 2, y: top + 80 + i * (lh + 8), w: lw, h: lh, label: LANG_NAMES[l], primary: l === getLang() }));
    }
    this.langFs = 0;   // one label size for the whole list, measured when it is first drawn
  }
  tiles() {
    const out = [], n = Math.min(this.per, LEVELS.length - this.first), G = this.grid, s = this.size;
    for (let k = 0; k < n; k++) {
      const i = this.first + k, c = k % 4, r = Math.floor(k / 4);
      const cx = G.x + (c + 0.5) * this.cell.w + (this.slide || 0) * G.w * 0.3, cy = G.y + r * this.cell.h + this.cell.h * 0.42;
      out.push({ i, x: cx - s / 2, y: cy - s / 2, w: s, h: s, cx, cy });
    }
    return out;
  }
  key(d) { if (this.langOpen) return; if (d === 'left') this.turn(-1); else if (d === 'right') this.turn(1); }
  command(c) {
    if (this.langOpen) { if (c === 'pause') this.langOpen = false; return; }   // the open list takes the keys; P / Esc closes it
    if (c === 'confirm') { this.g.sfx.unlock(); this.g.startLevel(this.cur); }
  }
  input(type, x, y) {
    if (type === 'down') { this.g.sfx.unlock(); this.downAt = [x, y]; return; }
    if (type === 'cancel') { this.downAt = null; return; }
    if (type !== 'up') return;
    // only a release whose press was taken counts: a press blocked while a level loads must not act on release
    const d = this.downAt; this.downAt = null;
    if (!d) return;
    if (this.langOpen) {   // the open list takes every tap: a language, or anywhere else to close it
      const it = this.langItems.find(b => hit(b, x, y)); this.langOpen = false;
      if (it) { this.g.sfx.play('ui'); this.g.setLanguage(it.l); }
      return;
    }
    if (Math.abs(x - d[0]) > 60 && Math.abs(x - d[0]) > Math.abs(y - d[1]) * 1.5) { this.turn(x < d[0] ? 1 : -1); return; }   // swipe
    if (hit(this.langBtn, x, y)) { this.g.sfx.play('ui'); this.langOpen = true; return; }
    if (hit(this.sound, x, y)) { this.g.toggleSound(); this.sound.icon = this.g.sfx.on ? 'sound' : 'mute'; this.g.sfx.play('ui'); return; }
    if (hit(this.play, x, y) || hit(this.hero, x, y)) { this.g.sfx.play('ui'); this.g.startLevel(this.cur); return; }
    if (hit(this.prev, x, y)) return this.turn(-1);
    if (hit(this.nextBtn, x, y)) return this.turn(1);
    for (const tl of this.tiles()) if (hit(tl, x, y)) {
      if (!this.g.unlocked(tl.i)) { this.g.sfx.play('bonk'); this.shake = { i: tl.i, t: 0.35 }; return; }
      this.g.sfx.play('ui'); this.g.startLevel(tl.i); return;
    }
  }
  update(dt) { this.ui.update(dt); if (this.shake && (this.shake.t -= dt) <= 0) this.shake = null; return true; }
  get animating() { return this.ui.busy || !!this.shake; }
  // a picture in its gold frame: s is the side of the painted area
  framed(c, img, cx, cy, s) {
    const I = this.g.img, m = I.frame?.meta?.inner || [0.08, 0.08, 0.92, 0.92], fw = s / (m[2] - m[0]);
    c.save(); c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = s * 0.08; c.shadowOffsetY = s * 0.03;
    c.fillStyle = '#2A170D'; c.fillRect(cx - s / 2, cy - s / 2, s, s); c.restore();
    if (img) c.drawImage(img, cx - s / 2, cy - s / 2, s, s);
    if (I.frame) c.drawImage(I.frame, cx - s / 2 - m[0] * fw, cy - s / 2 - m[1] * fw, fw, fw);
  }
  draw(c) {
    const W = this.W, H = this.H, T = this.ui.t, I = this.g.img, Hr = this.hero, cur = LEVELS[this.cur];
    if (W < 2 || H < 2) return;   // a 0 x 0 frame (hidden iframe): nothing to draw
    this.g.drawBackdrop(c);
    c.globalAlpha = this.a;
    text(c, t('title'), W / 2, this.titleY, this.titleS, { color: '#FFE6B0', stroke: 'rgba(40,18,6,0.8)', maxW: W * 0.6 });
    text(c, t('tagline'), W / 2, this.tagY, this.titleS * 0.45, { color: '#F4D9B0', weight: 700, maxW: W * 0.8 });
    // the next picture, big: a warm light on it, the teaser, its tool resting at the end of the cleared lane
    const r = Hr.w * 0.75; c.save(); c.globalAlpha *= 0.35; c.drawImage(softDot('rgba(255,205,130,1)', 128), Hr.cx - r, Hr.cy - r, r * 2, r * 2); c.restore();
    const finished = this.g.save.stars[this.cur] > 0;   // everything done: the last picture, uncovered
    this.framed(c, finished ? I['paint_' + cur.painting] || I['thumb_' + cur.painting] : teaser(cur, I) || (I['thumb_' + cur.painting] && veiled(I['thumb_' + cur.painting])), Hr.cx, Hr.cy, Hr.s);
    const tool = I[toolImages(categoryOf(this.cur).tool)[2]];   // facing right, along the lane
    if (tool && !finished) {
      const ts = Hr.s * 0.27 / Math.max(tool.width, tool.height), bob = Math.abs(Math.sin(T * 3.2)) * Hr.s * 0.012;
      c.drawImage(tool, Hr.cx - Hr.s / 2 + Hr.s * 0.56, Hr.cy - Hr.s / 2 + Hr.s * 0.669 - tool.height * ts / 2 - bob, tool.width * ts, tool.height * ts);
    }
    const lvl = t(cur.kind === 'c' ? 'level_challenge' : 'level', { n: this.cur + 1 }), fs = Hr.ph * 0.48;
    c.font = `800 ${fs}px ${FONT}`;
    const pw = clamp(c.measureText(lvl).width + Hr.ph * 2.4, Hr.s * 0.5, Hr.w);
    plaque(c, I.ui_plaque, Hr.cx - pw / 2, Hr.py - Hr.ph / 2, pw, Hr.ph);
    engraved(c, lvl, Hr.cx, Hr.py, fs, { maxW: pw - Hr.ph * 1.7, color: cur.kind === 'c' ? '#74200F' : undefined });
    this.play.label = t('play');
    button(c, this.play, T);
    // the collection
    const s = this.size;
    for (const tl of this.tiles()) {
      const done = this.g.save.stars[tl.i] > 0, open = this.g.unlocked(tl.i), L = LEVELS[tl.i], th = I['thumb_' + L.painting];
      const sh = this.shake && this.shake.i === tl.i ? Math.sin(this.shake.t * 60) * 6 * this.shake.t / 0.35 : 0;
      const next = tl.i === this.cur && !done;
      if (next) { const g = s * 1.05; c.save(); c.globalAlpha *= 0.3 + Math.sin(T * 3) * 0.12; c.drawImage(softDot('rgba(255,210,120,1)', 64), tl.cx - g, tl.cy - g, g * 2, g * 2); c.restore(); }
      this.framed(c, done ? th : open ? (th && veiled(th)) : I.ui_cloth, tl.cx + sh, tl.cy, s);
      if (next) text(c, '?', tl.cx + sh, tl.cy + s * 0.02, s * 0.42, { color: '#FFE6B0', stroke: 'rgba(40,18,6,0.7)' });
      // brass label with the number; the stars sit on the frame's lower edge
      const lh = Math.max(16, s * 0.24), lw = s * 0.74, ly = tl.cy + s * 0.5 + s * 0.13 + lh / 2;
      c.save(); if (!open) c.globalAlpha *= 0.7;
      plaque(c, I.ui_plaque, tl.cx + sh - lw / 2, ly - lh / 2, lw, lh);
      engraved(c, String(tl.i + 1), tl.cx + sh, ly, lh * 0.56, { maxW: lw * 0.6 });
      c.restore();
      if (done) for (let k = 0; k < 3; k++) star(c, tl.cx + (k - 1) * s * 0.2, tl.cy + s * 0.5 + s * 0.02, s * 0.085, k < this.g.save.stars[tl.i]);
    }
    this.prev.disabled = this.first === 0; this.nextBtn.disabled = this.first >= LEVELS.length - this.per;
    button(c, this.prev, T); button(c, this.nextBtn, T);
    const done = this.g.save.stars.filter(v => v > 0).length;
    text(c, t('collected', { n: done, total: LEVELS.length }), this.grid.x + this.grid.w / 2, this.pageY, Math.min(22, this.prev.h * 0.4), { color: '#E8D2A8', weight: 700, maxW: this.grid.w - this.prev.w * 2 - 24 });
    button(c, this.sound, T); button(c, this.langBtn, T);
    c.globalAlpha = 1;
    if (this.langOpen) {
      c.fillStyle = 'rgba(12,6,2,0.8)'; c.fillRect(0, 0, W, H);
      if (!this.langFs) {   // the longest name sets one size for all, so the list does not mix big and tiny labels
        this.langFs = Math.min(...this.langItems.map(it => it.h * 0.42 * Math.min(1, (it.w - it.h * 0.6) / text(c, it.label, -9999, 0, it.h * 0.42, {}))));
        for (const it of this.langItems) it.fs = this.langFs;
      }
      for (const it of this.langItems) button(c, it, T);
    }
  }
}

// ---------------------------------------------------------------- loop ----
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = window.innerWidth, H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  const cs = getComputedStyle(safeProbe);
  Object.assign(game, { W, H, dpr, safeTop: parseFloat(cs.paddingTop) || 0, safeBottom: parseFloat(cs.paddingBottom) || 0 });
  game.scene?.layout(W, H);
  dirty = true;
}
let dirty = true, last = 0, idleAcc = 0, safeAcc = 0, perfN = 0, perfT = 0, perfWork = 0;
const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
let activePointer = null;
const endPointer = () => { if (activePointer === null) return; activePointer = null; game.scene?.input('cancel', 0, 0); dirty = true; };
canvas.addEventListener('pointerdown', e => {
  if (!platform.adActive) game.sfx.unlock();    // a context rebuilt during an ad would play unmuted
  // A new primary pointer means every earlier one has ended, even when its pointerup never arrived (a system gesture,
  // an overlay or the page losing focus took it). Without this one lost touch would block every later one.
  if (activePointer !== null && activePointer !== e.pointerId) { if (!e.isPrimary) return; endPointer(); }
  activePointer = e.pointerId;
  try { canvas.setPointerCapture?.(e.pointerId); } catch (_) { /* the pointer already ended */ }
  if (platform.adActive || game.busy) return;
  game.scene?.input('down', ...pos(e)); dirty = true;
});
canvas.addEventListener('pointermove', e => { if (e.pointerId !== activePointer) return; game.scene?.input('move', ...pos(e)); });
canvas.addEventListener('pointerup', e => { if (e.pointerId !== activePointer) return; activePointer = null; game.scene?.input('up', ...pos(e)); dirty = true; });
canvas.addEventListener('pointercancel', e => { if (e.pointerId === activePointer) endPointer(); });
canvas.addEventListener('lostpointercapture', e => { if (e.pointerId === activePointer) endPointer(); });
const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
// P pauses everywhere; Esc too, except where a portal keeps Esc for leaving full screen (src/build.js)
const CMDS = { KeyZ: 'undo', Backspace: 'undo', KeyR: 'restart', KeyH: 'hint', Enter: 'confirm', Space: 'confirm', KeyP: 'pause', ...(BUILD.escape ? { Escape: 'pause' } : {}) };
window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;            // browser shortcuts (Cmd/Ctrl+R reloads, Ctrl+S...) stay the browser's
  if (KEYS[e.code] || CMDS[e.code]) e.preventDefault();      // web portals: arrows and space must never scroll the page
  if (e.repeat || platform.adActive || game.busy) return;
  game.sfx.unlock();
  if (KEYS[e.code]) game.scene?.key?.(KEYS[e.code]);
  else if (CMDS[e.code]) game.scene?.command?.(CMDS[e.code]);
  dirty = true;
});
window.addEventListener('resize', resize);
// web portals: the game never scrolls the page around its frame (there is nothing to scroll inside it)
window.addEventListener('wheel', e => e.preventDefault(), { passive: false });
// PERF-2: hidden tab does no work at all; audio suspended
document.addEventListener('visibilitychange', () => { if (document.hidden) { endPointer(); game.sfx.suspend(); } else { last = performance.now(); dirty = true; } });
window.addEventListener('blur', () => { endPointer(); game.sfx.interrupted(); });

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (platform.adActive) { last = now; return; }   // an ad covers the game: nothing runs or draws behind it
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  // the iOS app's WKWebView reports the safe-area insets (Dynamic Island, home bar) only after its first layout and
  // sends no resize event then: re-check them about once a second
  if ((safeAcc += dt) > 1) {
    safeAcc = 0; const cs = getComputedStyle(safeProbe);
    if ((parseFloat(cs.paddingTop) || 0) !== game.safeTop || (parseFloat(cs.paddingBottom) || 0) !== game.safeBottom) resize();
  }
  const s = game.scene; if (!s) return;
  const t0 = PERF ? performance.now() : 0;
  s.update(dt);
  if (game.toastMsg && (game.toastMsg.t -= dt) <= 0) game.toastMsg = null;
  // PERF-2: full rate while anything moves; when the screen is still, redraw at ~20 fps for the gentle idle motion;
  // a scene may cap its own rate (fpsCap) while only slow ambient motion runs
  const active = dirty || s.animating || game.toastMsg, cap = !dirty && !game.toastMsg && s.fpsCap;
  idleAcc += dt;
  if (idleAcc < (!active ? 0.05 : cap ? 1 / cap - 0.002 : 0)) return;
  idleAcc = 0; dirty = false;
  ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
  s.draw(ctx);
  if (game.toastMsg) {   // short notes (a picture failed to load): a dark pill in the middle, never wider than the screen
    const fs = Math.min(24, game.W * 0.045), y = game.H * 0.5, s = game.toastMsg.s;
    ctx.font = `700 ${fs}px ${FONT}`; const w = Math.min(ctx.measureText(s).width, game.W * 0.84) + fs * 2;
    rr(ctx, game.W / 2 - w / 2, y - fs * 1.2, w, fs * 2.4, fs * 1.2); ctx.fillStyle = 'rgba(16,8,4,0.9)'; ctx.fill();
    text(ctx, s, game.W / 2, y, fs, { color: '#fff', weight: 700, maxW: game.W * 0.84 });
  }
  if (PERF) { perfWork += performance.now() - t0; perfN++; if ((perfT += dt) > 2) { console.log(`[perf] ${(perfN / perfT).toFixed(0)} fps drawn, ${(perfWork / perfN).toFixed(2)} ms/frame`); perfN = perfT = perfWork = 0; } }
}

async function boot() {
  // loading screen (index.html): the game's name, and a bar the bulldozer pushes clear as the files arrive
  const bootEl = document.getElementById('boot'), fill = document.getElementById('bootFill'), tool = document.getElementById('bootTool');
  let done = 0, total = 1;
  const tick = () => {
    const k = Math.min(1, ++done / total), p = k * 100 + '%';
    fill.style.width = p; tool.style.left = p; platform.progress(Math.round(k * 100));   // portals with their own loading bar
  };
  const meta = fetch('assets/sprites.json').then(r => r.json()).catch(() => ({}));
  // the portal SDK first (it answers within ~4 s whatever happens): on a portal the save may come from the player's
  // portal account and the language from the portal
  await platform.init({ mute: m => game.sfx.portalMute(m), sfx: game.sfx, keys: [SAVE_KEY, OLD_SAVE_KEY] });
  if (platform.on) { game.save = loadSave(); game.sfx.on = game.save.sound !== false; }
  const lang = setLang(detectLang(game.save.lang, platform.locale)).then(() => { setFontLang(getLang()); document.title = document.getElementById('bootTitle').textContent = t('title'); });
  [META] = await Promise.all([meta, lang]);
  const n = game.next(), fresh = n === 0 && !(game.save.stars[0] > 0), first = fresh ? levelImages(0) : galleryImages(n);
  total = 1 + BOOT.length + first.length; tick();
  await loadImages([...BOOT, ...first], tick);
  resize();
  if (fresh) await game.startLevel(0);   // first visit: straight into level 1, no menu
  if (!game.scene) game.showGallery();   // also when level 1's art failed to load: the gallery shows the toast and a retry
  bootEl.style.opacity = 0; setTimeout(() => bootEl.remove(), 400);
  platform.loaded();
  game.booted = true;
  if (game.scene instanceof PlayScene) platform.start();   // a new player is in level 1 already
  if (!REC) requestAnimationFrame(t0 => { last = t0; frame(t0); });
}
boot();

if (DEV) window.__game = {
  game, LEVELS, rec: REC,
  // QA: advance the scene by fixed steps and save the canvas to qa/shots/<name>.png through tools/serve.py
  // async: tweens chained with .then() need the microtask queue to run between frames
  async step(sec, fps = 60) { for (let i = 0; i < sec * fps; i++) { game.scene.update(1 / fps); await null; } ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0); game.scene.draw(ctx); },
  // scale < 1: a downscaled JPEG (video frames); the file keeps the .png name, ffmpeg is told it is mjpeg
  shot(name, scale = 1) {
    let src = canvas, type = 'image/png';
    if (scale < 1) { src = document.createElement('canvas'); src.width = canvas.width * scale; src.height = canvas.height * scale; src.getContext('2d').drawImage(canvas, 0, 0, src.width, src.height); type = 'image/jpeg'; }
    return new Promise(r => src.toBlob(b => fetch('/qa-shot/' + name, { method: 'POST', body: b }).then(r), type, 0.88));
  },
  move(d) { game.scene.key(d); },
  solve() { return import('./maze.js').then(m => m.solve(LEVELS[game.scene.li].rows).moves); },
};
