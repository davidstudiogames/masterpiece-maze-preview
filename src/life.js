// "The picture comes alive" (user 2026-12-01: the whole painting, not just the animal sliding about).
// Two parts, both driven from play.js after the walls sink:
// 1. the living painting (src/living.js): water, wind, sky, light and a parallax camera, from 0.6 s until the player
//    leaves the result card; per scene: rays / stars / warm.
// 2. an act: the subject performs with its generated poses (pose 0 = the cut-out in place, 1 and 2 = action poses)
//    while the painting behind it shows the plate without it (S.alt); then it returns and the full picture settles.
// S: pose (float, blends neighbours), dx/dy (share of the board side), sc, rot, flip, a, alt; act(sc, S, t, dt).
import { rand, clamp, Ease } from './core.js';

const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const box = sc => { const b = sc.img.subj?.meta?.box || [0.3, 0.3, 0.7, 0.7]; return { cx: (b[0] + b[2]) / 2 * sc.bs, cy: (b[1] + b[3]) / 2 * sc.bs, top: b[1] * sc.bs, base: b[3] * sc.bs, w: (b[2] - b[0]) * sc.bs, h: (b[3] - b[1]) * sc.bs }; };
const once = (S, k, fn) => { if (!S[k]) { S[k] = 1; fn(); } };

function splash(sc, x, y, n, power = 1, color = '#D8F4FF') {
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rand(-1.2, 1.2), s = sc.bs * rand(0.25, 0.75) * power;
    sc.fx.add({ kind: 'drop', x: x + rand(-1, 1) * sc.cs * 1.2, y: y + rand(-0.6, 0.3) * sc.cs, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gy: sc.bs * 1.7, drag: 0.5, max: rand(0.6, 1.1), size: sc.cs * rand(0.05, 0.11), color: i % 3 ? 'rgba(225,244,255,0.9)' : '#FFFFFF' });
  }
  // mist: large soft white clouds that rise and spread
  for (let i = 0; i < Math.round(7 * power); i++) sc.fx.add({ kind: 'dust', x: x + rand(-0.9, 0.9) * sc.cs, y: y - rand(0, 1.2) * sc.cs, vx: rand(-0.3, 0.3) * sc.cs, vy: -rand(0.6, 1.6) * sc.cs,
    drag: 1.0, max: rand(0.9, 1.5), size: sc.cs * rand(0.3, 0.55), grow: sc.cs * 0.7, color: 'rgba(248,252,255,0.9)', alpha: 0.28 });
}
function drift(sc, kind, colors, n, o = {}) {   // ambient: things floating through the living picture
  for (let i = 0; i < n; i++) sc.fx.add({ kind, x: rand(0, sc.bs), y: o.top ? -sc.cs * 0.5 : rand(0, sc.bs), vx: sc.bs * rand(o.vx?.[0] ?? -0.03, o.vx?.[1] ?? 0.03),
    vy: sc.bs * rand(o.vy?.[0] ?? -0.02, o.vy?.[1] ?? 0.02), gy: o.gy || 0, drag: 0.05, max: rand(o.life?.[0] ?? 3, o.life?.[1] ?? 6), size: sc.cs * rand(o.size?.[0] ?? 0.05, o.size?.[1] ?? 0.1),
    color: colors[(Math.random() * colors.length) | 0], vr: rand(-2, 2), alpha: o.alpha ?? 0.8, glow: o.glow });
}
function firework(sc, x, y, col) {
  for (let k = 0; k < 34; k++) { const a = k / 34 * 6.283, s = sc.bs * rand(0.14, 0.24);
    sc.fx.add({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gy: sc.bs * 0.1, drag: 1.8, max: rand(0.9, 1.4), size: sc.cs * rand(0.07, 0.13), color: col }); }
  sc.g.sfx.play('star', { k: (Math.random() * 3) | 0 });
}

