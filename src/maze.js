// Maze rules, solver and generator. Shared by the game, tools/gen_levels.mjs and tests/ (plain ES module, no DOM).
//
// Rule (same as the reference slide maze): a move picks a direction and the dozer slides until the next cell is a
// wall or the edge. Every cell it passes is cleared; cleared cells can be crossed again. All path cells cleared = win.
// Level grid: array of strings, '#' wall, '.' path, 'S' start (a path cell).

export const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export const DIR_NAMES = ['up', 'right', 'down', 'left'];

export function parse(rows) {
  const h = rows.length, w = rows[0].length, wall = new Uint8Array(w * h);
  let start = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = rows[y][x];
    if (c === '#') wall[y * w + x] = 1;
    if (c === 'S') start = y * w + x;
  }
  if (start < 0) throw new Error('level has no start');
  return { w, h, wall, start };
}

export function isOpen(g, x, y) { return x >= 0 && y >= 0 && x < g.w && y < g.h && !g.wall[y * g.w + x]; }

// Cells passed (excluding the start cell) and the end cell; cells is empty when the move is blocked.
export function slide(g, pos, dir) {
  const [dx, dy] = DIRS[dir];
  let x = pos % g.w, y = (pos - x) / g.w;
  const cells = [];
  while (isOpen(g, x + dx, y + dy)) { x += dx; y += dy; cells.push(y * g.w + x); }
  return { end: y * g.w + x, cells };
}

export function pathCells(g) {
  const out = [];
  for (let i = 0; i < g.w * g.h; i++) if (!g.wall[i]) out.push(i);
  return out;
}

// Game state: position + cleared set. Kept tiny so undo can snapshot it.
export class Board {
  constructor(rows) {
    this.rows = rows; this.g = parse(rows); this.pos = this.g.start;
    this.total = pathCells(this.g).length;
    this.cleared = new Uint8Array(this.g.w * this.g.h); this.cleared[this.pos] = 1; this.count = 1;
    this.moves = 0; this.history = []; this.dirs = [];
  }
  // Returns { end, cells, fresh } (fresh = cells cleared for the first time, in order) or null when blocked.
  move(dir) {
    const r = slide(this.g, this.pos, dir);
    if (!r.cells.length) return null;
    this.history.push({ pos: this.pos, cleared: this.cleared.slice(), count: this.count, moves: this.moves });
    const fresh = [];
    for (const c of r.cells) if (!this.cleared[c]) { this.cleared[c] = 1; this.count++; fresh.push(c); }
    this.pos = r.end; this.moves++; this.dirs.push(dir);
    return { ...r, fresh };
  }
  undo() {
    const s = this.history.pop();
    if (!s) return false;
    Object.assign(this, s); this.dirs.pop();
    return true;
  }
  get won() { return this.count === this.total; }
}

// ---------------------------------------------------------------- solver ----
// Stop graph: nodes are cells where the dozer can rest; edges are slides. Then a BFS over (node, cleared mask) finds
// the shortest move sequence that clears everything. Masks are BigInt over path cells.
export function stopGraph(g) {
  const nodes = new Map(), queue = [g.start];
  nodes.set(g.start, {});
  while (queue.length) {
    const p = queue.shift();
    for (const d of DIR_NAMES) {
      const r = slide(g, p, d);
      if (!r.cells.length) continue;
      nodes.get(p)[d] = r;
      if (!nodes.has(r.end)) { nodes.set(r.end, {}); queue.push(r.end); }
    }
  }
  return nodes;
}

function stronglyConnected(nodes) {
  const ids = [...nodes.keys()], rev = new Map(ids.map(i => [i, []]));
  for (const [p, e] of nodes) for (const d in e) rev.get(e[d].end).push(p);
  const reach = (from, next) => { const seen = new Set([from]), q = [from]; while (q.length) for (const n of next(q.pop())) if (!seen.has(n)) { seen.add(n); q.push(n); } return seen.size; };
  return reach(ids[0], p => Object.values(nodes.get(p)).map(r => r.end)) === ids.length && reach(ids[0], p => rev.get(p)) === ids.length;
}

