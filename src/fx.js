// Particles and small cached sprites (soft dots, sparkles). Positions are in board pixels; z lifts a particle off the
// board (chunks fly up and fall back, with a shadow). Everything is dt-based (PERF-6) and capped (PERF-8).
import { rand } from './core.js';

const cache = new Map();
// A soft round dot of a colour, drawn once and reused (no per-frame gradients).
export function softDot(color, size = 64) {
  const k = 'dot' + color + size;
  if (cache.has(k)) return cache.get(k);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = gr; x.fillRect(0, 0, size, size);
  cache.set(k, c); return c;
}
export function sparkle(color = '#FFF6D8', size = 64) {
  const k = 'spk' + color + size;
  if (cache.has(k)) return cache.get(k);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), m = size / 2;
  x.drawImage(softDot(color, size), 0, 0);
  x.fillStyle = color; x.beginPath();
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? size * 0.09 : size * 0.48; x.lineTo(m + Math.cos(a) * r, m + Math.sin(a) * r); }
  x.closePath(); x.fill();
  cache.set(k, c); return c;
}

const MAX = 420;
export class Particles {
  constructor() { this.list = []; }
  get active() { return this.list.length > 0; }
  add(p) {
    if (this.list.length >= MAX) this.list.shift();
    this.list.push(Object.assign({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, drag: 0, life: 0, max: 1, size: 4, grow: 0, rot: rand(0, 6.28), vr: 0, alpha: 1 }, p));
  }
  // dirt chunk thrown off the blade: flies up (z) and lands with a little bounce, then fades
  chunk(x, y, dirx, diry, col, cell, power = 1) {
    const side = Math.random() < 0.5 ? -1 : 1, sp = cell * rand(1.6, 3.4) * power;
    const fwd = rand(0.2, 0.9), lat = rand(0.6, 1.2) * side;
    this.add({ kind: 'chunk', x, y, vx: (dirx * fwd - diry * lat) * sp, vy: (diry * fwd + dirx * lat) * sp, vz: cell * rand(2.5, 5) * power,
      g: cell * 22, drag: 1.6, max: rand(0.55, 0.9), size: cell * rand(0.06, 0.13), color: col[(Math.random() * col.length) | 0], vr: rand(-12, 12), sides: 5 + ((Math.random() * 3) | 0) });
  }
  dust(x, y, col, cell, n = 3, spread = 0.3) {
    for (let i = 0; i < n; i++) this.add({ kind: 'dust', x: x + rand(-spread, spread) * cell, y: y + rand(-spread, spread) * cell, vx: rand(-0.6, 0.6) * cell, vy: rand(-0.6, 0.6) * cell,
      drag: 2.5, max: rand(0.5, 0.9), size: cell * rand(0.25, 0.45), grow: cell * 0.9, color: col, alpha: 0.5 });
  }
  spark(x, y, cell, n = 6, color = '#FFF6D8', speed = 1.6) {
    for (let i = 0; i < n; i++) { const a = rand(0, 6.28), s = cell * rand(0.4, speed);
      this.add({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2.2, max: rand(0.4, 0.8), size: cell * rand(0.18, 0.34), color }); }
  }
  bubble(x, y, cell, n = 1) {
    for (let i = 0; i < n; i++) this.add({ kind: 'bubble', x: x + rand(-0.3, 0.3) * cell, y, vx: rand(-0.15, 0.15) * cell, vy: -rand(0.6, 1.4) * cell,
      gy: -cell * 0.6, drag: 0.6, max: rand(1.2, 2.2), size: cell * rand(0.04, 0.1), color: '#E8F8FF' });
  }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.life += dt;
      if (p.life >= p.max) { L.splice(i, 1); continue; }
      const d = Math.exp(-p.drag * dt);
      if (p.gy) p.vy += p.gy * dt;
      p.vx *= d; p.vy *= d; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.size += p.grow * dt;
      if (p.g) {
        p.vz -= p.g * dt; p.z += p.vz * dt;
        if (p.z < 0) { p.z = 0; p.vz = -p.vz * 0.3; p.vx *= 0.5; p.vy *= 0.5; p.vr *= 0.5; }
      }
    }
  }
  draw(ctx, layer = 'all') {
    for (const p of this.list) {
      if (layer === 'ground' && p.kind !== 'dust') continue;
      if (layer === 'air' && p.kind === 'dust') continue;
      const k = p.life / p.max, fade = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      if (p.kind === 'chunk') {
        // shadow on the board, then the chunk lifted by z
        ctx.globalAlpha = 0.25 * fade; ctx.fillStyle = '#000';
        ctx.beginPath(); ctx.ellipse(p.x, p.y + p.size * 0.4, p.size, p.size * 0.6, 0, 0, 6.283); ctx.fill();
        ctx.globalAlpha = fade; ctx.fillStyle = p.color;
        ctx.save(); ctx.translate(p.x, p.y - p.z); ctx.rotate(p.rot); ctx.beginPath();
        for (let i = 0; i < p.sides; i++) { const a = i / p.sides * 6.283, r = p.size * (0.75 + ((i * 7) % 3) * 0.15); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(-p.size * 0.25, -p.size * 0.25, p.size * 0.3, 0, 6.283); ctx.fill();
        ctx.restore();
      } else if (p.kind === 'dust') {
        ctx.globalAlpha = p.alpha * (1 - k);
        const s = p.size; ctx.drawImage(softDot(p.color), p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.kind === 'spark') {   // glowing mote: soft halo + small bright core, added as light
        const s = p.size * (1 - k * 0.4), tw = 0.75 + 0.25 * Math.sin(p.life * 18 + p.rot * 5);
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fade * 0.55 * tw; ctx.drawImage(softDot(p.color), p.x - s * 1.4, p.y - s * 1.4, s * 2.8, s * 2.8);
        ctx.globalAlpha = fade * tw; ctx.drawImage(softDot('#FFFFFF'), p.x - s * 0.35, p.y - s * 0.35, s * 0.7, s * 0.7);
        ctx.restore();
      } else if (p.kind === 'drop') {     // spray droplet: a thin streak along its motion, translucent, glinting
        const len = 0.035, x0 = p.x - p.vx * len, y0 = p.y - p.vy * len;
        ctx.globalAlpha = fade * 0.75; ctx.strokeStyle = p.color; ctx.lineCap = 'round'; ctx.lineWidth = p.size * 0.45;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(p.x, p.y); ctx.stroke();
        ctx.globalAlpha = fade * 0.9; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 0.22, 0, 6.283); ctx.fill();
      } else if (p.kind === 'bubble') {
        ctx.globalAlpha = fade * 0.8; const wob = Math.sin(p.life * 9 + p.rot) * p.size * 0.6;
        ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(1, p.size * 0.22);
        ctx.beginPath(); ctx.arc(p.x + wob, p.y, p.size, 0, 6.283); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.arc(p.x + wob - p.size * 0.35, p.y - p.size * 0.35, p.size * 0.25, 0, 6.283); ctx.fill();
      } else if (p.kind === 'petal' || p.kind === 'leaf') {
        ctx.globalAlpha = fade; ctx.fillStyle = p.color;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, 0.55 + 0.45 * Math.sin(p.life * 9));
        ctx.beginPath(); ctx.ellipse(0, 0, p.size, p.size * 0.5, 0, 0, 6.283); ctx.fill(); ctx.restore();
      } else if (p.kind === 'heart') {
        ctx.globalAlpha = fade; ctx.fillStyle = p.color; const s = p.size * (0.6 + Math.min(1, p.life * 6) * 0.4);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(p.life * 5) * 0.25); ctx.beginPath();
        ctx.moveTo(0, s * 0.35); ctx.bezierCurveTo(-s * 1.1, -s * 0.4, -s * 0.45, -s * 1.1, 0, -s * 0.45);
        ctx.bezierCurveTo(s * 0.45, -s * 1.1, s * 1.1, -s * 0.4, 0, s * 0.35); ctx.fill(); ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }
}

// average colours of a texture (for particles): [dark, mid, light]
export function paletteOf(img) {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
  const d = x.getImageData(0, 0, 16, 16).data, px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i] + d[i + 1] + d[i + 2]]);
  px.sort((a, b) => a[3] - b[3]);
  const avg = s => { const r = [0, 0, 0]; for (const p of s) { r[0] += p[0]; r[1] += p[1]; r[2] += p[2]; } return r.map(v => Math.round(v / s.length)); };
  const n = px.length, rgb = a => `rgb(${a.join(',')})`;
  const dark = avg(px.slice(0, n / 3)), mid = avg(px.slice(n / 3, 2 * n / 3)), light = avg(px.slice(2 * n / 3));
  return { dark: rgb(dark.map(v => Math.round(v * 0.82))), mid: rgb(mid), light: rgb(light), rim: `rgba(${dark.map(v => Math.round(v * 0.55)).join(',')},0.55)`, list: [rgb(dark), rgb(mid), rgb(mid), rgb(light)] };
}