export const LIFE = {
  whale: {   // rises out of the sea, hangs at the top of the leap, crashes back in a big splash, then breaches again
    climax: 1.72, dur: 3.0, rays: 0.6, warm: 0.5,
    act(sc, S, t) {
      const b = box(sc);
      S.alt = t < 2.5 ? 1 : 1 - seg(t, 2.5, 2.85);
      S.sx = S.sy = 1;
      if (t < 0.5) { const e = Ease.outCubic(seg(t, 0, 0.5)); S.pose = 0; S.dy = -0.12 * e; S.sc = 1 + 0.15 * e; S.rot = -0.08 * e; S.a = 1; }
      else if (t < 1.2) { const e = Ease.inOutSine(seg(t, 0.5, 1.2)); S.pose = Math.min(1, (t - 0.45) / 0.1); S.dy = -0.12 - 0.08 * Math.sin(e * Math.PI * 0.5); S.sc = 1.15 + 0.2 * e; S.rot = -0.08 + 0.16 * e; }
      else if (t < 1.85) { const e = Ease.inQuad(seg(t, 1.2, 1.75)); S.pose = 1 + Math.min(1, (t - 1.2) / 0.1); S.dy = -0.2 + 0.36 * e; S.sc = 1.35 - 0.15 * e; S.rot = 0.08 + 0.2 * e; S.a = 1 - seg(t, 1.72, 1.85); }
      else if (t < 2.05) { S.a = 0; }
      else {   // breaches again out of the settling spray and rises into its place in the picture
        const e = Ease.outCubic(seg(t, 2.05, 2.5)); S.pose = 0; S.rot = 0; S.sc = 1; S.dy = 0.07 * (1 - e); S.a = seg(t, 2.05, 2.3);
      }
      if (t > 0.02) once(S, 's0', () => splash(sc, b.cx, b.base - b.h * 0.1, 70, 0.8));
      if (t > 1.72) once(S, 's1', () => { splash(sc, b.cx, b.base - b.h * 0.05, 140, 1.3); sc.shake = 0.8; sc.g.sfx.play('thud', { n: 8 }); });
      if (t > 2.05) once(S, 's2', () => splash(sc, b.cx, b.base - b.h * 0.1, 60, 0.7));
    },
    ambient(sc, dt) { if (Math.random() < dt * 2) drift(sc, 'spark', ['#FFE7B8'], 1, { size: [0.04, 0.08], life: [0.6, 1.2], vx: [-0.01, 0.01], vy: [-0.01, 0] }); },
  },
  fawn: {    // leaps out of the picture over the frame, lands, looks back, bounds back in
    climax: 0.3, dur: 2.8, rays: 1, warm: 0.6,
    act(sc, S, t) {
      S.alt = t < 2.3 ? 1 : 1 - seg(t, 2.3, 2.8);
      if (t < 0.3) { const k = seg(t, 0, 0.3); S.pose = 0; S.sy = 1 - 0.08 * Math.sin(k * Math.PI); S.sx = 2 - S.sy; }
      else if (t < 1.0) { const e = seg(t, 0.3, 1.0); S.pose = Math.min(1, (t - 0.3) / 0.08); S.sx = S.sy = 1; S.dx = 0.36 * Ease.inOutSine(e); S.dy = -0.22 * Math.sin(e * Math.PI) + 0.2 * e; S.sc = 1 + 0.45 * e; }
      else if (t < 1.75) { const e = seg(t, 1.0, 1.1); S.pose = 1 + e; S.dx = 0.36; S.dy = 0.2; S.sc = 1.45; S.sy = 1 - 0.06 * Math.sin(seg(t, 1.0, 1.25) * Math.PI); S.sx = 2 - S.sy; }
      else { const e = seg(t, 1.75, 2.35); S.pose = 2 - Math.min(1, (t - 1.75) / 0.08); S.flip = true; S.sx = S.sy = 1;
        S.dx = 0.36 * (1 - Ease.inOutSine(e)); S.dy = 0.2 * (1 - e) - 0.2 * Math.sin(e * Math.PI); S.sc = 1.45 - 0.45 * e; if (e >= 1) { S.pose = 0; S.flip = false; } }
      S.a = 1;
      if (t > 0.3) once(S, 'l0', () => sc.fx.dust(box(sc).cx, box(sc).base, 'rgba(230,240,200,0.8)', sc.cs, 6, 0.6));
    },
    ambient(sc, dt) {
      if (Math.random() < dt * 4) drift(sc, 'spark', ['#FFF0B0', '#FFFFFF'], 1, { size: [0.06, 0.12], life: [2, 4], vx: [-0.01, 0.02], vy: [-0.02, 0.005] });
      if (Math.random() < dt * 1.2) drift(sc, 'leaf', ['#C9A040', '#8FB04A', '#D47F35'], 1, { top: true, vx: [-0.02, 0.05], vy: [0.03, 0.06], size: [0.1, 0.16], life: [5, 7] });
    },
  },
  kitten: {  // the curtains billow, the cat crouches, wiggles, leaps out into the garden, then hops back onto the sill
    climax: 1.0, dur: 3.0, rays: 0.4, warm: 0.7,
    act(sc, S, t) {
      S.alt = t < 2.45 ? 1 : 1 - seg(t, 2.45, 2.8);
      S.a = 1; S.sx = S.sy = 1; S.dx = 0; S.dy = 0; S.sc = 1;
      if (t < 0.3) S.pose = 0;
      else if (t < 1.0) { S.pose = Math.min(1, (t - 0.3) / 0.08); S.dx = Math.sin(t * 34) * 0.004 * seg(t, 0.55, 0.95); S.sy = 0.97; S.sx = 1.03; }
      else if (t < 1.65) {   // the leap: away from us, so it shrinks as it arcs out over the garden and is gone among the flowers
        const e = seg(t, 1.0, 1.6); S.pose = 1 + Math.min(1, (t - 1.0) / 0.06);
        S.dy = -0.16 * Math.sin(e * Math.PI) - 0.04 * e; S.dx = -0.03 * e; S.sc = 1 - 0.55 * Ease.outQuad(e); S.a = 1 - seg(t, 1.45, 1.62);
      } else if (t < 2.0) S.a = 0;
      else {   // back: drops onto the sill from above the window and settles
        const e = seg(t, 2.0, 2.3); S.pose = 0; S.dy = -0.08 * (1 - Ease.inQuad(e)); S.a = seg(t, 2.0, 2.12);
        const land = seg(t, 2.3, 2.45); S.sy = 1 - 0.06 * Math.sin(land * Math.PI); S.sx = 2 - S.sy;
      }
      if (t > 1.0) once(S, 'j', () => { sc.g.sfx.play('whoosh'); drift(sc, 'petal', ['#F2A0C0', '#FFFFFF'], 6, { vx: [-0.06, 0.06], vy: [-0.05, 0.02], size: [0.1, 0.16], life: [2, 3] }); });
      if (t > 2.3) once(S, 'l', () => sc.fx.dust(box(sc).cx, box(sc).base, 'rgba(255,245,230,0.8)', sc.cs, 4, 0.5));
    },
    ambient(sc, dt) {
      if (Math.random() < dt * 0.8) drift(sc, 'petal', ['#F6E27A', '#FFFFFF', '#F2A0C0'], 1, { vx: [-0.04, 0.04], vy: [-0.03, 0.01], size: [0.12, 0.18], life: [4, 6] });
      if (Math.random() < dt * 3) drift(sc, 'spark', ['#FFF6E0'], 1, { size: [0.04, 0.08], life: [2, 4], vx: [-0.005, 0.005], vy: [-0.006, 0.004], alpha: 0.5 });
    },
  },
  dragon: {  // takes off with real wing beats (two poses alternating), flies a loop out over the frame, lands again
    climax: 0.3, dur: 3.1, rays: 0.5, warm: 0.4,
    act(sc, S, t) {
      S.alt = t < 2.55 ? 1 : 1 - seg(t, 2.55, 3.0);
      if (t < 0.3) { S.pose = 0; const k = seg(t, 0, 0.3); S.sy = 1 - 0.1 * Math.sin(k * Math.PI); S.sx = 2 - S.sy; }
      else if (t < 2.5) {
        const u = seg(t, 0.3, 2.5), beat = (t - 0.3) / 0.17;
        // wing beat: down-stroke pose 2, up-stroke pose 1, a quick blend between them
        const ph = beat % 2; S.pose = 1 + (ph < 1 ? clamp(ph * 4, 0, 1) : 1 - clamp((ph - 1) * 4, 0, 1));
        S.sx = S.sy = 1;
        S.dx = 0.32 * Math.sin(u * Math.PI * 2); S.dy = -0.3 * Math.sin(u * Math.PI) - 0.04 * Math.sin(beat * Math.PI);
        S.sc = 1.05 + 0.4 * Math.sin(u * Math.PI); S.flip = Math.cos(u * Math.PI * 2) < 0; S.rot = 0.12 * Math.cos(u * Math.PI * 2);
        if (Math.random() < 0.5) sc.fx.spark(box(sc).cx + S.dx * sc.bs, box(sc).cy + S.dy * sc.bs, sc.cs, 1, '#E8FFE0', 0.4);
      } else { S.pose = 0; S.dx = S.dy = S.rot = 0; S.sc = 1; S.flip = false; }
      S.a = 1;
      if (t > 0.3) once(S, 'up', () => { sc.fx.dust(box(sc).cx, box(sc).base, 'rgba(255,255,255,0.9)', sc.cs, 8, 0.7); sc.g.sfx.play('whoosh'); });
    },
    ambient(sc, dt) { if (Math.random() < dt * 5) drift(sc, 'petal', ['#F7C6D9', '#FFE4EE', '#FFFFFF'], 1, { vx: [-0.12, -0.05], vy: [0.0, 0.04], size: [0.08, 0.13], life: [3, 5] }); },
  },
  castle: {  // no creature: lights spread out from the castle across the whole valley, fireworks open, stars twinkle
    climax: 0.0, dur: 2.4, keep: true, stars: 1, warm: 0.3, reveal: [0.5, 0.42],
    act(sc, S, t) {
      S.a = 0; S.reveal = 1.6 * Ease.inOutSine(seg(t, 0, 1.7));
      for (const [i, at] of [0.7, 1.1, 1.5, 2.0].entries()) if (t >= at) once(S, 'b' + i, () => firework(sc, sc.bs * rand(0.18, 0.82), sc.bs * rand(0.08, 0.3), ['#FFD46B', '#FF8FB1', '#9BE7FF', '#C9A8FF'][i]));
    },
    ambient(sc, dt, t) {
      if (Math.random() < dt * 6) drift(sc, 'spark', ['#FFE89A', '#D8FF9A'], 1, { size: [0.05, 0.1], life: [1.5, 3], vx: [-0.01, 0.01], vy: [-0.01, 0.01] });
      if (t > 3 && Math.random() < dt * 0.45) firework(sc, sc.bs * rand(0.15, 0.85), sc.bs * rand(0.06, 0.28), ['#FFD46B', '#FF8FB1', '#9BE7FF', '#C9A8FF'][(Math.random() * 4) | 0]);
    },
  },
};