// Shortest move list that clears every cell in need, starting at stop pos. Cells are merged first: only the cells
// that are hardest to reach matter (when every slide over cell a also passes cell b, clearing a clears b), which
// leaves a few dozen groups at most. Then A* over (stop, cleared groups). The estimate of the moves still needed is
// the farthest uncleared group: to clear a group the tool must reach the start of a slide over it, then make that
// slide. It never overestimates and drops dead ends at once (a group that can no longer be reached). Returns { moves }
// or { moves: null } with capped (state cap hit) or tooLong (no solution within maxDepth moves).
function search(nodes, pos, need, { maxStates = 400000, maxDepth = Infinity } = {}) {
  if (!need.length) return { moves: [], states: 0 };
  const ids = [...nodes.keys()], ix = new Map(ids.map((p, i) => [p, i])), N = ids.length, E = [];
  const out = ids.map((p, i) => DIR_NAMES.filter(d => nodes.get(p)[d]).map(d => {
    const r = nodes.get(p)[d]; E.push({ cells: r.cells, from: i }); return { d, to: ix.get(r.end), id: E.length - 1 };
  }));
  const by = new Map(need.map(c => [c, 0n]));
  E.forEach((e, id) => { for (const c of e.cells) if (by.has(c)) by.set(c, by.get(c) | 1n << BigInt(id)); });
  const sets = [...new Set(by.values())];
  if (sets.includes(0n)) return { moves: null, states: 0 };
  const groups = sets.filter(s => !sets.some(o => o !== s && (o & s) === o)), G = groups.length;
  const small = G <= 30, m0 = small ? 0 : 0n, one = i => small ? 1 << i : 1n << BigInt(i);
  const has = small ? (m, i) => (m >> i) & 1 : (m, i) => (m >> BigInt(i)) & 1n;
  const mask = E.map((_, id) => groups.reduce((m, s, i) => (s >> BigInt(id)) & 1n ? m | one(i) : m, m0));
  const full = small ? (1 << G) - 1 : (1n << BigInt(G)) - 1n;
  // fewest moves between stops, then far[i][v]: fewest moves from stop v until a slide over group i is done
  const dist = ids.map((_, s) => {
    const d = new Int32Array(N).fill(-1), q = [s]; d[s] = 0;
    for (let k = 0; k < q.length; k++) for (const e of out[q[k]]) if (d[e.to] < 0) { d[e.to] = d[q[k]] + 1; q.push(e.to); }
    return d;
  });
  const NO = 1 << 20, far = groups.map(s => {
    const f = new Int32Array(N).fill(NO);
    E.forEach((e, id) => { if ((s >> BigInt(id)) & 1n) for (let v = 0; v < N; v++) if (dist[v][e.from] >= 0) f[v] = Math.min(f[v], dist[v][e.from] + 1); });
    return f;
  });
  const est = (v, m) => { let x = 0; for (let i = 0; i < G; i++) if (!has(m, i) && far[i][v] > x) x = far[i][v]; return x; };
  const key = small ? (v, m) => v * 1073741824 + m : (v, m) => v + ':' + m.toString(36);
  // binary heap on f = moves made + estimate; ties go to the deeper state
  const heap = [], less = (a, b) => a.f < b.f || (a.f === b.f && a.g > b.g);
  const push = x => { heap.push(x); for (let i = heap.length - 1; i > 0;) { const j = (i - 1) >> 1; if (!less(heap[i], heap[j])) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let k = i; if (l < heap.length && less(heap[l], heap[k])) k = l; if (r < heap.length && less(heap[r], heap[k])) k = r; if (k === i) break; [heap[i], heap[k]] = [heap[k], heap[i]]; i = k; }
    }
    return top;
  };
  // A step is a run of slides that clear nothing new followed by one that does (every solution is a chain of such
  // steps), so states only exist where something was cleared: far fewer of them than one per slide.
  const v0 = ix.get(pos), h0 = est(v0, m0);
  if (h0 >= NO) return { moves: null, states: 0 };
  const bestG = new Map([[key(v0, m0), 0]]);
  push({ v: v0, m: m0, g: 0, f: h0, prev: null, run: null });
  let states = 1;
  while (heap.length) {
    const s = pop();
    if (s.g > bestG.get(key(s.v, s.m))) continue;     // a shorter way here was found after this one was queued
    if (s.f > maxDepth) return { moves: null, tooLong: true, states };
    if (s.m === full) { const moves = []; for (let x = s; x.prev; x = x.prev) moves.unshift(...x.run); return { moves, states }; }
    const back = new Map([[s.v, null]]), q = [s.v];   // slides over cleared cells only, breadth first
    for (let k = 0; k < q.length; k++) {
      const u = q[k], du = back.get(u)?.n ?? 0;
      for (const e of out[u]) {
        const gain = mask[e.id] & ~s.m;
        if (!gain) { if (!back.has(e.to)) { back.set(e.to, { u, d: e.d, n: du + 1 }); q.push(e.to); } continue; }
        const m = s.m | mask[e.id], g = s.g + du + 1, kk = key(e.to, m), old = bestG.get(kk);
        if (old !== undefined && old <= g) continue;
        const h = est(e.to, m);
        if (h >= NO) continue;                          // a group out of reach: dead end
        bestG.set(kk, g);
        const run = [e.d];
        for (let x = u; back.get(x); x = back.get(x).u) run.unshift(back.get(x).d);
        push({ v: e.to, m, g, f: g + h, prev: s, run });
        if (++states > maxStates) return { moves: null, capped: true, states };
      }
    }
  }
  return { moves: null, states };
}

