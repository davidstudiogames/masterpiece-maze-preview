// Build switches. Development, the iOS app and most portal builds use these defaults; tools/web_build.py rewrites the
// object for a portal whose rules need otherwise.
// synth: play the tones that src/audio.js builds live (off: their rendered copies, assets/sfx/syn_*.mp3, for a portal
//   that takes recorded sound files only). localSaves: saves may fall back to the browser's localStorage (off: only the
//   portal's own storage). escape: Esc pauses (off where the browser keeps Esc for leaving full screen; P still does).
export const BUILD = { synth: true, localSaves: true, escape: true };