// ------------------------------------------------------------ category finale ----
// Category pictures (src/categories.js) transform into their "after" plate: the change spreads from a point across the
// picture (the living shader's radial reveal), with particles riding the front, then the whole picture lives on.
const TRANSFORM = {
  ruins: { from: [0.5, 1.05], rays: 0.6, warm: 0.6, front: ['#FFE6A8', '#FFD27A', '#FFF4D8'], kind: 'spark', amb: ['dust'], shake: 0.6 },
  art: { from: [-0.25, 0.5], rays: 0.2, warm: 0.3, front: null, kind: 'petal', amb: [] },
  magic: { from: [0.5, 0.5], rays: 0.3, warm: 0.2, stars: 0.6, front: ['#E6C8FF', '#FFE9A8', '#B8E8FF'], kind: 'spark', amb: ['fireflies'] },
  deep: { from: [0.5, 1.1], rays: 1, warm: 0.1, front: ['#E8F8FF'], kind: 'bubble', amb: ['bubbles'] },
  garden: { from: [0.5, 0.5], rays: 0.5, warm: 0.5, front: ['#FFB6CF', '#FFFFFF', '#FFE27A', '#D7B8FF'], kind: 'petal', amb: ['petals'] },
};
const AMBIENT = {
  dust: sc => drift(sc, 'spark', ['#FFE7B8'], 1, { size: [0.04, 0.08], life: [2, 4], vx: [-0.006, 0.006], vy: [-0.01, 0], alpha: 0.6 }),
  fireflies: sc => drift(sc, 'spark', ['#FFE89A', '#D8FF9A', '#E6C8FF'], 1, { size: [0.05, 0.1], life: [1.5, 3], vx: [-0.01, 0.01], vy: [-0.01, 0.01] }),
  bubbles: sc => sc.fx.bubble(rand(0, sc.bs), sc.bs * rand(0.6, 1), sc.cs, 1),
  petals: sc => drift(sc, 'petal', ['#FFB6CF', '#FFFFFF', '#FFE27A'], 1, { vx: [-0.04, 0.04], vy: [0.01, 0.04], size: [0.1, 0.15], life: [4, 6], top: true }),
};