// Returns { solvable, moves: [dir...] | null, opt, nodes, strong, states, unreachable, tooLong }. solvable is null when
// the state cap was hit; tooLong: no solution within maxDepth moves.
export function solve(rows, { maxStates = 400000, maxDepth = Infinity } = {}) {
  const g = parse(rows), nodes = stopGraph(g), cells = pathCells(g);
  // cells no slide ever passes can never be cleared
  const coverable = new Set([g.start]);
  for (const e of nodes.values()) for (const d in e) for (const c of e[d].cells) coverable.add(c);
  const unreachable = cells.filter(c => !coverable.has(c)).length;
  const strong = stronglyConnected(nodes);
  const base = { nodes: nodes.size, strong, unreachable };
  if (unreachable) return { ...base, solvable: false, moves: null, opt: Infinity, states: 0 };
  const r = search(nodes, g.start, cells.filter(c => c !== g.start), { maxStates, maxDepth });
  if (r.moves) return { ...base, solvable: true, moves: r.moves, opt: r.moves.length, states: r.states };
  return { ...base, solvable: r.capped ? null : false, tooLong: !!r.tooLong, moves: null, opt: Infinity, states: r.states };
}

// Hint from the current state, always the first move of a real solution: on the level's stored best route (plan), its
// next move; otherwise the first move of a shortest finish; when that search is too big for a phone, a safe step.
// null when the level is done or stuck (the game then steps back to the last position that can still finish).
export function hint(board, { A, plan, maxStates = 15000 } = {}) {
  if (board.won) return null;
  A ||= analyze(board.g);
  if (A.oneWay && !canFinish(board, A)) return null;
  if (plan && board.dirs.length < plan.length && board.dirs.every((d, i) => d === plan[i])) return plan[board.dirs.length];
  const r = search(A.nodes, board.pos, A.path.filter(c => !board.cleared[c]), { maxStates });
  return r.moves ? r.moves[0] : safeStep(board, A);
}

// A move that keeps the level finishable: the one that clears most; when none clears anything, the first step towards
// the nearest stop that can (slides on the way pass cleared cells only, and each is taken only if the level can still
// finish after it). Every step clears something or gets closer, so following these steps always ends the level.
export function safeStep(board, A = analyze(board.g)) {
  const ok = (end, cells) => {
    if (!A.oneWay) return true;
    const cleared = board.cleared.slice();
    for (const c of cells) cleared[c] = 1;
    return canFinishFrom(A, end, cleared);
  };
  let best = null, most = 0;
  for (const d of DIR_NAMES) {
    const r = A.nodes.get(board.pos)?.[d];
    if (!r) continue;
    const n = r.cells.filter(c => !board.cleared[c]).length;
    if (n > most && ok(r.end, r.cells)) { best = d; most = n; }
  }
  if (best) return best;
  const first = new Map([[board.pos, null]]), q = [board.pos];
  while (q.length) {
    const p = q.shift();
    for (const d of DIR_NAMES) {
      const r = A.nodes.get(p)?.[d];
      if (!r || !ok(r.end, r.cells)) continue;
      const f = first.get(p) ?? d;
      if (r.cells.some(c => !board.cleared[c])) return f;   // before the visited test: a clearing slide may end on a known stop
      if (first.has(r.end)) continue;
      first.set(r.end, f); q.push(r.end);
    }
  }
  return null;
}

