// Interface drawing: buttons, vector icons, stars, text. One material family for all UI (PS-07): cream enamel buttons
// with a warm-brown rim and the frame's gold for highlights; primary actions are tangerine like the dozer.
// v2 (user 2026-12-01: not childish): dark walnut glass with thin antique-gold rims and gold icons; the primary action
// is warm gold with dark ink. Cards stay a light parchment so the result reads at a glance.
export const UI = {
  cream: '#F4E9D4', creamDark: '#E2D0AE', rim: '#4A2E1C', ink: '#2E1C12', gold: '#D9B45E', goldDark: '#8E6A2C',
  primary: '#D9B45E', primaryDark: '#7A5524', shade: 'rgba(20,10,6,0.55)', glass: 'rgba(32,18,10,0.72)', icon: '#F3DCA2',
  engrave: '#3B240F',
};
// Serif faces: Latin first, then the CJK faces of the current language (setFontLang), so Japanese kana and Korean
// hangul come from Japanese and Korean faces instead of mixing into Chinese ones.
const LATIN = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia';
const CJK = {
  'zh-Hans': '"Songti SC", "Noto Serif CJK SC", "PingFang SC", "Microsoft YaHei"',
  'zh-Hant': '"Songti TC", "Noto Serif CJK TC", "PingFang TC", "Microsoft JhengHei"',
  ja: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Serif CJK JP", "Hiragino Sans", "Yu Gothic"',
  ko: '"AppleMyungjo", "Noto Serif KR", "Noto Serif CJK KR", "Batang", "Apple SD Gothic Neo", "Malgun Gothic"',
};
export let FONT = '';
export function setFontLang(l) { FONT = `${LATIN}, ${CJK[l] || CJK['zh-Hans']}, serif`; }
setFontLang('zh-Hans');

export function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
export const hit = (b, x, y) => b && !b.hidden && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h;

export function text(ctx, s, x, y, size, o = {}) {
  ctx.font = `${o.weight || 800} ${size}px ${FONT}`;
  ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
  let w = ctx.measureText(s).width;
  if (o.maxW && w > o.maxW) { size *= o.maxW / w; ctx.font = `${o.weight || 800} ${size}px ${FONT}`; w = o.maxW; }
  if (o.stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.22; ctx.strokeStyle = o.stroke; ctx.strokeText(s, x, y); }
  ctx.fillStyle = o.color || UI.ink; ctx.fillText(s, x, y);
  return w;
}

