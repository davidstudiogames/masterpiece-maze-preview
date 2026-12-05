// Living painting (WebGL): the whole picture comes alive after the win. From one painting plus two helper images it
// generated with it (art_src/gen: depth_<n>, mask_<n>):
// - depth map  -> 2.5D camera: slow push-in and sway with parallax (near things move more than far ones)
// - motion mask (R water, G things that sway in wind, B sky) -> rippling water with moving glints, gusts through
//   leaves, flowers and curtains, billowing clouds; plus breathing light, optional god rays and twinkling stars.
// alt = the "empty" plate (subject gone) or the lit castle; uAlt blends to it (radial reveal when uReveal.z > 0).
// Rendered only while the win show and the result card are on screen (PERF-2/8: no shader during play).
const VS = `attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;
// highp where the GPU has it: many Android GPUs run mediump as 16-bit floats, which breaks the hash (stars and glints
// vanish, a large dot product overflows to NaN) and makes the time steps coarse. The hash has no sin() and no large
// constants, so it also stays usable in mediump.
const FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;
uniform sampler2D uPaint, uAlt, uDepth, uMask;
uniform float uTime, uLive, uAlt0, uRays, uStars, uWarm;
uniform vec3 uCam, uReveal;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
vec3 pic(vec2 c, float a){ return mix(texture2D(uPaint, c).rgb, texture2D(uAlt, c).rgb, a); }
void main(){
  float t = uTime;
  // camera: zoom about the centre, parallax by depth (far = 0 barely moves, near = 1 moves most)
  float d0 = texture2D(uDepth, v).r;
  vec2 c = (v - 0.5) / uCam.z + 0.5 + uCam.xy * (d0 - 0.35);
  vec3 m = texture2D(uMask, c).rgb * uLive;
  vec2 off = vec2(0.0);
  // wind: slow gusts travelling across the picture
  float gust = 0.55 + 0.45 * sin(t * 0.8 - c.x * 3.0) * sin(t * 0.37 + 1.3);
  off.x += m.g * 0.0042 * gust * sin(t * 2.3 + c.y * 16.0 + c.x * 7.0);
  off.y += m.g * 0.0018 * gust * cos(t * 1.9 + c.x * 13.0);
  // sky: clouds billow and drift
  off += m.b * vec2(0.005 * sin(t * 0.33 + c.y * 4.0) + 0.002 * sin(t * 0.9 + c.x * 9.0), 0.002 * cos(t * 0.28 + c.x * 5.0));
  // water: travelling ripples, stronger close to the viewer
  float wd = 0.6 + d0;
  off += m.r * wd * vec2(0.0024 * sin(c.y * 95.0 + t * 2.6) + 0.0012 * sin(c.x * 40.0 - t * 1.7),
                         0.0016 * cos(c.x * 70.0 - t * 2.1) + 0.0010 * sin(c.y * 30.0 + t * 1.3));
  vec2 s = clamp(c + off, 0.001, 0.999);
  // alt plate: plain blend, or a radial reveal (castle lights spreading out from the castle)
  float a = uAlt0;
  if (uReveal.z > 0.0) a = clamp((uReveal.z - distance(s, uReveal.xy)) / 0.18, 0.0, 1.0);
  vec3 col = pic(s, a);
  // water glints: bright specks drifting over the water, more in its lit areas
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  float g = noise(s * vec2(60.0, 160.0) + vec2(t * 0.6, -t * 0.9)) * noise(s * vec2(110.0, 260.0) - vec2(t * 0.4, t * 0.7));
  col += m.r * smoothstep(0.55, 0.85, g) * (0.25 + lum * 0.9) * vec3(1.0, 0.95, 0.85);
  // god rays (forest, ocean): slow diagonal light bands over the far half
  float ray = pow(max(0.0, sin((s.x * 0.9 + s.y * 0.45) * 14.0 - t * 0.35)), 10.0) * (1.0 - d0) * uRays * uLive;
  col += ray * vec3(1.0, 0.9, 0.7) * 0.22;
  // stars twinkle in the sky (castle)
  vec2 sg = floor(s * 180.0); float st = step(0.985, hash(sg)) * (0.5 + 0.5 * sin(t * 3.0 + hash(sg + 7.0) * 40.0));
  col += m.b * uStars * st * 0.6;
  // breathing warm light and a soft vignette (both fade in with uLive: at 0 the frame equals the still painting, so
  // the hand-over from the 2D picture at the start of the show has no jump)
  col *= 1.0 + uLive * (0.035 * sin(t * 0.9) + uWarm * 0.06);
  float vig = smoothstep(0.95, 0.35, distance(v, vec2(0.5)));
  col *= mix(1.0, mix(0.82, 1.0, vig), uLive);
  gl_FragColor = vec4(col, 1.0);
}`;