// ------------------------------------------------------------- dead ends ----
// A level may have one-way passages: a slide that cannot be reversed. Once the tool has left a region it never comes
// back, so taking such a passage too early can leave cells that can no longer be cleared (stuck). analyze() condenses
// the stop graph into strongly connected parts (inside one, every stop reaches every other, so all its slides are free
// to use) joined by one-way slides; canFinish() asks whether some chain of parts from the current one still covers
// every uncleared cell. Exact (same answer as the full search) and cheap enough to run after every move.
export function analyze(g) {
  const nodes = stopGraph(g), ids = [...nodes.keys()], index = new Map(ids.map((p, i) => [p, i]));
  const bit = c => 1n << BigInt(c), maskOf = cells => cells.reduce((m, c) => m | bit(c), 0n);
  const out = ids.map(p => Object.values(nodes.get(p)).map(r => ({ to: index.get(r.end), mask: maskOf(r.cells) })));
  // Tarjan's strongly connected components (the graphs are small: recursion is fine)
  const comp = new Int32Array(ids.length).fill(-1), low = new Int32Array(ids.length), num = new Int32Array(ids.length).fill(-1);
  const stack = [], on = new Uint8Array(ids.length); let n = 0, parts = 0;
  const visit = v => {
    num[v] = low[v] = n++; stack.push(v); on[v] = 1;
    for (const e of out[v]) {
      if (num[e.to] < 0) { visit(e.to); low[v] = Math.min(low[v], low[e.to]); } else if (on[e.to]) low[v] = Math.min(low[v], num[e.to]);
    }
    if (low[v] === num[v]) { let w; do { w = stack.pop(); on[w] = 0; comp[w] = parts; } while (w !== v); parts++; }
  };
  for (let v = 0; v < ids.length; v++) if (num[v] < 0) visit(v);
  const internal = new Array(parts).fill(0n), exits = Array.from({ length: parts }, () => []);
  for (let v = 0; v < ids.length; v++) {
    internal[comp[v]] |= bit(ids[v]);
    for (const e of out[v]) if (comp[e.to] === comp[v]) internal[comp[v]] |= e.mask; else exits[comp[v]].push({ to: comp[e.to], mask: e.mask });
  }
  return { nodes, path: pathCells(g), part: new Map(ids.map((p, i) => [p, comp[i]])), internal, exits, parts, oneWay: parts > 1 };
}

export function canFinish(board, A = analyze(board.g)) { return board.won || canFinishFrom(A, board.pos, board.cleared); }

export function canFinishFrom(A, pos, cleared) {
  let need = 0n;
  for (const c of A.path) if (!cleared[c]) need |= 1n << BigInt(c);
  if (!need) return true;
  const seen = new Set();
  const go = (p, cov) => {
    cov |= A.internal[p];
    if (!(need & ~cov)) return true;
    const k = p + ':' + (need & cov).toString(36);
    if (seen.has(k)) return false;
    seen.add(k);
    return A.exits[p].some(e => go(e.to, cov | e.mask));
  };
  return go(A.part.get(pos), 0n);
}

