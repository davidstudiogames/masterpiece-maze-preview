// Five categories (user 2026-12-01): level n uses CATEGORIES[(n - 1) % 5], so levels 1-5 are one of each, then the
// cycle repeats. Each has its own clearing tool, its own clearing particles and its own finale (src/life.js transform).
// Design notes: docs/CATEGORIES.md. fx: how the cover flies off; pile: whether a mound builds up in front of the tool.
export const CATEGORIES = [
  { id: 'ruins', tool: 'dozer', fx: 'dirt', pile: true },
  { id: 'art', tool: 'duster', fx: 'dust', pile: false },
  { id: 'magic', tool: 'broom', fx: 'mist', pile: false },
  { id: 'deep', tool: 'sub', fx: 'silt', pile: false },
  { id: 'garden', tool: 'mower', fx: 'grass', pile: true },
];
export const categoryOf = li => CATEGORIES[li % CATEGORIES.length];
export const toolImages = t => (t === 'dozer' ? ['dozer_down', 'dozer_up', 'dozer_right'] : ['down', 'up', 'right'].map(v => `tool_${t}_${v}`));
export const ALL_TOOL_IMAGES = [...new Set(CATEGORIES.flatMap(c => toolImages(c.tool)))];
