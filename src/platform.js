// Web portal bridge. Each portal build (tools/build_<portal>.py) puts that portal's SDK <script> on the page, keeps only
// its own adapter (src/portal_<name>.js) and rewrites `detect` below to name only that portal, so no build carries
// another portal's code or name. Without an SDK every call is a no-op: local development, the iOS app and the public
// demo run as before. Ad errors, ad blockers or a missing SDK never stop the game.
import { BUILD } from './build.js';

const detect = () => null;
let impl = null, sfx = null;
const holds = new Set();   // why the game is frozen: an ad on screen, the portal pausing it

export const platform = {
  adActive: false,     // an ad is on screen or the portal paused the game: input, the loop and every sound hold (main.js)
  locale: null,        // the portal's language for the player, preferred over the browser's
  device: null,        // 'desktop' / 'mobile' / 'tablet' when the portal says which: the control hints follow it
  get on() { return !!impl; },
  // resolves within a few seconds whatever the SDK does, so boot never waits long on it. hooks: mute(on) (the portal's
  // sound setting), sfx (held during ads and portal pauses), keys (the save keys, read up front where the portal's
  // storage only answers asynchronously)
  async init(hooks) {
    sfx = hooks.sfx;
    const name = detect();
    if (!name) return;
    try {
      const m = await import(`./portal_${name}.js`);
      if (await m.init({ mute: hooks.mute, keys: hooks.keys || [], hold: (why, on) => hold('portal:' + why, on) })) {
        impl = m; this.locale = m.locale ? m.locale() : null; this.device = m.device ? m.device() : null;
      }
    } catch (e) { impl = null; console.log('[portal] off:', e && e.message); }
  },
  progress(p) { impl?.progress?.(p); },   // the loading screen's progress, 0-100
  loaded() { impl?.loaded?.(); },
  start() { impl?.start?.(); },
  stop() { impl?.stop?.(); },
  happy() { impl?.happy?.(); },
  // A natural break the game offers. `at`: 'next' / 'retry' (the result card), 'menu' (a level picked in the
  // gallery), 'resume' (the pause panel closing). The adapter decides where an ad may show.
  async ad(at) {
    if (!impl?.ad) return;
    try { await impl.ad(at, () => hold('ad', true)); } catch (_) { /* no ad: play on */ }
    hold('ad', false);
  },
  // saves: the portal's storage when it has one, localStorage otherwise (never on a portal that allows only its own)
  getItem(k) {
    const v = impl?.getItem ? impl.getItem(k) : undefined;
    if (v !== undefined) return v;
    if (!BUILD.localSaves) return null;
    try { return localStorage.getItem(k); } catch (_) { return null; }
  },
  setItem(k, v) {
    if (impl?.setItem?.(k, v) || !BUILD.localSaves) return;
    try { localStorage.setItem(k, v); } catch (_) { /* storage blocked: play on */ }
  },
};

// an ad and a portal pause can overlap: the game runs again once neither holds it
function hold(why, on) {
  if (on) holds.add(why); else holds.delete(why);
  const held = holds.size > 0;
  if (held !== platform.adActive) { platform.adActive = held; sfx?.adMute(held); }
}