let probed = null;
const loseContext = gl => { try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) { /* already gone */ } };

export class LivingPainting {
  // imgs: { paint, alt, depth, mask } (alt/depth/mask optional: a missing one falls back to a neutral texture)
  // Probed once: every probe is a WebGL context of its own, and browsers keep only ~16 alive per page.
  static supported() {
    if (probed === null) { try { const gl = document.createElement('canvas').getContext('webgl'); probed = !!gl; if (gl) loseContext(gl); } catch (_) { probed = false; } }
    return probed;
  }
  constructor(imgs, size) {
    const cv = this.canvas = document.createElement('canvas');
    cv.width = cv.height = size;
    const gl = this.gl = cv.getContext('webgl', { premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('no webgl');
    this.textures = [];
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = this.pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf = this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const neutral = (r, g, b) => { const c = document.createElement('canvas'); c.width = c.height = 2; const x = c.getContext('2d'); x.fillStyle = `rgb(${r},${g},${b})`; x.fillRect(0, 0, 2, 2); return c; };
    const tex = (unit, name, img) => {
      const t = gl.createTexture(); this.textures.push(t); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.uniform1i(gl.getUniformLocation(pr, name), unit);
    };
    tex(0, 'uPaint', imgs.paint); tex(1, 'uAlt', imgs.alt || imgs.paint);
    tex(2, 'uDepth', imgs.depth || neutral(128, 128, 128)); tex(3, 'uMask', imgs.mask || neutral(0, 0, 0));
    this.u = {};
    for (const n of ['uTime', 'uLive', 'uAlt0', 'uRays', 'uStars', 'uWarm', 'uCam', 'uReveal']) this.u[n] = gl.getUniformLocation(pr, n);
    gl.viewport(0, 0, size, size);
  }
  // o: { t, live 0..1, alt 0..1, reveal [x, y, r] | null, cam [x, y, zoom], rays, stars, warm }
  render(o) {
    const gl = this.gl, u = this.u;
    // time wraps every 10 minutes (one seamless-enough jump) so it never grows past what float precision can step
    gl.uniform1f(u.uTime, o.t % 600); gl.uniform1f(u.uLive, o.live); gl.uniform1f(u.uAlt0, o.alt || 0);
    gl.uniform1f(u.uRays, o.rays || 0); gl.uniform1f(u.uStars, o.stars || 0); gl.uniform1f(u.uWarm, o.warm || 0);
    gl.uniform3f(u.uCam, o.cam[0], o.cam[1], o.cam[2]);
    const r = o.reveal; gl.uniform3f(u.uReveal, r ? r[0] : 0, r ? r[1] : 0, r ? r[2] : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // the output only needs the board's real pixel size (a 1600 px canvas on a phone shades ~6x the pixels it shows)
  resize(size) { if (!this.gl || this.canvas.width === size) return; this.canvas.width = this.canvas.height = size; this.gl.viewport(0, 0, size, size); }
  // a phone may drop the context while the page is in the background: the caller then falls back to the still picture
  get lost() { return !this.gl || this.gl.isContextLost(); }
  // free the GPU memory now instead of whenever the garbage collector gets to it (called when the level is left)
  dispose() {
    const gl = this.gl; if (!gl) return;
    this.gl = null;
    if (!gl.isContextLost()) {
      for (const t of this.textures) gl.deleteTexture(t);
      gl.deleteBuffer(this.buf); gl.deleteProgram(this.pr);
      loseContext(gl);
    }
    this.canvas.width = this.canvas.height = 1;
  }
}
