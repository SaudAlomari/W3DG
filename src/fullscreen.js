// The "Full screen" button under the game. Fills the whole screen with the
// game, keeping it 4:3 with black bars at the sides (or top and bottom),
// on PC and phones.
//
// Uses the browser's Fullscreen API on the #stage box that holds the canvas
// (so the bars are ours, black, and the canvas keeps its shape). iPhones
// don't allow that for anything but video, so there (or wherever the
// request fails) it falls back to "page fullscreen": the stage is pinned
// over the whole window with CSS. That can't hide Safari's own bars, but
// in landscape it gets close; adding the page to the home screen removes
// them entirely. A small ✕ in the corner leaves either mode. The TV app
// starts in page fullscreen and stays there.

const stage = document.getElementById('stage');
const button = document.getElementById('fullscreen');
const exit = document.getElementById('exit-fullscreen');

const nativeElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
const isFull = () => !!nativeElement() || stage.classList.contains('fs');

function pageFullscreen(on) {
  stage.classList.toggle('fs', on);
  document.documentElement.classList.toggle('fs-page', on);
  if (on) window.scrollTo(0, 0);
  sync();
}

async function enter() {
  const request = stage.requestFullscreen ?? stage.webkitRequestFullscreen;
  try {
    if (!request) throw new Error('no element fullscreen');
    await request.call(stage, { navigationUI: 'hide' });
    // Phones: turn to landscape if the browser lets us (Android Chrome
    // does, inside fullscreen). Fine if it doesn't.
    screen.orientation?.lock?.('landscape').catch(() => {});
  } catch {
    pageFullscreen(true);
  }
}

function leave() {
  if (nativeElement()) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
  if (stage.classList.contains('fs')) pageFullscreen(false);
}

function sync() {
  button.textContent = isFull() ? 'Exit full screen' : 'Full screen';
}

button.addEventListener('click', () => (isFull() ? leave() : enter()));
exit.addEventListener('click', (e) => { e.stopPropagation(); leave(); });
document.addEventListener('fullscreenchange', sync);
document.addEventListener('webkitfullscreenchange', sync);
// Esc leaves page fullscreen too (the real one handles Esc itself). If the
// mouse is captured, the first Esc frees it and a second one gets here.
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && stage.classList.contains('fs') && !document.pointerLockElement) pageFullscreen(false);
});
// Inside the W3DG TV app (tvapp/), the page is the whole screen already:
// the game fills it straight away and there's nothing to leave.
if (/W3DG-TV/.test(navigator.userAgent)) {
  pageFullscreen(true);
  exit.style.display = 'none';
  button.style.display = 'none';
}
sync();