// ------------------------------------------------------------- generator ----
export function rng(seed) {   // mulberry32, reproducible levels
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Carve a maze by simulating slides from the start: each carved slide must really stop where it was carved, and the
// cell beyond its end is locked as wall so later carving cannot change where earlier slides stop.
export function carve(w, h, rand, { steps = 20, maxLen = 0 } = {}) {
  const wall = new Uint8Array(w * h).fill(1), locked = new Uint8Array(w * h);
  const sx = Math.floor(rand() * w), sy = Math.floor(rand() * h);
  let pos = sy * w + sx; const start = pos; wall[pos] = 0;
  const g = { w, h, wall };
  let last = null, done = 0;
  for (let tries = 0; done < steps && tries < steps * 30; tries++) {
    const d = DIR_NAMES[Math.floor(rand() * 4)];
    if (d === last) continue;
    const [dx, dy] = DIRS[d];
    let x = pos % w, y = (pos - x) / w;
    const room = []; let cx = x + dx, cy = y + dy;
    while (cx >= 0 && cy >= 0 && cx < w && cy < h && !locked[cy * w + cx]) { room.push(cy * w + cx); cx += dx; cy += dy; }
    if (!room.length) continue;
    const len = 1 + Math.floor(rand() * Math.min(room.length, maxLen || room.length));
    const opened = [];
    for (let i = 0; i < len; i++) if (wall[room[i]]) { wall[room[i]] = 0; opened.push(room[i]); }
    const r = slide(g, pos, d);
    if (r.end !== room[len - 1]) { for (const c of opened) wall[c] = 1; continue; }   // would not stop there: undo
    const bx = (r.end % w) + dx, by = Math.floor(r.end / w) + dy;
    if (bx >= 0 && by >= 0 && bx < w && by < h) locked[by * w + bx] = 1;
    pos = r.end; last = d; done++;
  }
  const rows = [];
  for (let y = 0; y < h; y++) { let s = ''; for (let x = 0; x < w; x++) { const i = y * w + x; s += i === start ? 'S' : wall[i] ? '#' : '.'; } rows.push(s); }
  return rows;
}

// Canonical form under the 8 rotations/mirrors, for de-duplication.
export function canonical(rows) {
  const h = rows.length, w = rows[0].length, forms = [];
  const get = (x, y) => rows[y][x];
  const T = [
    (x, y) => [x, y], (x, y) => [w - 1 - x, y], (x, y) => [x, h - 1 - y], (x, y) => [w - 1 - x, h - 1 - y],
    (x, y) => [y, x], (x, y) => [h - 1 - y, x], (x, y) => [y, w - 1 - x], (x, y) => [h - 1 - y, w - 1 - x],
  ];
  for (let k = 0; k < 8; k++) {
    const W = k < 4 ? w : h, H = k < 4 ? h : w; let s = '';
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      // inverse mapping: find source cell that lands on (x, y)
      let c = '?';
      for (let sy = 0; sy < h && c === '?'; sy++) for (let sx = 0; sx < w; sx++) { const [tx, ty] = T[k](sx, sy); if (tx === x && ty === y) { c = get(sx, sy); break; } }
      s += c === 'S' ? '.' : c;
    }
    forms.push(W + 'x' + H + ':' + s);
  }
  return forms.sort()[0];
}

// Layout statistics used by the quality filter.
export function stats(rows) {
  const g = parse(rows), n = g.w * g.h, path = pathCells(g).length;
  let turns = 0;   // path cells with open neighbours on two perpendicular sides: corners and junctions make mazes
  let open2x2 = 0;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (!isOpen(g, x, y)) continue;
    const h = isOpen(g, x - 1, y) || isOpen(g, x + 1, y), v = isOpen(g, x, y - 1) || isOpen(g, x, y + 1);
    if (h && v) turns++;
    if (isOpen(g, x + 1, y) && isOpen(g, x, y + 1) && isOpen(g, x + 1, y + 1)) open2x2++;
  }
  // how evenly the path covers the picture: smallest share of path cells among the four quadrants
  const q = [0, 0, 0, 0], qn = [0, 0, 0, 0];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const k = (x >= g.w / 2 ? 1 : 0) + (y >= g.h / 2 ? 2 : 0); qn[k]++; if (isOpen(g, x, y)) q[k]++;
  }
  const spread = Math.min(...q.map((v, i) => v / qn[i]));
  // a row or column that is all wall wastes a strip of the picture and makes the grid look smaller than it is
  let emptyLine = false;
  for (let y = 0; y < g.h; y++) { let any = false; for (let x = 0; x < g.w; x++) any ||= isOpen(g, x, y); emptyLine ||= !any; }
  for (let x = 0; x < g.w; x++) { let any = false; for (let y = 0; y < g.h; y++) any ||= isOpen(g, x, y); emptyLine ||= !any; }
  // the subject of the painting sits in the middle: it should be revealed by play, not hidden under a block of wall
  let cIn = 0, cN = 0, wall2x2 = 0;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    if (Math.abs(x + 0.5 - g.w / 2) < g.w / 4 && Math.abs(y + 0.5 - g.h / 2) < g.h / 4) { cN++; if (isOpen(g, x, y)) cIn++; }
    if (x + 1 < g.w && y + 1 < g.h && !isOpen(g, x, y) && !isOpen(g, x + 1, y) && !isOpen(g, x, y + 1) && !isOpen(g, x + 1, y + 1)) wall2x2++;
  }
  return { path, wallRatio: 1 - path / n, turns, open2x2, spread, emptyLine, centre: cIn / cN, wall2x2 };
}
