// Player settings (pause menu > SETTINGS), kept in this browser
// (localStorage) so they stay between visits.
//
//   touch    show the touch controls: true / false, or null = decide by
//            the device (shown on phones and tablets, see touch.js)
//   right    px between the right edge of the screen and the right-hand
//            touch buttons
//   bottom   px between the bottom of the screen and those buttons
//   sound    volume of the game's sounds, 0..100 (sound.js)

const KEY = 'w3dg.settings';
export const DEFAULTS = { touch: null, right: 25, bottom: 25, sound: 80 };
export const MARGIN_MAX = 200, MARGIN_STEP = 5;

function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const margin = (v, d) => (Number.isFinite(v) ? Math.max(0, Math.min(MARGIN_MAX, Math.round(v))) : d);
    return {
      touch: typeof s.touch === 'boolean' ? s.touch : null,
      right: margin(s.right, DEFAULTS.right),
      bottom: margin(s.bottom, DEFAULTS.bottom),
      sound: Number.isFinite(s.sound) ? Math.max(0, Math.min(100, Math.round(s.sound / 10) * 10)) : DEFAULTS.sound,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

// The live settings; change them with set() so they're saved.
export const settings = read();

export function set(changes) {
  Object.assign(settings, changes);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* kept for this visit */ }
}
