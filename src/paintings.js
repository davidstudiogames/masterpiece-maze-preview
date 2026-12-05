// Painting catalogue: how each picture comes alive (src/life.js). Art for each lives under assets/img/*_<name>.
// act: breach | leap | pounce | fly | swim | float | lights (the first five paintings keep their hand-made acts).
// dir: which way the subject faces in its poses (1 right, -1 left): leaps and flights head that way.
// amb: ambient particles while the picture lives; rays / stars / warm: living-painting shader settings;
// reveal: centre of the spreading light for "lights" scenes; beat: wing-beat period for fliers (s).
export const PAINTINGS = {
  whale: {}, fawn: {}, kitten: {}, dragon: {}, castle: {},
  fox: { act: 'pounce', dir: 1, amb: ['snow'], rays: 0.5, warm: 0.4 },
  koi: { act: 'breach', dir: 1, amb: ['leaves'], rays: 0.3, warm: 0.5 },
  owl: { act: 'fly', dir: 1, amb: ['leaves', 'fireflies'], warm: 0.2, beat: 0.2 },
  turtle: { act: 'swim', dir: 1, amb: ['bubbles'], rays: 1, warm: 0.2 },
  phoenix: { act: 'fly', dir: 1, amb: ['embers'], rays: 0.3, warm: 0.9, beat: 0.2 },
  horse: { act: 'leap', dir: 1, amb: ['spray'], rays: 0.6, warm: 0.5 },
  hummingbird: { act: 'fly', dir: 1, amb: ['pollen', 'petals'], rays: 0.5, warm: 0.4, beat: 0.06 },
  bear: { act: 'pounce', dir: 1, amb: ['snow'], stars: 1, warm: 0.1 },
  lanterns: { act: 'lights', reveal: [0.5, 0.5], amb: ['skylanterns'], warm: 0.4 },
  balloons: { act: 'float', amb: ['pollen'], rays: 0.7, warm: 0.6 },
  tiger: { act: 'pounce', dir: 1, amb: ['leaves'], rays: 0.6, warm: 0.4 },
  swan: { act: 'fly', dir: 1, amb: ['petals'], rays: 0.5, warm: 0.5, beat: 0.24 },
  wolf: { act: 'leap', dir: 1, amb: ['snow'], stars: 1, warm: 0.1 },
  dolphin: { act: 'breach', dir: 1, amb: ['spray'], rays: 0.6, warm: 0.5 },
  eagle: { act: 'fly', dir: 1, amb: ['snow'], rays: 0.4, warm: 0.3, beat: 0.22 },
  panda: { act: 'pounce', dir: 1, amb: ['petals'], rays: 0.3, warm: 0.4 },
  lighthouse: { act: 'lights', reveal: [0.5, 0.38], amb: ['rain', 'spray'], warm: 0.3 },
  crane: { act: 'fly', dir: 1, amb: ['petals'], rays: 0.4, warm: 0.5, beat: 0.24 },
  falcon: { act: 'fly', dir: 1, amb: ['dust'], rays: 0.5, warm: 0.8, beat: 0.15 },
  aurora: { act: 'lights', reveal: [0.5, 0.25], amb: ['snow'], stars: 1, warm: 0.2 },
};