export function lifeFor(painting, cat) {
  if (LIFE[painting]) return LIFE[painting];
  const c = TRANSFORM[cat.id];
  return {
    climax: 1.0, dur: 2.6, keep: true, reveal: c.from, rays: c.rays, warm: c.warm, stars: c.stars || 0,
    act(sc, S, t, dt = 1 / 60) {
      S.a = 0;
      S.reveal = 2.0 * Ease.inOutSine(seg(t, 0.05, 2.0));    // radius in board sides: 2 covers the corners from any edge
      if (c.shake && t < 0.6) sc.shake = Math.max(sc.shake, c.shake * (1 - t / 0.6));
      // particles riding the front of the change: 300 per second whatever the frame rate (PERF-6)
      S.emit = (S.emit || 0) + (t < 2.0 ? 300 * dt : 0);
      const n = Math.floor(S.emit); S.emit -= n;
      for (let i = 0; i < n; i++) {
        const a = rand(0, 6.283), r = S.reveal * sc.bs, x = c.from[0] * sc.bs + Math.cos(a) * r, y = c.from[1] * sc.bs + Math.sin(a) * r;
        if (x < 0 || y < 0 || x > sc.bs || y > sc.bs) continue;
        if (c.kind === 'bubble') sc.fx.bubble(x, y, sc.cs, 1);
        else if (c.kind === 'petal') {
          const cols = c.front || sc.afterPal || ['#FFFFFF'];
          sc.fx.add({ kind: 'petal', x, y, vx: rand(-0.6, 0.6) * sc.cs, vy: rand(-1.2, -0.2) * sc.cs, gy: sc.cs * 0.8, drag: 0.8, max: rand(1.2, 2), size: sc.cs * rand(0.1, 0.18), color: cols[(Math.random() * cols.length) | 0], vr: rand(-6, 6) });
        } else sc.fx.add({ kind: 'spark', x, y, vx: rand(-0.4, 0.4) * sc.cs, vy: rand(-1.2, -0.3) * sc.cs, drag: 1.2, max: rand(0.7, 1.4), size: sc.cs * rand(0.1, 0.2), color: c.front[(Math.random() * c.front.length) | 0] });
      }
    },
    ambient(sc, dt) { for (const k of c.amb) if (Math.random() < dt * 3) AMBIENT[k](sc); },
  };
}