// b: {x,y,w,h, icon?, label?, primary?, pressed?, disabled?, badge?, glow? (0..1: a warm halo, the button "lights up")}
export function button(ctx, b, t = 0) {
  if (b.hidden) return;
  const press = b.pressed ? 1 : 0, round = b.label ? b.h * 0.5 : b.w * 0.5;
  const pulse = b.pulse ? 1 + Math.sin(t * 5) * 0.035 : 1;
  ctx.save();
  ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.scale(pulse, pulse); ctx.translate(-b.w / 2, -b.h / 2);
  ctx.globalAlpha *= b.disabled ? 0.45 : 1;   // keeps the fade of whatever the button sits on (gallery, card)
  const y = press * b.h * 0.06;
  if (b.glow) {   // breathing halo behind the body
    const cx = b.w / 2, cy = y + b.h / 2, rad = b.w * 1.05, k = b.glow * (0.75 + Math.sin(t * 3) * 0.25);
    const gr = ctx.createRadialGradient(cx, cy, b.w * 0.3, cx, cy, rad);
    gr.addColorStop(0, `rgba(255,214,120,${(0.6 * k).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = gr; ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  // soft drop shadow; body (walnut glass lit from the top-left, or warm gold for the primary action); a metal rim in
  // the frame's gold, bright on top and dark below; a faint top sheen. Pressed: sinks and darkens.
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = b.h * (press ? 0.08 : 0.2); ctx.shadowOffsetY = b.h * (press ? 0.02 : 0.07);
  rr(ctx, 0, y, b.w, b.h, round);
  if (b.primary) { const gr = ctx.createLinearGradient(0, y, 0, y + b.h); gr.addColorStop(0, '#F5DC98'); gr.addColorStop(0.55, '#D6AE5C'); gr.addColorStop(1, '#A87C38'); ctx.fillStyle = gr; }
  else if (b.light) ctx.fillStyle = UI.cream;
  else {
    const gr = ctx.createRadialGradient(b.w * 0.36, y + b.h * 0.28, 0, b.w * 0.5, y + b.h * 0.5, Math.max(b.w, b.h) * 0.75);
    gr.addColorStop(0, 'rgba(86,52,30,0.94)'); gr.addColorStop(1, 'rgba(24,13,7,0.92)'); ctx.fillStyle = gr;
  }
  ctx.fill(); ctx.restore();
  if (press) { rr(ctx, 0, y, b.w, b.h, round); ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.fill(); }
  const rim = ctx.createLinearGradient(0, y, 0, y + b.h);
  rim.addColorStop(0, b.primary ? '#FFF1C8' : '#F4DC9A'); rim.addColorStop(0.5, b.primary ? '#A57832' : '#C59D52'); rim.addColorStop(1, b.primary ? '#6A4719' : '#76561F');
  const lw = Math.max(2, b.h * 0.055);
  rr(ctx, lw / 2, y + lw / 2, b.w - lw, b.h - lw, round); ctx.lineWidth = lw; ctx.strokeStyle = rim; ctx.stroke();
  ctx.save(); rr(ctx, b.h * 0.12, y + b.h * 0.07, b.w - b.h * 0.24, b.h * 0.3, round); ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.13)'; ctx.fillRect(0, 0, b.w, b.h); ctx.restore();
  const col = b.primary ? UI.ink : b.light ? UI.ink : UI.icon;
  if (b.label) {
    // b.fs: a label size shared by a group of buttons; a long label shrinks so icon + label always fit inside
    const hasIcon = !!b.icon, s = b.h * 0.42, room = b.w - b.h * 0.6 - (hasIcon ? s * 1.3 : 0);
    let fs = b.fs || b.h * 0.42, lw = text(ctx, b.label, -9999, 0, fs, {});   // measure
    if (lw > room) { fs *= room / lw; lw = room; }
    const total = lw + (hasIcon ? s * 1.3 : 0), x0 = b.w / 2 - total / 2;
    if (hasIcon) icon(ctx, b.icon, x0 + s * 0.5, y + b.h / 2, s, col);
    text(ctx, b.label, x0 + (hasIcon ? s * 1.3 : 0) + lw / 2, y + b.h * 0.53, fs, { color: col });
  } else if (b.icon) icon(ctx, b.icon, b.w / 2, y + b.h / 2, b.w * 0.46, col);
  ctx.restore();
}

// Vector icons, drawn in a size x size box centred on (x, y).
export function icon(ctx, name, x, y, size, color = UI.ink) {
  const s = size / 2;
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = size * 0.125; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (name) {
    case 'home':
      ctx.moveTo(-s * 0.9, -s * 0.05); ctx.lineTo(0, -s * 0.85); ctx.lineTo(s * 0.9, -s * 0.05); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.6, -s * 0.25); ctx.lineTo(-s * 0.6, s * 0.8); ctx.lineTo(s * 0.6, s * 0.8); ctx.lineTo(s * 0.6, -s * 0.25); ctx.stroke(); break;
    case 'gallery':   // a little framed picture
      rr(ctx, -s * 0.85, -s * 0.7, s * 1.7, s * 1.4, s * 0.15); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.55, s * 0.4); ctx.lineTo(-s * 0.15, -s * 0.05); ctx.lineTo(s * 0.15, s * 0.2); ctx.lineTo(s * 0.35, 0); ctx.lineTo(s * 0.6, s * 0.4); ctx.stroke();
      ctx.beginPath(); ctx.arc(s * 0.3, -s * 0.35, s * 0.13, 0, 6.283); ctx.fill(); break;
    case 'undo':
      ctx.arc(s * 0.05, s * 0.1, s * 0.62, Math.PI * 1.05, Math.PI * 0.55, false); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.95, -s * 0.45); ctx.lineTo(-s * 0.58, s * 0.12); ctx.lineTo(-s * 0.05, -s * 0.18); ctx.stroke(); break;
    case 'restart':
      ctx.arc(0, 0, s * 0.68, -Math.PI * 0.3, Math.PI * 1.45); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.18, -s * 0.95); ctx.lineTo(s * 0.62, -s * 0.55); ctx.lineTo(s * 0.12, -s * 0.22); ctx.stroke(); break;
    case 'hint':      // light bulb
      ctx.arc(0, -s * 0.2, s * 0.55, Math.PI * 0.8, Math.PI * 2.2); ctx.lineTo(s * 0.25, s * 0.45); ctx.lineTo(-s * 0.25, s * 0.45); ctx.closePath(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.25, s * 0.72); ctx.lineTo(s * 0.25, s * 0.72); ctx.stroke(); break;
    case 'sound':
      ctx.moveTo(-s * 0.85, -s * 0.3); ctx.lineTo(-s * 0.45, -s * 0.3); ctx.lineTo(0, -s * 0.75); ctx.lineTo(0, s * 0.75); ctx.lineTo(-s * 0.45, s * 0.3); ctx.lineTo(-s * 0.85, s * 0.3); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(s * 0.1, 0, s * 0.45, -0.8, 0.8); ctx.stroke(); ctx.beginPath(); ctx.arc(s * 0.1, 0, s * 0.8, -0.8, 0.8); ctx.stroke(); break;
    case 'mute':
      ctx.moveTo(-s * 0.85, -s * 0.3); ctx.lineTo(-s * 0.45, -s * 0.3); ctx.lineTo(0, -s * 0.75); ctx.lineTo(0, s * 0.75); ctx.lineTo(-s * 0.45, s * 0.3); ctx.lineTo(-s * 0.85, s * 0.3); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(s * 0.3, -s * 0.35); ctx.lineTo(s * 0.9, s * 0.35); ctx.moveTo(s * 0.9, -s * 0.35); ctx.lineTo(s * 0.3, s * 0.35); ctx.stroke(); break;
    case 'globe':
      ctx.arc(0, 0, s * 0.8, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, s * 0.35, s * 0.8, 0, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.8, 0); ctx.lineTo(s * 0.8, 0); ctx.stroke(); break;
    case 'next':
      ctx.moveTo(-s * 0.5, -s * 0.7); ctx.lineTo(s * 0.45, 0); ctx.lineTo(-s * 0.5, s * 0.7); ctx.stroke(); break;
    case 'prev':
      ctx.moveTo(s * 0.5, -s * 0.7); ctx.lineTo(-s * 0.45, 0); ctx.lineTo(s * 0.5, s * 0.7); ctx.stroke(); break;
    case 'play':
      ctx.moveTo(-s * 0.45, -s * 0.75); ctx.lineTo(s * 0.75, 0); ctx.lineTo(-s * 0.45, s * 0.75); ctx.closePath(); ctx.fill(); break;
    case 'lock':
      rr(ctx, -s * 0.65, -s * 0.1, s * 1.3, s * 0.95, s * 0.18); ctx.fill();
      ctx.beginPath(); ctx.arc(0, -s * 0.15, s * 0.42, Math.PI, 0); ctx.stroke(); break;
    case 'close':
      ctx.moveTo(-s * 0.6, -s * 0.6); ctx.lineTo(s * 0.6, s * 0.6); ctx.moveTo(s * 0.6, -s * 0.6); ctx.lineTo(-s * 0.6, s * 0.6); ctx.stroke(); break;
    case 'steps':     // two footprints: the move counter
      for (const [ox, oy, r] of [[-s * 0.36, s * 0.2, -0.22], [s * 0.36, -s * 0.24, 0.22]]) {
        ctx.save(); ctx.translate(ox, oy); ctx.rotate(r);
        ctx.beginPath(); ctx.ellipse(0, -s * 0.14, s * 0.22, s * 0.38, 0, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(0, s * 0.44, s * 0.16, s * 0.17, 0, 0, 6.283); ctx.fill();
        ctx.restore();
      }
      break;
  }
  ctx.restore();
}

// The brass museum label (assets/img/ui_plaque) at any width: both ends keep their shape, the middle stretches.
export function plaque(ctx, img, x, y, w, h) {
  if (!img) { rr(ctx, x, y, w, h, h * 0.22); const gr = ctx.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, '#E9CB80'); gr.addColorStop(1, '#9C7432'); ctx.fillStyle = gr; ctx.fill(); return; }
  const ih = img.height, cap = Math.min(img.width / 2 - 1, ih * 0.95), dc = Math.min(w / 2, h * cap / ih);
  ctx.drawImage(img, 0, 0, cap, ih, x, y, dc, h);
  ctx.drawImage(img, cap, 0, img.width - 2 * cap, ih, x + dc, y, w - 2 * dc, h);
  ctx.drawImage(img, img.width - cap, 0, cap, ih, x + w - dc, y, dc, h);
}

// Letters engraved into brass: a light lower edge under dark ink. Returns the width.
export function engraved(ctx, s, x, y, size, o = {}) {
  text(ctx, s, x, y + Math.max(1, size * 0.06), size, { ...o, color: 'rgba(255,240,196,0.55)' });
  return text(ctx, s, x, y, size, { ...o, color: o.color || UI.engrave });
}

export function star(ctx, x, y, r, filled, k = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? r * 0.48 : r; ctx.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); }
  ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = r * 0.2; ctx.strokeStyle = filled ? UI.goldDark : 'rgba(90,54,34,0.45)'; ctx.stroke();
  ctx.fillStyle = filled ? UI.gold : 'rgba(255,243,220,0.25)'; ctx.fill();
  if (filled) { ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.3, r * 0.22, r * 0.12, -0.6, 0, 6.283); ctx.fill(); }
  ctx.restore();
}

// stars for a finished level: 3 at the certified optimum plus a little slack (PS-12)
export function starsFor(moves, opt) {
  if (moves <= opt + Math.max(1, Math.ceil(opt * 0.2))) return 3;
  if (moves <= Math.ceil(opt * 1.6) + 2) return 2;
  return 1;
}
