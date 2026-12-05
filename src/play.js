// Play scene: board layers (painting -> cover -> walls -> dozer/particles -> frame), the clearing brush, the dozer's
// slide, undo/restart/hint, the win show (walls sink, the picture comes alive) and the result card.
import { Board, hint as solveHint, DIRS, analyze, canFinish } from './maze.js';
import { LEVELS } from './levels.js';
import { Clock, Ease, clamp, lerp, rand } from './core.js';
import { Particles, paletteOf, softDot } from './fx.js';
import { UI, button, hit, icon, star, text, rr, starsFor, FONT, plaque, engraved } from './ui.js';
import { t } from './i18n.js';
import { platform } from './platform.js';
import { lifeFor } from './life.js';
import { categoryOf, toolImages } from './categories.js';
import { LivingPainting } from './living.js';

const SPEED = 13, ACCEL = 95;          // cells/s and cells/s^2 of a slide
const HINT_AFTER = 30;                 // s without clearing a new cell before the hint button lights up (user 2026-12-02)
const FRAME = 0.085;                   // frame border as a share of the board side (refined from the frame art)

export class PlayScene {
  constructor(game, li) {
    this.g = game; this.li = li; this.L = LEVELS[li];
    this.board = new Board(this.L.rows);
    this.n = this.board.g.w;
    // one-way passages: A tells after each slide whether the level can still be finished (dead end otherwise);
    // plan is the certified best route, so a hint on it is instant
    this.A = analyze(this.board.g); this.stuck = false; this.stuckT = 0;
    this.dry = 0; this.litT = 0;   // seconds without clearing a new cell; how long the hint button has been lit
    this.tier = 3; this.lostStar = null;   // stars the move count still earns; the one just lost (counter animation)
    // first two levels on a computer: how to move (arrow keys / WASD, or drag with the mouse), until the first move;
    // on a phone or tablet a hand swipes the way the direction hint points instead (onboarding, 2026-12-04). The
    // portal's device type decides where it gives one, the pointer otherwise.
    const desk = platform.device ? platform.device === 'desktop' : matchMedia('(pointer: fine)').matches;
    this.ctrlHint = li < 2 && desk; this.ctrlA = 0;
    this.touchHint = li < 2 && !desk; this.touchA = 0; this.touchDir = null;
    this.paused = false; this.pauseA = 0;   // pause panel (P or Esc)
    this.plan = [...(this.L.sol || '')].map(c => ({ u: 'up', d: 'down', l: 'left', r: 'right' })[c]);
    this.clock = new Clock(); this.fx = new Particles(); this.ui = new Clock();
    const I = game.img, P = this.L.painting;
    this.cat = categoryOf(li); this.life = lifeFor(P, this.cat);
    this.toolImg = toolImages(this.cat.tool).map(n => I[n]);     // down, up, right (left = mirrored right)
    this.img = { paint: I['paint_' + P], alt: I['paint_' + P + '_after'] || I['paint_' + P + '_empty'] || I['paint_' + P + '_lit'], subj: I['subj_' + P],
      cover: I['cover_' + this.L.cover], wall: I['wall_' + this.cat.id] || I.wall_tile, frame: I.frame, depth: I['depth_' + P], mask: I['mask_' + P],
      poses: [I['subj_' + P], I['pose_' + P + '_1'], I['pose_' + P + '_2']] };
    this.pal = paletteOf(this.img.cover);
    if (this.img.alt) this.afterPal = paletteOf(this.img.alt).list;
    this.dz = { cell: this.board.pos, x: 0, y: 0, dir: 'down', face: 'down', sx: 1, sy: 1, bump: 0, hop: 0, cheer: 0, wob: 0 };
    this.slideState = null; this.queued = null; this.pile = 0; this.idle = 0; this.started = false;
    this.altA = 0; this.wallSink = null; this.win = null; this.card = null; this.hintDir = null; this.hintT = 0;
    this.shake = 0; this.introA = 0; this.lift = 0;
    this.ui.tween(this, { introA: 1 }, 0.45, Ease.outCubic);
    this.layout(game.W, game.H);
    // the living painting is built now (texture upload ~20 ms) so the win frame has no hitch; no WebGL = still picture
    this.makeLiving();
    game.sfx.music('play');
  }
  makeLiving() {
    try { if (LivingPainting.supported()) this.living = new LivingPainting(this.img, this.livingSize()); } catch (e) { console.warn('living painting off', e); }
  }
  // the living canvas is shaded at the board's real pixel size (no more than the painting itself has)
  livingSize() { return Math.min(1600, this.img.paint.width, Math.max(256, Math.round(this.bs * this.g.dpr))); }
  // leaving the level: free the WebGL context now (browsers keep only ~16 alive, phones run out of GPU memory long
  // before that) and the big offscreen canvases (iOS counts canvas memory until a backing store is dropped)
  dispose() {
    this.living?.dispose(); this.living = null;
    for (const c of [this.cov, this.wallCv]) if (c) c.width = c.height = 0;
  }

  // ---------------------------------------------------------------- layout ----
  // bx0/by0: the picture during play. On the result card the HUD is gone, and when the card has no room beside the
  // picture (landscape) or under it (portrait) the picture slides into that free HUD space (cardDX/cardDY, eased
  // by this.lift 0 -> 1) instead of the card covering the painting that has just come alive.
  layout(W, H) {
    this.W = W; this.H = H;
    const land = W / H > 1.15, top = this.g.safeTop;
    const fr = this.frameRatio();
    this.cardS = 1;   // < 1: the picture also shrinks while the card is up
    let dx = 0, dy = 0;
    if (land) {   // desktop (primary): board centred, buttons in a column on the right, result card on the right
      const bs = Math.max(40, Math.min(H * 0.8, W * 0.56) / (1 + 2 * fr));   // floor: a 0 x 0 iframe at boot must not throw
      this.bs = bs; this.bx0 = Math.round(W / 2 - bs / 2); this.by0 = Math.round(H * 0.53 - bs / 2);
      const right = this.bx0 + bs * (1 + fr);
      const tb = Math.max(48, Math.min(84, H * 0.095)), b = Math.max(56, Math.min(88, H * 0.11));
      const cx = Math.min(right + Math.max(16, (W - right) * 0.18), W - b - 16);
      this.btn = {
        home: { x: 16, y: top + 16, w: tb, h: tb, icon: 'home' },
        sound: { x: W - tb - 16, y: top + 16, w: tb, h: tb, icon: this.g.sfx.on ? 'sound' : 'mute' },
        hint: { x: cx, y: this.by0 + bs - b * 3.5, w: b, h: b, icon: 'hint' },
        undo: { x: cx, y: this.by0 + bs - b * 2.25, w: b, h: b, icon: 'undo' },
        restart: { x: cx, y: this.by0 + bs - b, w: b, h: b, icon: 'restart' },
      };
      const want = H * 0.5, free = W - right - 32;
      if (free < want) dx = -Math.max(0, Math.min(this.bx0 - bs * fr - 16, want - free));
      const cw = Math.min(free - dx, want);
      if (cw > H * 0.3) this.cardBox = { x: right + dx + (W - right - dx - cw) / 2, y: H / 2 - H * 0.3, w: cw, h: H * 0.6 };
      else { dx = 0; this.cardBox = { x: W / 2 - H * 0.28, y: H - H * 0.5, w: H * 0.56, h: H * 0.46 }; }
      // the move counter sits in the space above the frame, never over it
      const room = this.by0 - bs * fr - top, ch = clamp(room * 0.6, 30, 52);
      this.hud = { ty: top + Math.max(ch / 2 + 4, room / 2), ch };
      // the label plaque under the frame when there is room, else on its bottom rail
      const ph = clamp(H * 0.055, 24, 42), under = H - (this.by0 + bs * (1 + fr));
      this.plaqueAt = { dy: under >= ph + 10 ? bs * (1 + fr) + 6 + ph / 2 : bs * (1 + fr / 2), h: ph, minW: bs * 0.3, maxW: bs * 0.8 };
      this.stuckAt = { y: this.hud.ty, fs: clamp(ch * 0.36, 13, 18) };   // a dead-end note takes the counter's place
      const left = this.bx0 - bs * fr;   // the control hint sits in the free space left of the frame
      this.ctrlAt = left >= 190 ? { x: left / 2, y: this.by0 + bs / 2, s: Math.min(left * 0.78, 230) } : null;
    } else {      // phones, portrait
      const tb = Math.max(48, Math.min(64, W * 0.125)), b = Math.max(58, Math.min(84, W * 0.16));
      const ph = clamp(W * 0.085, 30, 44);
      const head = top + tb + 28, foot = b + 36 + this.g.safeBottom + ph + 14;
      const bs = Math.max(40, Math.min(W * 0.94, H - head - foot - 40) / (1 + 2 * fr));
      this.bs = bs; this.bx0 = Math.round(W / 2 - bs / 2); this.by0 = Math.round(head + (H - head - foot - bs) * 0.5);
      const fy = H - (b + 36 + this.g.safeBottom) + 10;
      this.btn = {
        home: { x: 14, y: top + 14, w: tb, h: tb, icon: 'home' },
        sound: { x: W - tb - 14, y: top + 14, w: tb, h: tb, icon: this.g.sfx.on ? 'sound' : 'mute' },
        hint: { x: W / 2 - b * 1.85, y: fy, w: b, h: b, icon: 'hint' },
        undo: { x: W / 2 - b / 2, y: fy, w: b, h: b, icon: 'undo' },
        restart: { x: W / 2 + b * 0.85, y: fy, w: b, h: b, icon: 'restart' },
      };
      this.plaqueAt = { dy: bs * (1 + fr) + 8 + ph / 2, h: ph, minW: bs * 0.36, maxW: bs * 0.9 };
      const gap = fy - (this.by0 + bs * (1 + fr) + 8 + ph) - 8;   // the control hint: between the plaque and the buttons
      this.ctrlAt = gap >= 64 ? { x: W / 2, y: fy - 8 - gap / 2, s: Math.min(W * 0.62, 240, gap * 1.9) } : null;
      const need = Math.min(W * 0.5, 320), below = H - (this.by0 + bs * (1 + fr)) - 16 - this.g.safeBottom, F = bs * (1 + 2 * fr);
      const rise = Math.max(0, this.by0 - bs * fr - top - 12);   // the most the picture can move up for the card
      if (below < need) dy = -Math.min(rise, need - below);
      if (below - dy < need) {   // still no room (iPads in portrait, near-square windows): the picture also shrinks under the card
        const room = H - this.g.safeBottom - 16 - need - (top + 12) - 12;
        if (room >= F * 0.45) { dy = -rise; this.cardS = Math.min(1, room / F); }
      }
      const cw = Math.min(W * 0.88, 560), fb = this.by0 + dy - bs * fr + F * this.cardS, left = H - fb - 16 - this.g.safeBottom;
      if (left >= need) this.cardBox = { x: W / 2 - cw / 2, y: fb + 12, w: cw, h: left - 8 };
      else { dy = 0; this.cardS = 1; this.cardBox = { x: W * 0.06, y: H - W * 0.62 - this.g.safeBottom, w: W * 0.88, h: W * 0.6 }; }
      this.hud = { ty: top + 14 + tb / 2, ch: tb * 0.8 };
      this.stuckAt = { y: this.hud.ty, fs: clamp(W * 0.04, 13, 18) };   // a dead-end note takes the counter's place
    }
    // pause panel (P or Esc): resume, then home and sound under it
    const rw = Math.min(W * 0.62, 300), rh = Math.max(56, Math.min(76, H * 0.09)), py = H * 0.52;
    this.pauseBtns = {
      resume: { x: W / 2 - rw / 2, y: py - rh / 2, w: rw, h: rh, primary: true, icon: 'play', pact: 'resume' },
      home: { x: W / 2 - rh * 1.15, y: py + rh * 0.85, w: rh, h: rh, icon: 'home', pact: 'home' },
      sound: { x: W / 2 + rh * 0.15, y: py + rh * 0.85, w: rh, h: rh, icon: this.g.sfx.on ? 'sound' : 'mute', pact: 'sound' },
    };
    this.cardDX = dx; this.cardDY = dy;
    if (this.card && (dx || dy)) this.lift = 1;   // resized with the card up: the picture makes way at once
    this.place();
    this.cs = this.bs / this.n;
    this.buildLayers();
    this.living?.resize(this.livingSize());
    const s = this.slideState;   // mid-slide: put the tool where the slide has got to in the new layout
    if (s) { const [sx, sy] = DIRS[s.dir], [fx, fy] = this.cellXY(s.from); this.dz.x = fx + sx * s.d * this.cs; this.dz.y = fy + sy * s.d * this.cs; }
    else this.placeDozer(this.board.pos);
    if (this.card) this.layoutCard();
  }
  place() { this.bx = Math.round(this.bx0 + this.cardDX * this.lift); this.by = Math.round(this.by0 + this.cardDY * this.lift); }
  frameRatio() { const m = this.img.frame?.meta?.inner; return m ? (m[0] + 1 - m[2]) / 2 / (m[2] - m[0]) : FRAME; }
  cellXY(c) { const x = c % this.n, y = (c - x) / this.n; return [this.bx + (x + 0.5) * this.cs, this.by + (y + 0.5) * this.cs]; }
  placeDozer(c) { [this.dz.x, this.dz.y] = this.cellXY(c); this.dz.cell = c; }

  // Offscreen layers at device resolution: the cover (erased as the dozer clears it) and the walls (drawn once).
  buildLayers() {
    const dpr = this.g.dpr, R = Math.min(2048, Math.round(this.bs * dpr));
    this.R = R; this.k = R / this.bs;
    this.buildCover();
    this.buildWalls(R / this.n);
  }
  // the cover over every cell not cleared yet (undo and restart rebuild only this: the walls never change)
  buildCover() {
    const R = this.R, cR = R / this.n;
    const cov = this.cov || (this.cov = document.createElement('canvas'));
    cov.width = cov.height = R;
    if (this.win) return;   // after the win nothing is covered, not even where the walls stood (a resize on the card)
    const c = cov.getContext('2d'), pat = c.createPattern(this.img.cover, 'repeat');
    const ts = cR * 2.6 / this.img.cover.width;
    pat.setTransform(new DOMMatrix().scale(ts, ts));
    const g = this.board.g;
    c.fillStyle = pat;
    // mid-slide (a resize): the board already counts the whole slide as cleared, but the blade has not got there yet
    const s = this.slideState, ahead = s ? new Set(s.cells.slice(s.next).filter(x => s.fresh.has(x))) : null;
    for (let i = 0; i < g.w * g.h; i++) if (!this.board.cleared[i] || ahead?.has(i)) c.fillRect((i % g.w) * cR - 0.5, Math.floor(i / g.w) * cR - 0.5, cR + 1, cR + 1);
    // gentle unevenness so the layer reads as a material with depth, not a flat texture
    c.globalCompositeOperation = 'source-atop';
    const rnd = mulberry(this.L.id * 77);
    for (let i = 0; i < this.n * this.n * 3; i++) {
      const x = rnd() * R, y = rnd() * R, r = cR * (0.25 + rnd() * 0.5);
      c.globalAlpha = 0.12; c.drawImage(softDot(rnd() < 0.5 ? this.pal.dark : this.pal.light), x - r, y - r, r * 2, r * 2);
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }
  buildWalls(cR) {
    const R = this.R, g = this.board.g, W = this.wallCv || (this.wallCv = document.createElement('canvas'));
    W.width = W.height = R;
    let c = W.getContext('2d'); const wall = (x, y) => x < 0 || y < 0 || x >= g.w || y >= g.h ? false : !!g.wall[y * g.w + x];
    // one merged shape: each wall cell is a rounded block that reaches into wall neighbours, so runs fuse together
    const shape = (inset) => {
      c.beginPath();
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
        if (!wall(x, y)) continue;
        const l = wall(x - 1, y) ? 0 : inset, r = wall(x + 1, y) ? 0 : inset, t = wall(x, y - 1) ? 0 : inset, b = wall(x, y + 1) ? 0 : inset;
        const x0 = x * cR + l - (l ? 0 : 1), y0 = y * cR + t - (t ? 0 : 1), x1 = (x + 1) * cR - r + (r ? 0 : 1), y1 = (y + 1) * cR - b + (b ? 0 : 1);
        const rad = cR * 0.1;
        const tl = !wall(x - 1, y) && !wall(x, y - 1) ? rad : 0, tr = !wall(x + 1, y) && !wall(x, y - 1) ? rad : 0;
        const br = !wall(x + 1, y) && !wall(x, y + 1) ? rad : 0, bl = !wall(x - 1, y) && !wall(x, y + 1) ? rad : 0;
        c.moveTo(x0 + tl, y0); c.lineTo(x1 - tr, y0); tr ? c.arcTo(x1, y0, x1, y0 + tr, tr) : c.lineTo(x1, y0);
        c.lineTo(x1, y1 - br); br ? c.arcTo(x1, y1, x1 - br, y1, br) : c.lineTo(x1, y1);
        c.lineTo(x0 + bl, y1); bl ? c.arcTo(x0, y1, x0, y1 - bl, bl) : c.lineTo(x0, y1);
        c.lineTo(x0, y0 + tl); tl ? c.arcTo(x0, y0, x0 + tl, y0, tl) : c.lineTo(x0, y0);
        c.closePath();
      }
    };
    // scratch canvases, dropped at the end (iOS Safari keeps canvas memory until the backing store is released)
    const tmp = [], inset = cR * 0.04, mk = () => { const m = document.createElement('canvas'); m.width = m.height = R; tmp.push(m); return m; };
    // M: the merged wall silhouette. Bevel and outline come from shifted copies of it, so runs of walls read as
    // one carved piece with no seams between cells.
    const M = mk(), mc = M.getContext('2d'); { const keep = c; c = mc; shape(inset); mc.fillStyle = '#000'; mc.fill(); c = keep; }
    const tinted = (color, dx, dy) => {   // M minus M shifted by (dx, dy), filled with colour: a rim on one side
      const L = mk(), lc = L.getContext('2d');
      lc.drawImage(M, 0, 0); lc.globalCompositeOperation = 'destination-out'; lc.drawImage(M, dx, dy);
      lc.globalCompositeOperation = 'source-in'; lc.fillStyle = color; lc.fillRect(0, 0, R, R);
      return L;
    };
    // gold outline: the silhouette grown by a few px, minus itself
    const ow = Math.max(1, cR * 0.022), O = mk(), oc = O.getContext('2d');
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; oc.drawImage(M, Math.cos(a) * ow, Math.sin(a) * ow); }
    oc.globalCompositeOperation = 'source-in'; oc.fillStyle = '#B8924A'; oc.fillRect(0, 0, R, R);
    // shadow on the board (down-right, matching the top-left key light)
    c.save(); c.shadowColor = 'rgba(30,14,6,0.6)'; c.shadowBlur = cR * 0.2; c.shadowOffsetX = cR * 0.07; c.shadowOffsetY = cR * 0.11;
    c.drawImage(O, 0, 0); c.restore();
    c.drawImage(O, 0, 0);
    // wood body
    let fill = '#8A5634';   // safety net if the wood texture failed to load
    if (this.img.wall) { fill = c.createPattern(this.img.wall, 'repeat'); const ts = cR * 3 / this.img.wall.width; fill.setTransform(new DOMMatrix().scale(ts, ts)); }
    const B = mk(), bc = B.getContext('2d'); bc.fillStyle = fill; bc.fillRect(0, 0, R, R); bc.globalCompositeOperation = 'destination-in'; bc.drawImage(M, 0, 0);
    c.drawImage(B, 0, 0);
    const d = cR * 0.08;
    c.drawImage(tinted('rgba(255,228,176,0.28)', d * 0.6, d * 0.6), 0, 0);      // lit top-left edge
    c.drawImage(tinted('rgba(30,14,6,0.45)', -d * 0.6, -d * 0.6), 0, 0);          // shaded bottom-right edge
    c.drawImage(tinted('rgba(255,236,200,0.22)', d * 0.25, d * 0.25), 0, 0);   // thin crisp highlight
    for (const m of tmp) m.width = m.height = 0;
    this.wallCells = [];
    for (let i = 0; i < g.w * g.h; i++) if (g.wall[i]) this.wallCells.push(i);
  }

  // ------------------------------------------------------------- clearing ----
  // Erase the cover along the blade's sweep (board px from a to b, moving in dir). Rough front edge; a darker lip is
  // painted on the dirt left at both sides, so the cleared lane reads as dirt pushed aside.
  sweep(ax, ay, bx, by, dir) {
    const c = this.cov.getContext('2d'), k = this.k, cR = this.cs * k, [dx, dy] = DIRS[dir];
    const hw = cR * 0.47;
    const x0 = Math.min(ax, bx) * k, x1 = Math.max(ax, bx) * k, y0 = Math.min(ay, by) * k, y1 = Math.max(ay, by) * k;
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    if (dx) c.fillRect(x0, y0 - hw, x1 - x0, hw * 2); else c.fillRect(x0 - hw, y0, hw * 2, y1 - y0);
    for (let i = 0; i < 4; i++) {   // ragged front
      const f = rand(-hw, hw), r = cR * rand(0.05, 0.12);
      c.beginPath(); c.arc(bx * k + (dx ? dx * r * 0.4 : f), by * k + (dy ? dy * r * 0.4 : f), r, 0, 6.283); c.fill();
    }
    c.globalCompositeOperation = 'source-atop';
    c.strokeStyle = this.pal.rim; c.lineWidth = cR * 0.13; c.lineCap = 'round';
    c.beginPath();
    for (const s of [-1, 1]) {
      const o = (hw + cR * 0.08) * s;
      if (dx) { c.moveTo(x0, ay * k + o); c.lineTo(x1, ay * k + o); } else { c.moveTo(ax * k + o, y0); c.lineTo(ax * k + o, y1); }
    }
    c.stroke();
    c.globalCompositeOperation = 'source-over';
  }
  clearCell(cell) {
    const c = this.cov.getContext('2d'), cR = this.cs * this.k, x = cell % this.n, y = (cell - x) / this.n;
    c.clearRect(x * cR - 0.5, y * cR - 0.5, cR + 1, cR + 1);
  }

  // ---------------------------------------------------------------- moves ----
  key(dir) { this.tryMove(dir); }
  tryMove(dir) {
    if (this.win || this.g.busy || this.paused) return;
    if (this.slideState) { this.queued = dir; this.queuedCmd = null; return; }     // one buffered input: fast players chain slides
    this.hintDir = null; this.idle = 0;
    if (!this.started) { this.started = true; this.g.played = true; }   // gameplayStart already went out when the level appeared (main.js)
    const from = this.board.pos, r = this.board.move(dir);
    this.dz.face = dir;
    if (!r) {   // PS-08: the dozer leans into the wall that blocks it and springs back; dust where it touched
      this.g.sfx.play('bonk');
      this.dz.bump = 0; this.ui.killTweensOf(this.dz, 'bump');
      this.ui.tween(this.dz, { bump: 1 }, 0.07, Ease.outQuad).then(() => this.ui.tween(this.dz, { bump: 0 }, 0.28, Ease.outElastic));
      const [x, y] = this.cellXY(from), [dx, dy] = DIRS[dir];
      this.fx.dust(x + dx * this.cs * 0.55 - this.bx, y + dy * this.cs * 0.55 - this.by, this.pal.light, this.cs, 3, 0.15);
      this.g.haptic(5);
      return;
    }
    const fresh = new Set(r.fresh);
    if (fresh.size) this.dry = 0;
    const tier = starsFor(this.board.moves, this.L.opt);
    if (tier < this.tier) { this.lostStar = { i: tier, t: 0 }; this.g.sfx.play('starloss'); }
    this.tier = tier;
    this.slideState = { dir, cells: r.cells, fresh, from, d: 0, v: 0, len: r.cells.length, next: 0, k: 0, freshCount: r.fresh.length, emit: 0, exhaust: 0 };
    this.pile = 0;
    this.g.sfx.play(this.g.sfx.has('move_' + this.cat.tool) ? 'move_' + this.cat.tool : 'roll');   // each tool sounds like itself
  }
  finishSlide() {
    const s = this.slideState, [dx, dy] = DIRS[s.dir];
    this.slideState = null;
    this.placeDozer(this.board.pos);
    this.clearCell(this.board.pos);
    // impact: squash against the wall, the pushed pile bursts, a small shake for a long fresh push
    this.dz.sx = 1; this.dz.sy = 1;
    const sq = s.dir === 'left' || s.dir === 'right' ? { sx: 0.84, sy: 1.1 } : { sx: 1.1, sy: 0.86 };
    Object.assign(this.dz, sq); this.ui.tween(this.dz, { sx: 1, sy: 1 }, 0.4, Ease.outElastic);
    const bx = this.dz.x - this.bx + dx * this.cs * 0.48, by = this.dz.y - this.by + dy * this.cs * 0.48;
    this.clearFx('impact', bx, by, -dx * 0.3, -dy * 0.3, Math.max(1, s.freshCount));
    this.g.sfx.play(this.g.sfx.has('stop_' + this.cat.tool) ? 'stop_' + this.cat.tool : 'thud', { n: s.freshCount });
    this.g.haptic(s.freshCount ? 8 : 5);
    if (s.freshCount >= 4) this.shake = Math.min(1, s.freshCount / 8);
    this.pile = 0;
    if (this.board.won) return this.startWin();
    this.checkStuck();
    if (this.queuedCmd) { const c = this.queuedCmd; this.queuedCmd = null; this[c](); return; }
    if (this.queued) { const q = this.queued; this.queued = null; this.tryMove(q); }
  }
  // undo / restart / hint pressed mid-slide run when the slide ends (the latest input wins, like a buffered move)
  later(cmd) { if (!this.slideState) return false; this.queuedCmd = cmd; this.queued = null; return true; }
  // How the cover flies off, per category tool (src/categories.js fx): dozer dirt, duster dust, broom mist and
  // sparkles, submarine silt and bubbles, mower grass clippings. where: cell (a cell uncovered), trickle (while
  // pushing), trail (behind the tool), impact (stopping at a wall, n = cells cleared on that slide).
  clearFx(where, x, y, dx, dy, n = 1) {
    const f = this.fx, cs = this.cs, P = this.pal, k = Math.min(n, 6);
    switch (this.cat.fx) {
      case 'dust':
        if (where === 'cell') { f.dust(x, y, P.light, cs, 3, 0.4); f.spark(x, y, cs, 2, '#FFF1D0', 0.6); }
        else if (where === 'trickle') { if (Math.random() < 0.3) f.dust(x, y, P.light, cs, 1, 0.3); }
        else if (where === 'impact') { f.dust(x, y, P.light, cs, 4 + k, 0.5); f.spark(x, y, cs, 3 + k, '#FFF1D0', 1); }
        break;
      case 'mist':
        if (where === 'cell') { f.dust(x, y, P.light, cs, 2, 0.5); f.spark(x, y, cs, 3, Math.random() < 0.5 ? '#E6C8FF' : '#FFE9A8', 0.8); }
        else if (where === 'trickle') { if (Math.random() < 0.4) f.spark(x, y, cs, 1, '#E6C8FF', 0.5); }
        else if (where === 'trail') f.spark(x, y, cs, 2, '#FFE9A8', 0.4);
        else { f.dust(x, y, P.light, cs, 3 + k, 0.6); f.spark(x, y, cs, 6 + k * 2, '#E6C8FF', 1.4); }
        break;
      case 'silt':
        if (where === 'cell') { f.dust(x, y, P.mid, cs, 2, 0.5); f.bubble(x, y, cs, 2); }
        else if (where === 'trickle') { if (Math.random() < 0.3) f.dust(x, y, P.mid, cs, 1, 0.3); }
        else if (where === 'trail') f.bubble(x, y, cs, 2);
        else { f.dust(x, y, P.mid, cs, 4 + k, 0.6); f.bubble(x, y, cs, 4 + k); }
        break;
      case 'grass': {   // clippings thrown out to one side, like a mower's chute
        const side = 1, cl = c => f.chunk(x, y, dx * 0.2 - dy * side, dy * 0.2 + dx * side, P.list, cs, c);
        if (where === 'cell') { for (let i = 0; i < 5; i++) cl(0.8); }
        else if (where === 'trickle') cl(0.6);
        else if (where === 'impact') { for (let i = 0; i < 4 + k * 2; i++) cl(0.9); }
        break;
      }
      default:   // dirt
        if (where === 'cell') { for (let i = 0; i < 3; i++) f.chunk(x, y, dx, dy, P.list, cs, 0.85); f.dust(x, y, P.light, cs, 1, 0.3); }
        else if (where === 'trickle') f.chunk(x, y, dx, dy, P.list, cs, 0.5);
        else if (where === 'trail') f.dust(x, y, 'rgba(255,255,255,0.8)', cs, 1, 0.1);
        else { const burst = Math.min(14, 3 + this.pile * 2);
          for (let i = 0; i < burst; i++) f.chunk(x, y, dx, dy, P.list, cs, 0.7 + Math.min(this.pile, 5) * 0.08);
          f.dust(x, y, P.light, cs, 2 + Math.min(this.pile, 4), 0.2); }
    }
  }
  // PS-08: a dead end is shown on the tool itself (it shakes its head) with a falling, darker note; the undo button
  // pulses and a note says how to get out. Once per dead end, and harmless: moving on inside it costs nothing.
  checkStuck() {
    const was = this.stuck;
    this.stuck = this.A.oneWay && !canFinish(this.board, this.A);
    if (!this.stuck || was) return;
    this.stuckT = 0;
    this.ui.killTweensOf(this.dz, 'wob'); this.dz.wob = 0;
    this.ui.tween(this.dz, { wob: 1 }, 0.8, Ease.linear).then(() => { this.dz.wob = 0; });
    this.g.sfx.play('stuck'); this.g.haptic(18);
  }
  undo() {
    if (!this.win && this.later('undo')) return;
    if (this.win || !this.board.history.length) { if (!this.win) this.g.sfx.play('bonk'); return; }
    this.board.undo(); this.hintDir = null;
    this.stuck = this.A.oneWay && !canFinish(this.board, this.A);
    this.tier = starsFor(this.board.moves, this.L.opt); this.lostStar = null;
    this.buildCover(); this.placeDozer(this.board.pos);
    this.fx.dust(this.dz.x - this.bx, this.dz.y - this.by, this.pal.light, this.cs, 4, 0.2);
    this.g.sfx.play('undo');
  }
  restart() {
    if (this.win || this.later('restart')) return;
    if (!this.board.history.length) { this.g.sfx.play('bonk'); return; }
    while (this.board.undo());
    this.stuck = false; this.tier = 3; this.lostStar = null;
    this.buildCover(); this.placeDozer(this.board.pos); this.hintDir = null;
    this.g.sfx.play('whoosh');
  }
  showHint() {
    if (this.win || this.later('showHint')) return;
    this.dry = 0;
    if (this.stuck) {   // from a dead end the hint first steps back to the last position that can still finish
      while (!canFinish(this.board, this.A) && this.board.undo());
      this.stuck = false; this.tier = starsFor(this.board.moves, this.L.opt);
      this.buildCover(); this.placeDozer(this.board.pos);
      this.fx.dust(this.dz.x - this.bx, this.dz.y - this.by, this.pal.light, this.cs, 4, 0.2);
      this.g.sfx.play('undo');
    }
    const d = solveHint(this.board, { A: this.A, plan: this.plan });
    if (!d) { this.g.sfx.play('bonk'); return; }
    this.hintDir = d; this.hintT = 0; this.g.sfx.play('hint');
  }

  // P / Esc pause (web portals: keyboard games pause and resume with a key; Space resumes too). gameplayStop goes out;
  // resuming first offers the portal a break once the level has been played (its adapter decides whether an ad may show
  // there), then gameplayStart.
  pause() {
    if (this.win || this.paused || this.g.busy) return;
    this.paused = true; this.swipe = null; this.queued = null; this.queuedCmd = null;
    if (this.pressed) { this.pressed.pressed = false; this.pressed = null; }
    this.pauseBtns.sound.icon = this.g.sfx.on ? 'sound' : 'mute';
    platform.stop(); this.g.sfx.play('ui');
  }
  async resume() {
    if (!this.paused || this.resuming) return;
    this.resuming = true; this.g.sfx.play('ui');
    if (this.pressed) { this.pressed.pressed = false; this.pressed = null; }   // a button held on the panel does not act later
    if (this.started) await platform.ad('resume');
    if (this.g.scene !== this) return;   // left the level while the break was decided
    this.paused = false; this.resuming = false;
    platform.start();
  }
  pauseAct(a) {
    if (a === 'resume') this.resume();
    else if (a === 'home') { this.g.sfx.play('ui'); this.g.showGallery(); }
    else if (a === 'sound') { this.g.toggleSound(); this.pauseBtns.sound.icon = this.btn.sound.icon = this.g.sfx.on ? 'sound' : 'mute'; this.g.sfx.play('ui'); }
  }

  // ---------------------------------------------------------------- input ----
  input(type, x, y) {
    if (type === 'cancel') { this.swipe = null; if (this.pressed) { this.pressed.pressed = false; this.pressed = null; } return; }
    if (this.paused) {   // only the pause panel answers (and nothing while resuming waits on the portal)
      if (this.resuming) return;
      if (type === 'down') { const b = Object.values(this.pauseBtns).find(b => hit(b, x, y)); if (b) { b.pressed = true; this.pressed = b; } }
      else if (type === 'up') { const b = this.pressed; this.pressed = null; if (b) { b.pressed = false; if (hit(b, x, y)) this.pauseAct(b.pact); } }
      return;
    }
    if (type === 'down') {
      if (this.win && !this.card) {   // the show: the home and sound buttons still drawn there still work; any other tap skips it
        for (const k of ['home', 'sound']) if (hit(this.btn[k], x, y)) { this.btn[k].pressed = true; this.pressed = this.btn[k]; this.pressedKey = k; return; }
        this.skipWin(); return;
      }
      if (this.card) { for (const b of this.card.btns) if (hit(b, x, y)) { b.pressed = true; this.pressed = b; return; } return; }
      for (const [k, b] of Object.entries(this.btn)) if (hit(b, x, y)) { b.pressed = true; this.pressed = b; this.pressedKey = k; return; }
      this.swipe = { x, y, done: false };
      return;
    }
    if (type === 'move' && this.swipe && !this.swipe.done) {
      const dx = x - this.swipe.x, dy = y - this.swipe.y, th = Math.max(16, Math.min(40, this.cs * 0.3));
      if (Math.hypot(dx, dy) > th) { this.swipe.done = true; this.tryMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')); }
      return;
    }
    if (type === 'up') {
      const b = this.pressed; this.pressed = null; this.swipe = null;
      if (!b) return;
      b.pressed = false;
      if (!hit(b, x, y)) return;
      this.g.sfx.play('ui');
      if (b.act) return this.g.action(b.act, this.li);
      ({ home: () => this.g.showGallery(), sound: () => { this.g.toggleSound(); this.btn.sound.icon = this.g.sfx.on ? 'sound' : 'mute'; },
        undo: () => this.undo(), restart: () => this.restart(), hint: () => this.showHint() })[this.pressedKey]?.();
    }
  }
  command(c) {   // keyboard shortcuts (desktop); on the card Enter/Space = next, R = play it again; P / Esc = pause
    if (c === 'pause' && !this.card && !this.win) return this.paused ? this.resume() : this.pause();
    if (this.paused) { if (c === 'confirm') this.resume(); return; }
    if (this.card) { if (c === 'confirm') this.g.action(this.li + 1 < LEVELS.length ? 'next' : 'gallery', this.li); else if (c === 'restart') this.g.action('retry', this.li); return; }
    if (this.win) { if (c === 'confirm') this.skipWin(); return; }
    if (c === 'undo') this.undo(); else if (c === 'restart') this.restart(); else if (c === 'hint') this.showHint();
  }

  // ---------------------------------------------------------------- update ----
  update(dt) {
    this.pauseA = clamp(this.pauseA + (this.paused ? dt * 6 : -dt * 6), 0, 1);
    if (this.paused) return true;   // everything else holds still under the pause panel
    this.clock.update(dt); this.ui.update(dt); this.fx.update(dt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 3);
    const s = this.slideState;
    if (s) {
      s.v = Math.min(SPEED, s.v + ACCEL * dt);
      s.d = Math.min(s.len, s.d + s.v * dt);
      const [dx, dy] = DIRS[s.dir], [fx, fy] = this.cellXY(s.from);
      const px = fx + dx * s.d * this.cs, py = fy + dy * s.d * this.cs;
      // blade front sweeps the cover; cells are fully cleared once the dozer has left them
      const lead = this.cs * 0.45, ox = this.dz.x + dx * lead - this.bx, oy = this.dz.y + dy * lead - this.by;
      this.dz.x = px; this.dz.y = py;
      const frontD = Math.min(s.d + 0.45, s.len + 0.5);
      this.sweep(ox, oy, px + dx * lead - this.bx, py + dy * lead - this.by, s.dir);
      while (s.next < s.len && frontD >= s.next + 1 - 0.0001) {   // blade reached the centre of the next cell
        const cell = s.cells[s.next];
        if (s.fresh.has(cell)) {    // PS-03: sound on the frame the cell is uncovered; the note climbs along the slide
          this.g.sfx.play('scrape', { k: s.k++, cover: this.L.cover }); this.pile++;
          const [cx, cy] = this.cellXY(cell);
          this.clearFx('cell', cx - this.bx, cy - this.by, dx, dy);
        }
        s.next++;
      }
      for (let i = 0; i < s.len; i++) if (s.d >= i + 1.5 || (i === s.len - 1 && s.d >= s.len)) this.clearCell(s.cells[i]);
      if (s.d > 0.5) this.clearCell(s.from);
      // a trickle of crumbs and track dust while pushing; exhaust puffs
      s.emit += dt * (this.pile ? 26 : 8);
      while (s.emit > 1) { s.emit--; this.clearFx('trickle', px + dx * lead - this.bx, py + dy * lead - this.by, dx, dy); }
      s.exhaust += dt;
      if (s.exhaust > 0.12) { s.exhaust = 0; this.clearFx('trail', px - this.bx - dx * this.cs * 0.4, py - this.by - dy * this.cs * 0.4, dx, dy); }
      if (s.d >= s.len) this.finishSlide();
    } else if (!this.win) {
      this.idle += dt;
      // first levels: show the way again if the player hesitates (no text needed)
      if (this.li < 2 && !this.hintDir && this.idle > (this.started ? 4 : 1.2)) { this.hintDir = solveHint(this.board, { A: this.A, plan: this.plan }); this.hintT = 0; }
    }
    if (this.hintDir) this.hintT += dt;
    if (this.stuck) this.stuckT += dt;
    if (!this.win && !platform.adActive) this.dry += dt;   // a hidden page runs no update, so it does not count
    if (this.lostStar && (this.lostStar.t += dt) > 0.7) this.lostStar = null;
    this.ctrlA = clamp(this.ctrlA + (this.ctrlHint && !this.started && !this.win ? dt * 3 : -dt * 4), 0, 1);
    if (this.hintDir) this.touchDir = this.hintDir;   // kept while the hand fades out after the first move
    this.touchA = clamp(this.touchA + (this.touchHint && this.touchDir && !this.started && !this.win ? dt * 3 : -dt * 4), 0, 1);
    this.litT = this.dry >= HINT_AFTER ? this.litT + dt : 0;
    if (this.card) this.place();     // the picture easing into its card position (lift)
    if (this.win) this.updateWin(dt);
    return true;
  }
  get animating() {
    if (this.paused) return this.pauseA < 1;   // a frozen frame needs no redraws once the panel is in
    return !!(this.slideState || this.win || this.fx.active || this.ui.busy || this.shake || this.hintDir || this.lostStar || this.ctrlA > 0 || this.touchA > 0 || (this.pauseA > 0 && this.pauseA < 1)); }
  // PERF-2/8: once the card has settled only the gentle ambient motion of the living painting runs (and the card may
  // stay up for minutes): 30 fps is plenty for it and halves the GPU work
  get fpsCap() { return this.card && !this.ui.busy && !this.fx.active ? 30 : 0; }

  // ------------------------------------------------------------------ win ----
  // PS-04 storyboard (docs/AUDIO.md, "Win storyboard"): result saved first, then celebration frame at 0 s.
  startWin() {
    const stars = starsFor(this.board.moves, this.L.opt), first = !(this.g.save.stars[this.li] > 0);
    this.g.saveResult(this.li, stars);          // persist before any animation
    platform.stop();
    if (first && this.L.kind === 'c') platform.happy();   // a challenge level beaten: the portal's celebration (sparingly)
    this.win = { t: 0, lt: 0, live: 0, stars, fired: new Set(), subj: { pose: 0, dx: 0, dy: 0, sc: 1, rot: 0, sx: 1, sy: 1, flip: false, a: 0, alt: 0, reveal: 0 } };
    this.hintDir = null;
    this.g.sfx.play('win'); this.g.sfx.duck(-12, 2.4); this.g.haptic(30);
    // a phone may have dropped the WebGL context while the game was in the background: build it again for the show
    if (this.living?.lost) { this.living.dispose(); this.living = null; this.makeLiving(); }
    this.fx.spark(this.dz.x - this.bx, this.dz.y - this.by, this.cs, 16, '#FFF2C0', 3);
    this.cov.getContext('2d').clearRect(0, 0, this.R, this.R);     // last crumbs go
    const [zx, zy] = this.cellXY(this.board.pos);
    // walls sink into the picture in a ripple from the dozer
    this.wallSink = this.wallCells.map(c => { const [x, y] = this.cellXY(c); return { c, delay: Math.hypot(x - zx, y - zy) / this.bs * 0.28, k: 1 }; });
    this.dz.cheer = 1;
  }
  at(name, time, fn) { if (this.win.t >= time && !this.win.fired.has(name)) { this.win.fired.add(name); fn(); } }
  updateWin(dt) {
    const w = this.win; w.t += dt;
    for (const s of this.wallSink || []) {
      const p = clamp((w.t - 0.06 - s.delay) / 0.26, 0, 1);
      if (p > 0 && s.k === 1) { const [x, y] = this.cellXY(s.c); this.fx.dust(x - this.bx, y - this.by, 'rgba(255,240,210,0.9)', this.cs, 1, 0.2); }
      s.k = 1 - Ease.inBack(p);
    }
    // dozer hops off the picture onto the frame's bottom-right corner and watches. Both ends are worked out every
    // frame from the current layout, so the tool stays on the frame through a resize or the picture's card slide.
    this.at('hop', 0.45, () => {
      this.dz.face = 'down'; w.hopK = 0; this.ui.tween(w, { hopK: 1 }, 0.45, Ease.inOutCubic);
      this.ui.tween(this.dz, { hop: 1 }, 0.22, Ease.outQuad).then(() => this.ui.tween(this.dz, { hop: 0 }, 0.23, Ease.inQuad));
      this.g.sfx.play('whoosh');
    });
    if (w.hopK != null) { const [ax, ay] = this.cellXY(this.board.pos), [px, py] = this.perch(); this.dz.x = lerp(ax, px, w.hopK); this.dz.y = lerp(ay, py, w.hopK); }
    const life = this.life, S = w.subj;
    // 0.6 s: the picture wakes up (motion fades in over 1.2 s) and the act begins
    if (w.t >= 0.6) {
      const lt = w.t - 0.6;
      w.live = Math.min(1, lt / 1.2); w.lt = lt;
      // the scene's sound is placed so its loudest moment lands on the act's climax frame (PS-03)
      this.at('live', 0.6, () => {
        this.g.sfx.play('reveal');
        const name = this.g.sfx.has('live_' + this.L.painting) ? 'live_' + this.L.painting : 'live_' + this.cat.id, lead = (life.climax || 0) - this.g.sfx.peakOf(name);
        if (lead <= 0) this.g.sfx.play(name, { skip: -lead });
        else this.clock.wait(lead).then(() => { if (this.win && !this.card) this.g.sfx.play(name); });
      });
      if (lt < life.dur) life.act(this, S, lt, dt);
      else this.at('settle', 0.6 + life.dur, () => Object.assign(S, { pose: 0, dx: 0, dy: 0, sc: 1, rot: 0, sx: 1, sy: 1, flip: false, a: life.keep ? 0 : 0, alt: life.keep ? 1 : 0, reveal: life.keep ? 3 : 0 }));
      life.ambient?.(this, dt, lt);
    }
    this.at('card', 0.6 + life.dur + 0.2, () => this.showCard());
  }
  skipWin() {
    if (!this.win || this.card) return;
    const life = this.life;
    this.win.t = Math.max(this.win.t, 0.6 + life.dur + 0.2); this.win.live = 1; this.win.lt = Math.max(this.win.lt || 0, life.dur);
    for (const s of this.wallSink) s.k = 0;
    Object.assign(this.win.subj, { pose: 0, dx: 0, dy: 0, sc: 1, rot: 0, sx: 1, sy: 1, flip: false, a: 0, alt: life.keep ? 1 : 0, reveal: life.keep ? 3 : 0 });
    this.win.fired.add('live'); this.win.fired.add('settle');
    this.showCard();
  }
  perch() { const fr = this.frameRatio() * this.bs; return [this.bx + this.bs + fr * 0.2 - this.cs * 0.3, this.by + this.bs + fr * 0.35]; }
  showCard() {
    if (this.card) return;
    this.win.fired.add('card');
    this.card = { a: 0, starK: [0, 0, 0], btns: [] };
    this.layoutCard();
    if (this.cardDX || this.cardDY) this.ui.tween(this, { lift: 1 }, 0.5, Ease.inOutCubic);   // make room for the card
    this.ui.tween(this.card, { a: 1 }, 0.35, Ease.outBack);
    for (let i = 0; i < 3; i++) this.clock.wait(0.35 + i * 0.27).then(() => {
      if (!this.card) return;
      const on = i < this.win.stars;
      if (on) { this.g.sfx.play('star', { k: i }); this.g.haptic(8); }
      this.ui.tween(this.card.starK, { [i]: 1 }, 0.35, Ease.outBack);
    });
  }
  layoutCard() {
    const B = this.cardBox, last = this.li + 1 >= LEVELS.length, bh = Math.min(B.h * 0.2, 86);
    this.card.btns = [
      { x: B.x + B.w * 0.08, y: B.y + B.h - bh * 1.25, w: B.w * 0.56, h: bh, label: t(last ? 'gallery' : 'next'), icon: last ? 'gallery' : 'next', primary: true, pulse: true, act: last ? 'gallery' : 'next' },
      { x: B.x + B.w * 0.68, y: B.y + B.h - bh * 1.25, w: bh, h: bh, icon: 'restart', act: 'retry' },
    ];
  }

  // ------------------------------------------------------------------ draw ----
  draw(ctx) {
    const T = this.ui.t, W = this.W, H = this.H;
    if (W < 2 || H < 2) return;   // a 0 x 0 frame (hidden iframe): nothing to draw
    this.g.drawBackdrop(ctx);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(T * 80) * this.shake * 4, Math.cos(T * 67) * this.shake * 3);
    const k = 1 - (1 - this.cardS) * this.lift;   // shrinking for the card: about the frame's top centre
    if (k < 1) { const ox = this.bx + this.bs / 2, oy = this.by - this.bs * this.frameRatio(); ctx.translate(ox, oy); ctx.scale(k, k); ctx.translate(-ox, -oy); }
    ctx.globalAlpha = this.introA;
    const { bx, by, bs } = this;
    // frame back: a soft shadow under the whole picture
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = bs * 0.06; ctx.shadowOffsetY = bs * 0.02;
    ctx.fillStyle = '#2A170D'; ctx.fillRect(bx, by, bs, bs); ctx.restore();
    // 1 painting (+ its variant crossfading in during the win show)
    const w = this.win, life = this.life, lv = this.living && !this.living.lost ? this.living : null;   // lost context: still picture
    if (w && w.t >= 0.6 && lv) {
      const S = w.subj, lt = w.lt;
      lv.render({ t: lt, live: w.live, alt: S.alt, reveal: life.reveal ? [life.reveal[0], life.reveal[1], S.reveal] : null,
        cam: this.cam(), rays: life.rays, stars: life.stars, warm: life.warm });
      ctx.drawImage(lv.canvas, bx, by, bs, bs);
    } else {
      ctx.drawImage(this.img.paint, bx, by, bs, bs);
      const a = w && w.t >= 0.6 ? (life.reveal ? clamp(w.subj.reveal, 0, 1) : w.subj.alt) : 0;   // no-WebGL fallback
      if (a > 0 && this.img.alt) { ctx.globalAlpha = this.introA * a; ctx.drawImage(this.img.alt, bx, by, bs, bs); ctx.globalAlpha = this.introA; }
    }
    // fresh-shine: a soft glint sweeping across the picture right after the win
    if (this.win && this.win.t < 1.2) {
      const p = this.win.t / 1.2, gx = bx - bs * 0.5 + p * bs * 2;
      ctx.save(); ctx.beginPath(); ctx.rect(bx, by, bs, bs); ctx.clip();
      const gr = ctx.createLinearGradient(gx - bs * 0.25, by, gx + bs * 0.25, by + bs * 0.3);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,250,230,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr; ctx.fillRect(bx, by, bs, bs); ctx.restore();
    }
    // 2 cover
    ctx.drawImage(this.cov, bx, by, bs, bs);
    // dust settles on the board under everything that flies
    ctx.save(); ctx.translate(bx, by); this.fx.draw(ctx, 'ground'); ctx.restore();
    // 3 walls (sinking during the win)
    if (!this.wallSink) ctx.drawImage(this.wallCv, bx, by, bs, bs);
    else for (const s of this.wallSink) {
      if (s.k <= 0.01) continue;
      const x = s.c % this.n, y = (s.c - x) / this.n, k = this.k, cs = this.cs, sz = cs * s.k;
      ctx.globalAlpha = this.introA * clamp(s.k * 1.5, 0, 1);
      ctx.drawImage(this.wallCv, x * cs * k, y * cs * k, cs * k, cs * k, bx + x * cs + (cs - sz) / 2, by + y * cs + (cs - sz) / 2, sz, sz);
    }
    ctx.globalAlpha = this.introA;
    // hint chevrons
    if (this.hintDir && !this.slideState) this.drawHint(ctx);
    // 4 dozer, pile, particles
    const s = this.slideState, front = s && (s.dir === 'down' || s.dir === 'right');
    if (s && !front) this.drawPile(ctx);
    if (!this.win || this.win.t < 0.45) this.drawDozer(ctx);
    if (s && front) this.drawPile(ctx);
    ctx.save(); ctx.translate(bx, by); this.fx.draw(ctx, 'air'); ctx.restore();
    // 5 frame and its label
    this.drawFrame(ctx);
    this.drawPlaque(ctx);
    if (this.touchA > 0) this.drawSwipe(ctx);   // over the frame: near the edge the hand reaches past the board
    // the subject leaps out of the picture, over the frame
    if (this.win) this.drawSubject(ctx);
    if (this.win && this.win.t >= 0.45) this.drawDozer(ctx);
    ctx.restore();
    // HUD: the move counter on top (a dead-end note takes its place); the level itself is on the frame's plaque
    if (!this.card) {
      const note = this.stuck && !this.slideState;
      if (!note) this.drawCounter(ctx, W / 2, this.hud.ty, this.hud.ch);
      for (const [k, b] of Object.entries(this.btn)) {
        b.disabled = (k === 'undo' || k === 'restart') && !this.board.history.length;
        const lit = k === 'hint' && this.litT > 0;   // a long while without clearing anything: the bulb lights up
        b.pulse = (k === 'undo' && this.stuck) || lit; b.primary = lit; b.glow = lit ? Math.min(1, this.litT * 2) : 0;
        button(ctx, b, T);
      }
      if (note) this.drawStuck(ctx, W);
      if (this.ctrlA > 0 && this.ctrlAt) this.drawControls(ctx);
    } else this.drawCard(ctx, T);
    if (this.pauseA > 0) this.drawPause(ctx, W, H, T);
  }
  drawStuck(ctx, W) {   // a dark pill with the undo sign: "dead end, undo a move"
    const S = this.stuckAt, fs = S.fs, s = t('stuck'), ih = fs * 1.15;
    ctx.font = `800 ${fs}px ${FONT}`;
    const tw = Math.min(ctx.measureText(s).width, W * 0.72), ph = fs * 2.1, pw = tw + ih + fs * 2.6, x = W / 2 - pw / 2;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.stuckT * 5);
    rr(ctx, x, S.y - ph / 2, pw, ph, ph / 2); ctx.fillStyle = 'rgba(22,11,5,0.86)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = UI.goldDark; ctx.stroke();
    icon(ctx, 'undo', x + fs * 1.1 + ih / 2, S.y, ih, UI.gold);
    text(ctx, s, x + fs * 1.5 + ih + tw / 2, S.y, fs, { color: UI.cream, maxW: W * 0.72 });
    ctx.restore();
  }
  drawPause(ctx, W, H, T) {   // a dim veil, the pause sign in gold, the three buttons
    const R = this.pauseBtns.resume, s = R.h * 0.9, bw = s * 0.26, cy = R.y - s * 0.95;
    ctx.save(); ctx.globalAlpha = this.pauseA;
    ctx.fillStyle = 'rgba(12,6,2,0.66)'; ctx.fillRect(0, 0, W, H);
    for (const ox of [-s * 0.22, s * 0.22]) { rr(ctx, W / 2 + ox - bw / 2, cy - s / 2, bw, s, bw * 0.4); ctx.fillStyle = UI.gold; ctx.fill(); }
    R.label = t('resume');
    for (const b of Object.values(this.pauseBtns)) button(ctx, b, T);
    ctx.restore();
  }
  // The move counter: footprints, moves made / the most moves that still earn the stars shown, and those stars (PS-12:
  // the target is the certified optimum plus a little slack). A star that is lost drops away.
  drawCounter(ctx, cx, cy, h) {
    const opt = this.L.opt, m = this.board.moves, tier = starsFor(m, opt);
    const cap = tier === 3 ? opt + Math.max(1, Math.ceil(opt * 0.2)) : tier === 2 ? Math.ceil(opt * 1.6) + 2 : 0;
    const fs = h * 0.5, small = fs * 0.72, sr = h * 0.2, isz = h * 0.5, pad = h * 0.42, gap = h * 0.22;
    ctx.font = `800 ${fs}px ${FONT}`; const nw = ctx.measureText(String(m)).width;
    ctx.font = `700 ${small}px ${FONT}`; const cw = cap ? ctx.measureText('/' + cap).width : 0;
    const w = pad + isz + gap + nw + (cap ? gap * 0.4 + cw : 0) + gap * 1.6 + sr * 7 + pad, x = cx - w / 2;
    ctx.save();
    rr(ctx, x, cy - h / 2, w, h, h / 2); ctx.fillStyle = 'rgba(22,12,6,0.78)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(217,180,94,0.6)'; ctx.stroke();
    let px = x + pad;
    icon(ctx, 'steps', px + isz / 2, cy, isz, UI.icon); px += isz + gap;
    text(ctx, String(m), px + nw / 2, cy, fs, { color: UI.cream }); px += nw;
    if (cap) { px += gap * 0.4; text(ctx, '/' + cap, px + cw / 2, cy + fs * 0.08, small, { color: 'rgba(232,207,148,0.8)', weight: 700 }); px += cw; }
    px += gap * 1.6;
    for (let i = 0; i < 3; i++) {
      const sx = px + sr + i * sr * 2.5, L = this.lostStar;
      star(ctx, sx, cy, sr, i < tier);
      if (L && L.i === i) { const p = clamp(L.t / 0.7, 0, 1); ctx.save(); ctx.globalAlpha *= 1 - p; star(ctx, sx, cy + p * h * 0.8, sr * (1 + 0.35 * Math.sin(p * Math.PI)), true); ctx.restore(); }
    }
    ctx.restore();
  }
  // How to move on a computer, without words: four arrow keys and a mouse dragged with its button held. It follows the
  // direction hint when one is shown (that key is pressed, the mouse drags that way), otherwise it goes round all four.
  drawControls(ctx) {
    const C = this.ctrlAt, T = this.ui.t, dirs = ['up', 'right', 'down', 'left'];
    const dir = this.hintDir || dirs[Math.floor(T / 1.1) % 4], p = (T % 1.1) / 1.1;
    const pw = C.s, ph = C.s * 0.46, x = C.x - pw / 2, y = C.y - ph / 2;
    const tri = (cx, cy, r, d, col) => {
      const [ax, ay] = DIRS[d];
      ctx.beginPath(); ctx.moveTo(cx + ax * r, cy + ay * r);
      ctx.lineTo(cx - ax * r * 0.6 - ay * r * 0.75, cy - ay * r * 0.6 + ax * r * 0.75);
      ctx.lineTo(cx - ax * r * 0.6 + ay * r * 0.75, cy - ay * r * 0.6 - ax * r * 0.75);
      ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    };
    ctx.save(); ctx.globalAlpha *= this.ctrlA;
    rr(ctx, x, y, pw, ph, ph * 0.22); ctx.fillStyle = 'rgba(22,12,6,0.8)'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(217,180,94,0.6)'; ctx.stroke();
    // the keys: up on top, left / down / right under it; the one in use is pressed in gold
    const k = ph * 0.32, g = k * 0.14, kx = x + pw * 0.27, press = Math.sin(Math.min(1, p / 0.3) * Math.PI) * k * 0.07;
    const at = { up: [kx, C.y - (k + g) / 2], left: [kx - k - g, C.y + (k + g) / 2], down: [kx, C.y + (k + g) / 2], right: [kx + k + g, C.y + (k + g) / 2] };
    for (const d of dirs) {
      const on = d === dir, [cx, cy0] = at[d], cy = cy0 + (on ? press : 0);
      rr(ctx, cx - k / 2, cy - k / 2, k, k, k * 0.18); ctx.fillStyle = on ? '#D9B45E' : 'rgba(64,38,22,0.95)'; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(244,220,154,0.8)'; ctx.stroke();
      tri(cx, cy, k * 0.24, d, on ? UI.ink : UI.icon);
    }
    ctx.strokeStyle = 'rgba(217,180,94,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + pw * 0.53, y + ph * 0.2); ctx.lineTo(x + pw * 0.53, y + ph * 0.8); ctx.stroke();
    // the mouse, button held, dragged along a fading trail in the same direction
    const [dx, dy] = DIRS[dir], ms = ph * 0.46, travel = ph * 0.22, ox = x + pw * 0.76, oy = C.y;
    const q = clamp((p - 0.15) / 0.7, 0, 1), mx = ox + dx * (q - 0.5) * travel * 2, my = oy + dy * (q - 0.5) * travel * 2;
    const fade = Math.min(1, p / 0.12, (1 - p) / 0.12);
    ctx.globalAlpha = this.ctrlA * fade * 0.55; ctx.strokeStyle = '#D9B45E'; ctx.lineWidth = ms * 0.1; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ox - dx * travel, oy - dy * travel); ctx.lineTo(mx, my); ctx.stroke();
    ctx.globalAlpha = this.ctrlA * fade;
    const mw = ms * 0.64;
    rr(ctx, mx - mw / 2, my - ms / 2, mw, ms, mw / 2); ctx.fillStyle = 'rgba(64,38,22,0.95)'; ctx.fill();
    ctx.save(); ctx.clip(); ctx.fillStyle = q > 0 && q < 1 ? '#D9B45E' : 'rgba(244,220,154,0.25)'; ctx.fillRect(mx - mw / 2, my - ms / 2, mw / 2, ms * 0.42); ctx.restore();
    ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(244,220,154,0.85)';
    rr(ctx, mx - mw / 2, my - ms / 2, mw, ms, mw / 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(mx, my - ms / 2); ctx.lineTo(mx, my - ms * 0.08); ctx.moveTo(mx - mw / 2, my - ms * 0.08); ctx.lineTo(mx + mw / 2, my - ms * 0.08); ctx.stroke();
    ctx.restore();
  }
  // How to move on a phone or tablet, without words: a hand presses on the dozer and swipes the way the direction hint
  // points (the solver's next step), leaving a gold trail, then lifts and starts again. Levels 1-2, until the first move.
  drawSwipe(ctx) {
    const [dx, dy] = DIRS[this.touchDir], cs = this.cs, P = 1.8, p = (this.ui.t % P) / P;
    // one loop: hover in, press (a ring spreads from the touch), slide, lift and fade, rest
    const show = clamp(Math.min(p / 0.1, (0.86 - p) / 0.1), 0, 1), down = clamp((p - 0.12) / 0.08, 0, 1) * (1 - clamp((p - 0.7) / 0.08, 0, 1));
    const len = cs * 1.6, q = Ease.inOutSine(clamp((p - 0.22) / 0.44, 0, 1));
    const x0 = this.dz.x, y0 = this.dz.y, fx = x0 + dx * len * q, fy = y0 + dy * len * q, u = clamp(cs * 1.25, 56, 120);
    ctx.save(); ctx.globalAlpha *= this.touchA * show;
    if (q > 0) {   // the trail, brightest at the finger
      const gr = ctx.createLinearGradient(x0, y0, fx, fy);
      gr.addColorStop(0, 'rgba(255,226,150,0)'); gr.addColorStop(1, 'rgba(255,226,150,0.85)');
      ctx.lineCap = 'round'; ctx.lineWidth = cs * 0.16; ctx.strokeStyle = gr;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(fx, fy); ctx.stroke();
    }
    const r = clamp((p - 0.12) / 0.3, 0, 1);   // the press: a ring spreading where the finger lands
    if (r > 0 && r < 1) { ctx.save(); ctx.globalAlpha *= (1 - r) * 0.9; ctx.lineWidth = cs * 0.05; ctx.strokeStyle = '#FFF3DC'; ctx.beginPath(); ctx.arc(x0, y0, cs * (0.14 + 0.4 * r), 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
    if (down > 0) { ctx.save(); ctx.globalAlpha *= down * 0.55; ctx.drawImage(softDot('rgba(255,243,220,1)', 64), fx - cs * 0.22, fy - cs * 0.22, cs * 0.44, cs * 0.44); ctx.restore(); }
    // a right hand seen from above, fingertip on the touch point; lifted (bigger, pulled back) when not pressing
    const lift = 1 - down;
    ctx.translate(fx + lift * u * 0.06, fy + lift * u * 0.08); ctx.rotate(-0.3); ctx.scale(1 + lift * 0.06, 1 + lift * 0.06);
    ctx.beginPath();
    ctx.moveTo(-0.1 * u, 0.1 * u);
    ctx.arc(0, 0.1 * u, 0.1 * u, Math.PI, 0);                        // fingertip
    ctx.lineTo(0.1 * u, 0.42 * u);
    ctx.arc(0.19 * u, 0.45 * u, 0.09 * u, Math.PI, 0);              // the curled fingers' knuckles
    ctx.arc(0.365 * u, 0.49 * u, 0.085 * u, Math.PI, 0);
    ctx.arc(0.52 * u, 0.545 * u, 0.07 * u, Math.PI, 0);
    ctx.lineTo(0.59 * u, 0.74 * u);
    ctx.quadraticCurveTo(0.58 * u, 0.95 * u, 0.36 * u, 0.98 * u);
    ctx.lineTo(0.06 * u, 0.98 * u);
    ctx.quadraticCurveTo(-0.12 * u, 0.95 * u, -0.17 * u, 0.78 * u);
    ctx.lineTo(-0.29 * u, 0.62 * u);                                 // thumb
    ctx.quadraticCurveTo(-0.33 * u, 0.52 * u, -0.23 * u, 0.52 * u);
    ctx.lineTo(-0.1 * u, 0.6 * u);
    ctx.closePath();
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = u * (0.05 + lift * 0.07); ctx.shadowOffsetY = u * (0.02 + lift * 0.05);
    ctx.fillStyle = UI.cream; ctx.fill(); ctx.restore();
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.5, u * 0.035); ctx.strokeStyle = UI.rim; ctx.stroke();
    ctx.lineWidth = Math.max(1, u * 0.022); ctx.lineCap = 'round';
    ctx.beginPath();
    rr(ctx, -0.055 * u, 0.035 * u, 0.11 * u, 0.12 * u, 0.04 * u);  // the nail
    ctx.moveTo(0.28 * u, 0.47 * u); ctx.lineTo(0.28 * u, 0.57 * u);   // creases between the curled fingers
    ctx.moveTo(0.45 * u, 0.51 * u); ctx.lineTo(0.45 * u, 0.6 * u);
    ctx.stroke();
    ctx.restore();
  }
  // The museum label on the frame: the level (challenge levels say so, in red); when the picture is uncovered it turns
  // into the painting's name. It makes way for the result card.
  drawPlaque(ctx) {
    const P = this.plaqueAt, a = 1 - clamp(this.card ? this.card.a : 0, 0, 1);
    if (!P || a <= 0) return;
    const k = this.win ? clamp((this.win.t - 0.3) / 0.6, 0, 1) : 0, hard = this.L.kind === 'c';
    const lvl = t(hard ? 'level_challenge' : 'level', { n: this.li + 1 }), name = t('paint_' + this.L.painting), fs = P.h * 0.48;
    ctx.save(); ctx.globalAlpha *= a;
    ctx.font = `800 ${fs}px ${FONT}`;
    const tw = Math.max(ctx.measureText(lvl).width, k > 0 ? ctx.measureText(name).width : 0);
    const w = clamp(tw + P.h * 2.4, P.minW, P.maxW), x = this.bx + this.bs / 2 - w / 2, cy = this.by + P.dy;
    plaque(ctx, this.g.img.ui_plaque, x, cy - P.h / 2, w, P.h);
    if (k < 1) { ctx.globalAlpha = a * (1 - k); engraved(ctx, lvl, x + w / 2, cy, fs, { maxW: w - P.h * 1.7, color: hard ? '#74200F' : undefined }); }
    if (k > 0) { ctx.globalAlpha = a * k; engraved(ctx, name, x + w / 2, cy, fs, { maxW: w - P.h * 1.7 }); }
    ctx.restore();
  }
  drawFrame(ctx) {
    const F = this.img.frame, m = F?.meta?.inner;
    if (!F) return;
    const [l, tp, r, b] = m || [FRAME / (1 + 2 * FRAME), FRAME / (1 + 2 * FRAME), 1 - FRAME / (1 + 2 * FRAME), 1 - FRAME / (1 + 2 * FRAME)];
    const fw = this.bs / (r - l), fh = this.bs / (b - tp);
    ctx.drawImage(F, this.bx - l * fw, this.by - tp * fh, fw, fh);
  }
  drawDozer(ctx) {
    const I = this.g.img, d = this.dz, face = d.face;
    const TI = this.toolImg, img = (face === 'up' ? TI[1] : face === 'down' ? TI[0] : TI[2]) || TI[0] || I.dozer_down;
    if (!img) return;
    const moving = !!this.slideState, T = this.ui.t;
    const sz = this.cs * 1.16 * (this.win && this.win.t >= 0.45 ? 0.85 : 1), sc = sz / Math.max(img.width, img.height);
    const [bdx, bdy] = DIRS[face];
    const bump = d.bump * this.cs * 0.14, bob = moving ? Math.sin(T * 48) * this.cs * 0.012 : Math.sin(T * 3) * this.cs * 0.01;
    const hop = d.hop * this.cs * 0.6 + (this.win && this.win.t > 0.9 ? Math.abs(Math.sin(T * 7)) * this.cs * 0.08 : 0);
    const wob = d.wob ? Math.sin(d.wob * Math.PI * 6) * (1 - d.wob) * this.cs * 0.09 : 0;   // dead end: shakes its head
    const x = d.x + bdx * bump + wob, y = d.y + bdy * bump;
    ctx.save();
    ctx.globalAlpha = 0.3; ctx.fillStyle = '#1A0C04';
    ctx.beginPath(); ctx.ellipse(x, y + this.cs * 0.36, this.cs * 0.42 * (1 - d.hop * 0.3), this.cs * 0.14, 0, 0, 6.283); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.translate(x, y - hop + bob + this.cs * 0.08);
    const stretch = moving ? 1.05 : 1;
    let sx = d.sx * (bdx ? stretch : 1 / stretch), sy = d.sy * (bdy ? stretch : 1 / stretch);
    if (face === 'left') sx = -sx;
    ctx.scale(sx, sy);
    ctx.drawImage(img, -img.width * sc / 2, -img.height * sc * 0.62, img.width * sc, img.height * sc);
    ctx.restore();
  }
  drawPile(ctx) {
    const s = this.slideState; if (!s || !this.pile || !this.cat.pile) return;
    const [dx, dy] = DIRS[s.dir], r = this.cs * (0.12 + Math.min(this.pile, 6) * 0.035);
    const x = this.dz.x + dx * this.cs * 0.55, y = this.dz.y + dy * this.cs * 0.55 + this.cs * 0.1;
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = 'rgba(20,10,4,0.3)'; ctx.beginPath(); ctx.ellipse(0, r * 0.4, r * 1.2, r * 0.55, 0, 0, 6.283); ctx.fill();
    const T = this.ui.t;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283, rr2 = r * (0.85 + 0.15 * Math.sin(i * 2.3 + T * 20)); ctx.lineTo(Math.cos(a) * rr2 * (dx ? 0.75 : 1.2), Math.sin(a) * rr2 * (dy ? 0.6 : 0.9) - r * 0.2); }
    ctx.closePath();
    const pat = ctx.createPattern(this.img.cover, 'repeat'); pat.setTransform(new DOMMatrix().scale(this.cs * 2.6 / this.img.cover.width));
    ctx.fillStyle = pat; ctx.fill();
    ctx.lineWidth = Math.max(1, this.cs * 0.03); ctx.strokeStyle = this.pal.rim; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.45, r * 0.45, r * 0.22, 0, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  drawHint(ctx) {
    const [dx, dy] = DIRS[this.hintDir], T = this.hintT;
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const p = ((T * 1.6 + i / 3) % 1), a = Math.sin(p * Math.PI);
      const x = this.dz.x + dx * this.cs * (0.7 + p * 1.4), y = this.dz.y + dy * this.cs * (0.7 + p * 1.4);
      ctx.save(); ctx.globalAlpha = a * Math.min(1, T * 3);
      ctx.translate(x, y); ctx.rotate(Math.atan2(dy, dx));
      ctx.lineWidth = this.cs * 0.12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(60,30,10,0.5)'; ctx.beginPath(); ctx.moveTo(-this.cs * 0.16, -this.cs * 0.22); ctx.lineTo(this.cs * 0.08, 0); ctx.lineTo(-this.cs * 0.16, this.cs * 0.22); ctx.stroke();
      ctx.lineWidth = this.cs * 0.07; ctx.strokeStyle = '#FFF3DC'; ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
  // living-painting camera: slow push-in and a gentle sway (parallax comes from the depth map). Everything scales with
  // live, so the first frame of the show matches the still picture it replaces (no zoom jump).
  cam() {
    const t = this.win?.lt || 0, k = this.win?.live || 0;
    return [0.014 * Math.sin(t * 0.42) * k, 0.009 * Math.sin(t * 0.31 + 1) * k, 1 + (0.02 + 0.06 * Ease.inOutSine(Math.min(1, t / 7))) * k];
  }
  // depth under the subject (same parallax as the painting around it), read once from the depth map
  depthAt(u, v) {
    if (this._dS != null) return this._dS;
    const d = this.img.depth; if (!d) return (this._dS = 0.5);
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(d, u * d.width - 8, v * d.height - 8, 16, 16, 0, 0, 1, 1);
    return (this._dS = x.getImageData(0, 0, 1, 1).data[0] / 255);
  }
  // the subject performing: pose images blend (S.pose 0..2), placed where the subject stands in the painting and
  // moved with the same camera as the living painting
  drawSubject(ctx) {
    const S = this.win.subj, box = this.img.subj?.meta?.box;
    if (!box || S.a <= 0 || this.win.t < 0.6) return;
    const { bx, by, bs } = this, [cx0, cy0, z] = this.cam();
    const ux = (box[0] + box[2]) / 2, uy = (box[1] + box[3]) / 2, dS = this.depthAt(ux, uy);
    const sx = ((ux - 0.5 - cx0 * (dS - 0.35)) * z + 0.5) * bs + bx, sy = ((uy - 0.5 - cy0 * (dS - 0.35)) * z + 0.5) * bs + by;
    const area = Math.sqrt((box[2] - box[0]) * (box[3] - box[1])) * bs * z;   // poses are sized by area, not height
    const i0 = Math.floor(S.pose), f = S.pose - i0;
    ctx.save();
    ctx.translate(sx + S.dx * bs, sy + S.dy * bs); ctx.rotate(S.rot); ctx.scale(S.sc * S.sx * (S.flip ? -1 : 1), S.sc * S.sy);
    // the current pose stays opaque and the next one fades in over it (a 50/50 mix of two would look ghostly)
    for (const [i, a] of [[i0, this.img.poses[i0 + 1] ? 1 : 1 - f], [i0 + 1, f]]) {
      const im = this.img.poses[i]; if (!im || a <= 0.01) continue;
      const k = area / Math.sqrt(im.width * im.height);
      ctx.globalAlpha = S.a * a;
      ctx.drawImage(im, -im.width * k / 2, -im.height * k / 2, im.width * k, im.height * k);
    }
    ctx.restore();
  }
  drawCard(ctx, T) {
    const c = this.card, B = this.cardBox, a = clamp(c.a, 0, 1.2);
    ctx.save();
    ctx.translate(B.x + B.w / 2, B.y + B.h / 2); ctx.scale(0.85 + 0.15 * a, 0.85 + 0.15 * a); ctx.translate(-B.x - B.w / 2, -B.y - B.h / 2);
    ctx.globalAlpha = clamp(a, 0, 1);
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
    rr(ctx, B.x, B.y, B.w, B.h, 12); ctx.fillStyle = UI.cream; ctx.fill(); ctx.restore();
    rr(ctx, B.x + 8, B.y + 8, B.w - 16, B.h - 16, 8); ctx.lineWidth = 1.5; ctx.strokeStyle = UI.goldDark; ctx.stroke();
    const ts = Math.min(B.w * 0.1, 46);
    text(ctx, t('paint_' + this.L.painting), B.x + B.w / 2, B.y + B.h * 0.17, ts, { maxW: B.w * 0.84 });
    text(ctx, t('restored'), B.x + B.w / 2, B.y + B.h * 0.17 + ts * 1.05, ts * 0.55, { color: '#8A5A36', weight: 700, maxW: B.w * 0.84 });
    const sr = Math.min(B.w * 0.1, B.h * 0.1);
    for (let i = 0; i < 3; i++) {
      const k = c.starK[i];
      star(ctx, B.x + B.w / 2 + (i - 1) * sr * 2.5, B.y + B.h * 0.5 - (i === 1 ? sr * 0.3 : 0), sr, i < this.win.stars && k > 0, i < this.win.stars ? Math.max(0.6, k) : 1);
    }
    // how the round went against the best route (PS-05: the result shows what the player did)
    text(ctx, t('moves_line', { n: this.board.moves, best: this.L.opt }), B.x + B.w / 2, B.y + B.h * 0.665, ts * 0.5, { color: '#8A5A36', weight: 700, maxW: B.w * 0.84 });
    for (const b of c.btns) button(ctx, b, T);
    ctx.restore();
  }
}

function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
