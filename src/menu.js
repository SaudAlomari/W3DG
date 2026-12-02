// The menus, drawn into the game's own 320x240 frame over a dimmed picture
// of the courtyard:
//
//   characters   page 1: your saved characters, and NEW CHARACTER
//   name         typing a new character's name
//   look         what the new character looks like (skin, hair, beard...),
//                beside a preview of them standing in the courtyard
//   character    page 2: PLAY / CONTINUE, JOIN OTHER GAME, DELETE
//   join         page 3: invites for this character, and public games
//   waiting      joining: asked, waiting for the host / connecting
//   delete       "are you sure?"
//   pause        in game: RESUME, MULTIPLAYER, SETTINGS, SAVE GAME, QUIT TO TITLE
//                (joined to someone else's game: RESUME, SETTINGS, LEAVE GAME)
//   settings     show touch controls, where the right-hand touch buttons sit
//                (see settings.js; the touch controls show behind it while
//                it's open, so you can see the change)
//   multi        hosting: GO PUBLIC, INVITE A CHARACTER, PLAYERS
//   invite       hosting: type "playerid/character" to invite
//   request      hosting: "SOMEONE WANTS TO JOIN" - ACCEPT / DECLINE
//   players      hosting: who's in your game, with KICK
//   notice       a message and OK (kicked, declined, connection lost)
//
// Works the same with the mouse (point and click, or tap on a phone), the
// keyboard (arrows / WASD, Enter, Esc) and a gamepad (D-pad or left stick,
// A to pick, B to go back). Text is typed on the keyboard or picked letter
// by letter from the on-screen grid.

import { text, textWidth, rgb, hasGlyph } from './font.js';
import { parseInvite } from './net.js';
import { OPTIONS, defaultAppearance, randomAppearance, optionName } from './appearance.js';
import { settings, set as setSetting, DEFAULTS, MARGIN_MAX, MARGIN_STEP } from './settings.js';
import { listSaves, createSave, deleteSave, MAX_SAVES, NAME_MAX, ago, playTimeText } from './saves.js';

const W = 320, H = 240;

const C = {
  title: rgb(200, 36, 28),
  head: rgb(214, 172, 44),
  text: rgb(196, 188, 172),
  dim: rgb(120, 112, 100),
  off: rgb(74, 70, 64),
  hi: rgb(255, 238, 200),
  selFill: rgb(84, 18, 14),
  selEdge: rgb(176, 44, 30),
  box: rgb(18, 14, 12),
  boxEdge: rgb(90, 80, 70),
  note: rgb(230, 120, 80),
};

// The on-screen letter grid for typing (rows of keys).
const GRID = ['ABCDEFGHIJ', 'KLMNOPQRST', 'UVWXYZ0123', "456789-'/"];
const INVITE_MAX = 22;
const CELL_W = 18, CELL_H = 14, GRID_X = (W - GRID[0].length * CELL_W) / 2, GRID_Y = 92;

// Gamepad (standard mapping).
const PAD = { A: 0, B: 1, X: 2, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const REPEAT_DELAY = 0.38, REPEAT_RATE = 0.11;

export class Menu {
  // hooks: play(save), join(save, code) -> message or null,
  // resume(), saveGame() -> bool, quit()
  constructor(canvas, hooks) {
    this.canvas = canvas;
    this.hooks = hooks;
    this.active = false;
    this.page = null;      // name of the page showing
    this.save = null;      // the character picked on page 1
    this.focus = 0;        // index into items
    this.items = [];
    this.field = '';       // text being typed (name / code pages)
    this.note = '';        // a line of feedback ("SAVED", errors)
    this.noteTime = 0;
    this.time = 0;
    this.padHeld = new Set();
    this.repeat = { dir: null, t: 0 };

    this.asks = [];        // hosting: join requests waiting for an answer
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    document.addEventListener('paste', (e) => {
      if (this.active && this.typing) {
        e.preventDefault();
        for (const ch of e.clipboardData?.getData('text') ?? '') if (hasGlyph(ch) || ch === ' ') this.type(ch);
      }
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!this.active || document.pointerLockElement) return;
      const i = this.itemAt(e);
      if (i >= 0 && !this.items[i].disabled) this.focus = i;
    });
    canvas.addEventListener('click', (e) => {
      if (!this.active || document.pointerLockElement) return;
      const i = this.itemAt(e);
      if (i < 0) return;
      this.focus = i;
      const it = this.items[i];
      // A row with values: the left part steps back, the rest forward.
      if (it.change) it.change(this.pointX(e) < it.x + it.w * 0.4 ? -1 : 1);
      else this.activate();
    });
  }

  // --- Pages -----------------------------------------------------------------

  open(page, { keepFocus = false, keepField = false } = {}) {
    if (!this.active) this.snapshotPad();
    this.active = true;
    if (page !== this.page) this.note = '';
    this.page = page;
    if ((page === 'name' || page === 'invite') && !keepField) this.field = '';
    this.build();
    if (!keepFocus) this.focus = this.items.findIndex((it) => !it.disabled);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  close() {
    this.active = false;
    this.page = null;
  }

  // Lay out the current page's items: each { label, x, y, w, h, act, ... }.
  build() {
    const items = [];
    const list = (entries, y, w = 200, h = 13, gap = 3) => {
      for (const e of entries) {
        items.push({ x: (W - w) / 2, y, w, h, ...e });
        y += h + gap;
      }
    };
    switch (this.page) {
      case 'characters': {
        const saves = listSaves();
        list(saves.map((s) => ({
          label: s.name, detail: s.state ? ago(s.played) : 'NEW',
          act: () => { this.save = s; this.open('character'); },
        })), 62, 220, 12, 2);
        const full = saves.length >= MAX_SAVES;
        list([{ label: '+ NEW CHARACTER', disabled: full, act: () => this.open('name') }],
          62 + saves.length * 14 + (saves.length ? 6 : 0), 220, 13);
        if (full) this.note = `${MAX_SAVES} CHARACTERS MAX: DELETE ONE TO MAKE ROOM`;
        break;
      }
      case 'character': {
        const s = this.save;
        list([
          { label: s.state ? 'CONTINUE' : 'PLAY', act: () => this.hooks.play(s) },
          { label: this.invitesFor(s) ? `JOIN OTHER GAME (${this.invitesFor(s)} INVITE${this.invitesFor(s) > 1 ? 'S' : ''})` : 'JOIN OTHER GAME', act: () => this.open('join') },
          { label: 'DELETE CHARACTER', act: () => this.open('delete') },
          { label: 'BACK', act: () => this.back() },
        ], 104);
        break;
      }
      case 'delete':
        list([
          { label: 'NO, KEEP', act: () => this.back() },
          { label: 'YES, DELETE', act: () => { deleteSave(this.save.id); this.save = null; this.open('characters'); } },
        ], 120);
        break;
      case 'pause':
        if (this.hooks.isGuest()) {
          list([
            { label: 'RESUME', act: () => this.hooks.resume() },
            { label: 'SETTINGS', act: () => this.open('settings') },
            { label: 'LEAVE GAME', act: () => this.hooks.leave() },
          ], 100);
          break;
        }
        list([
          { label: 'RESUME', act: () => this.hooks.resume() },
          { label: 'MULTIPLAYER', act: () => this.open('multi') },
          { label: 'SETTINGS', act: () => this.open('settings') },
          { label: 'SAVE GAME', act: () => this.say(this.hooks.saveGame() ? 'SAVED' : 'COULD NOT SAVE (BROWSER STORAGE BLOCKED?)') },
          { label: 'QUIT TO TITLE', act: () => this.hooks.quit() },
        ], 96);
        break;
      case 'multi': {
        const n = this.hooks.guests().length, pub = this.hooks.isPublic();
        list([
          { label: pub ? 'STOP BEING PUBLIC' : 'GO PUBLIC', act: () => { this.hooks.setPublic(!pub); this.say(pub ? 'YOUR GAME IS PRIVATE AGAIN' : 'OTHERS CAN NOW SEE YOUR GAME AND ASK TO JOIN'); } },
          { label: 'INVITE A CHARACTER', act: () => this.open('invite') },
          { label: `PLAYERS (${n})`, disabled: !n, act: () => this.open('players') },
          { label: 'BACK', act: () => this.back() },
        ], 96);
        break;
      }
      case 'settings': {
        // Rows with values: LEFT / RIGHT (or tapping the left or right part)
        // changes them; A / Enter / a tap steps forward.
        const touch = this.hooks.touchShown();
        const toggle = () => setSetting({ touch: !touch });
        const margin = (key) => (d) => setSetting({ [key]: (settings[key] + d * MARGIN_STEP + MARGIN_MAX + MARGIN_STEP) % (MARGIN_MAX + MARGIN_STEP) });
        const right = margin('right'), bottom = margin('bottom');
        list([
          { label: 'SHOW TOUCH CONTROLS', check: touch, change: toggle, act: toggle },
          { label: 'BUTTONS FROM RIGHT', detail: `< ${settings.right} >`, change: right, act: () => right(1) },
          { label: 'BUTTONS FROM BOTTOM', detail: `< ${settings.bottom} >`, change: bottom, act: () => bottom(1) },
          { label: 'RESET', act: () => setSetting({ ...DEFAULTS }) },
          { label: 'BACK', act: () => this.back() },
        ], 70, 220, 13);
        break;
      }
      case 'request':
        list([
          { label: 'ACCEPT', act: () => this.answer(true) },
          { label: 'DECLINE', act: () => this.answer(false) },
        ], 120);
        break;
      case 'players':
        list(this.hooks.guests().map((g) => ({ label: g.name, detail: 'KICK', act: () => { this.hooks.kick(g); this.say(`${g.name} WAS KICKED`); } })), 62, 220, 12, 2);
        list([{ label: 'BACK', act: () => this.back() }], 62 + this.hooks.guests().length * 14 + 6, 220, 13);
        break;
      case 'waiting':
        list([{ label: 'CANCEL', act: () => this.back() }], 130);
        break;
      case 'notice':
        list([{ label: 'OK', act: () => this.hooks.toTitle() }], 130);
        break;
      case 'join': {
        const games = this.hooks.games(this.save.name).slice(0, 8);
        list(games.map((g) => ({
          label: g.name, key2: `${g.id}/${g.via}`,
          detail: g.via === 'invite' ? 'INVITED YOU' : `PUBLIC - ${g.players + 1} PLAYING`,
          act: () => { this.joining = g; this.open('waiting'); this.hooks.ask(this.save, g); },
        })), 62, 220, 12, 2);
        list([{ label: 'BACK', act: () => this.back() }], 62 + Math.max(1, games.length) * 14 + 8, 220, 13);
        break;
      }
      case 'look': {
        // One row per option: LEFT / RIGHT (or clicking the < or > half)
        // steps through its values; A / Enter / a click steps forward.
        const x = 6, w = 172;
        OPTIONS.forEach((o, i) => {
          const change = (d) => { this.look[o.key] = (this.look[o.key] + d + o.values.length) % o.values.length; };
          items.push({ x, y: 34 + i * 13, w, h: 11, label: o.label, detail: `< ${optionName(this.look, o)} >`, change, act: () => change(1) });
        });
        const y = 34 + OPTIONS.length * 13 + 4;
        [['RANDOM', () => { this.look = randomAppearance(); }],
          ['CREATE CHARACTER', () => this.create()],
          ['BACK', () => this.back()]]
          .forEach(([label, act], i) => items.push({ x, y: y + i * 15, w, h: 13, label, act }));
        break;
      }
      case 'invite':
      case 'name':
        GRID.forEach((row, r) => [...row].forEach((ch, c) => items.push({
          label: ch, key: true, x: GRID_X + c * CELL_W, y: GRID_Y + r * CELL_H, w: CELL_W - 2, h: CELL_H - 2,
          act: () => this.type(ch),
        })));
        {
          const y = GRID_Y + GRID.length * CELL_H + 6, bw = 40, gap = 5, x0 = (W - (4 * bw + 3 * gap)) / 2;
          const invite = this.page === 'invite';
          [invite ? ['CLEAR', () => { this.field = ''; }] : ['SPACE', () => this.type(' ')], ['DEL', () => this.erase()],
            [invite ? 'SEND' : 'OK', () => this.submit()], ['BACK', () => this.back()]]
            .forEach(([label, act], i) => items.push({ label, x: x0 + i * (bw + gap), y, w: bw, h: 13, act }));
        }
        break;
    }
    this.items = items;
  }

  back() {
    switch (this.page) {
      case 'name': case 'character': this.open('characters'); break;
      case 'look': this.field = this.newName; this.open('name', { keepField: true }); break;
      case 'join': case 'delete': this.open('character'); break;
      case 'waiting': this.hooks.cancelJoin(); this.open('join'); break;
      case 'pause': this.hooks.resume(); break;
      case 'multi': case 'settings': this.open('pause'); break;
      case 'invite': case 'players': this.open('multi'); break;
      case 'request': break; // answer it
      case 'notice': this.hooks.toTitle(); break;
    }
  }

  // --- Text entry ------------------------------------------------------------

  get typing() { return this.page === 'name' || this.page === 'invite'; }
  get fieldMax() { return this.page === 'invite' ? INVITE_MAX : NAME_MAX; }

  invitesFor(save) { return this.hooks.games(save.name).filter((g) => g.via === 'invite').length; }

  type(ch) {
    const max = this.fieldMax;
    if (this.page === 'name' && ch === '/') return;
    if (this.page === 'invite' && ch === '/' && this.field.includes('/')) return;
    if (ch === ' ' && (!this.field || this.field.endsWith(' ') || this.page === 'invite')) return;
    if (this.field.length < max) this.field += ch.toUpperCase();
  }

  erase() { this.field = this.field.slice(0, -1); }

  submit() {
    const v = this.field.trim();
    if (this.page === 'name') {
      if (!v) return this.say('TYPE A NAME FIRST');
      if (listSaves().some((s) => s.name === v)) return this.say('THAT NAME IS TAKEN');
      // Next: what they look like (a fresh look each time a name is picked).
      if (this.newName !== v || !this.look) this.look = defaultAppearance();
      this.newName = v;
      this.open('look');
    } else if (this.page === 'invite') {
      const inv = parseInvite(v);
      if (!inv) return this.say('TYPE PLAYER ID / CHARACTER, LIKE HYST15/SAUD');
      if (inv.id === this.hooks.myId()) return this.say("THAT'S YOUR OWN PLAYER ID");
      this.hooks.invite(inv.id, inv.char);
      this.field = '';
      this.say(`INVITE SENT TO ${inv.id}/${inv.char}`);
    }
  }

  // The look is picked: make the character (in plain peasant clothes).
  create() {
    if (listSaves().length >= MAX_SAVES) return this.say(`${MAX_SAVES} CHARACTERS MAX`);
    this.save = createSave(this.newName, { ...this.look });
    this.look = null;
    this.newName = '';
    this.open('character');
  }

  // Hosting: someone asks to join (main.js calls this). Requests queue up
  // if several arrive at once.
  ask(guest) {
    this.asks.push(guest);
    if (this.page !== 'request') { this.back0 = this.page; this.open('request'); }
  }

  answer(yes) {
    const g = this.asks.shift();
    if (g) (yes ? this.hooks.accept : this.hooks.decline)(g);
    if (this.asks.length) { this.open('request'); return; }
    this.open(this.back0 && this.back0 !== 'request' ? this.back0 : 'pause');
    this.say(g ? `${g.name} ${yes ? 'IS JOINING' : 'WAS TURNED AWAY'}` : '');
  }

  // Joining: the guest's attempt moved on ('connecting').
  joinStatus(msg) { if (this.page === 'waiting') this.say(msg); }

  // A message page, e.g. after being kicked (main.js calls this).
  notice(title, msg) {
    this.noticeTitle = title;
    this.open('notice');
    this.say(msg);
  }

  say(msg) { this.note = msg; this.noteTime = 0; }

  // --- Input -----------------------------------------------------------------

  activate() {
    const it = this.items[this.focus];
    if (it && !it.disabled) it.act();
  }

  // Move the focus to the nearest item in direction (dx, dy); round to the
  // far side if there's nothing that way.
  move(dx, dy) {
    const cur = this.items[this.focus];
    if (!cur) { this.focus = 0; return; }
    if (dx && cur.change) { cur.change(dx); return; } // a row with values
    const cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2;
    let best = -1, bestScore = Infinity, wrap = -1, wrapScore = Infinity;
    this.items.forEach((it, i) => {
      if (i === this.focus || it.disabled) return;
      const ox = it.x + it.w / 2 - cx, oy = it.y + it.h / 2 - cy;
      const along = ox * dx + oy * dy, across = Math.abs(ox * dy - oy * dx);
      if (along > 0.5) {
        const score = along + across * 2.5;
        if (score < bestScore) { bestScore = score; best = i; }
      } else if (along < -0.5) {
        const score = along + across * 2.5; // the furthest back, on the same line
        if (score < wrapScore) { wrapScore = score; wrap = i; }
      }
    });
    if (best >= 0) this.focus = best;
    else if (wrap >= 0) this.focus = wrap;
  }

  onKey(e) {
    if (!this.active) return;
    let handled = true;
    const k = e.code;
    if (this.typing && e.key.length === 1 && hasGlyph(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) this.type(e.key);
    else if (k === 'ArrowUp' || (!this.typing && k === 'KeyW')) this.move(0, -1);
    else if (k === 'ArrowDown' || (!this.typing && k === 'KeyS')) this.move(0, 1);
    else if (k === 'ArrowLeft' || (!this.typing && k === 'KeyA')) this.move(-1, 0);
    else if (k === 'ArrowRight' || (!this.typing && k === 'KeyD')) this.move(1, 0);
    else if (k === 'Enter' || k === 'NumpadEnter') { if (this.typing) this.submit(); else this.activate(); }
    else if (k === 'Space' && !this.typing) this.activate();
    else if (k === 'Backspace') { if (this.typing) this.erase(); else this.back(); }
    else if (k === 'Escape') this.back();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation(); // keep digits, Esc etc. away from the game
    }
  }

  pointX(e) {
    const r = this.canvas.getBoundingClientRect();
    return (e.clientX - r.left) / r.width * W;
  }

  itemAt(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H;
    return this.items.findIndex((it) => x >= it.x - 1 && x < it.x + it.w + 1 && y >= it.y - 1 && y < it.y + it.h + 1);
  }

  // The same pad the game reads (gamepad.js): the first with the standard
  // layout, or any pad, failing that.
  pad() {
    let any = null;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || !p.connected) continue;
      if (p.mapping === 'standard') return p;
      any ??= p;
    }
    return any;
  }

  padDown(p) {
    const now = new Set();
    p?.buttons.forEach((b, i) => { if (typeof b === 'object' ? b.pressed : b > 0.5) now.add(i); });
    // The left stick counts as the D-pad.
    const ax = p?.axes[0] ?? 0, ay = p?.axes[1] ?? 0;
    if (ay < -0.55) now.add(PAD.UP);
    if (ay > 0.55) now.add(PAD.DOWN);
    if (ax < -0.55) now.add(PAD.LEFT);
    if (ax > 0.55) now.add(PAD.RIGHT);
    return now;
  }

  // Buttons already held when the menu opens (e.g. the Start that opened
  // it) don't count until they're let go.
  snapshotPad() {
    this.padHeld = this.padDown(this.pad());
  }

  update(dt) {
    this.time += dt;
    this.noteTime += dt;
    if (!this.active) return;
    const now = this.padDown(this.pad());
    // Compare with last frame's buttons (kept aside before they're replaced,
    // or nothing would ever count as newly pressed).
    const prev = this.padHeld;
    const pressed = (i) => now.has(i) && !prev.has(i);
    this.padHeld = now;
    if (pressed(PAD.A)) this.activate();
    else if (pressed(PAD.B)) this.back();
    else if (pressed(PAD.X) && this.typing) this.erase();
    else if (pressed(PAD.START)) {
      if (this.typing) this.submit();
      else if (this.page === 'pause') this.hooks.resume();
      else this.activate();
    }
    // Directions repeat while held.
    const dirs = [[PAD.UP, 0, -1], [PAD.DOWN, 0, 1], [PAD.LEFT, -1, 0], [PAD.RIGHT, 1, 0]];
    const held = dirs.find(([b]) => now.has(b));
    if (!held) { this.repeat.dir = null; return; }
    if (this.repeat.dir !== held[0]) {
      this.repeat = { dir: held[0], t: REPEAT_DELAY };
      this.move(held[1], held[2]);
    } else if ((this.repeat.t -= dt) <= 0) {
      this.repeat.t = REPEAT_RATE;
      this.move(held[1], held[2]);
    }
  }

  // --- Drawing ---------------------------------------------------------------

  draw(renderer) {
    if (!this.active) return;
    // Rebuild each frame so lists stay current (cheap: a handful of items).
    const keep = this.items[this.focus]?.label;
    this.build();
    if (this.items[this.focus]?.label !== keep) {
      const i = this.items.findIndex((it) => it.label === keep);
      if (i >= 0) this.focus = i;
    }
    if (this.items[this.focus]?.disabled) this.focus = this.items.findIndex((it) => !it.disabled);

    // The look page darkens only its left side, so the preview stands clear.
    if (this.page === 'look') { dim(renderer, 0.66, 0, 184); dim(renderer, 0.12, 184, W); }
    else dim(renderer, this.page === 'pause' ? 0.5 : 0.62);
    const head = (str, y) => text(renderer, str, W / 2, y, 1, C.head, { align: 'center' });
    switch (this.page) {
      case 'characters':
        text(renderer, 'W3DG', W / 2, 14, 4, C.title, { align: 'center' });
        head('CHOOSE YOUR CHARACTER', 48);
        break;
      case 'character': {
        const s = this.save;
        text(renderer, s.name, W / 2, 40, 2, C.hi, { align: 'center' });
        head(s.state ? `LAST PLAYED ${ago(s.played)} - ${playTimeText(s.playTime)} PLAYED` : 'A NEW CHARACTER', 64);
        if (s.state) {
          const st = s.state;
          text(renderer, `HEALTH ${Math.ceil(st.health)}  STAMINA ${Math.round(st.stamina)}  MANA ${Math.round(st.mana)}`, W / 2, 78, 1, C.dim, { align: 'center' });
        }
        break;
      }
      case 'delete':
        text(renderer, `DELETE ${this.save.name}?`, W / 2, 72, 2, C.title, { align: 'center' });
        head('THIS CANNOT BE UNDONE', 96);
        break;
      case 'pause':
        text(renderer, 'PAUSED', W / 2, 54, 3, C.hi, { align: 'center' });
        break;
      case 'settings':
        text(renderer, 'SETTINGS', W / 2, 36, 2, C.hi, { align: 'center' });
        head('MARGINS ARE SCREEN PIXELS', 56);
        break;
      case 'multi':
        text(renderer, 'MULTIPLAYER', W / 2, 36, 2, C.hi, { align: 'center' });
        head(this.hooks.isPublic() ? 'YOUR GAME IS PUBLIC' : 'YOUR GAME IS PRIVATE', 60);
        text(renderer, `YOUR PLAYER ID: ${this.hooks.myId()}`, W / 2, 74, 1, C.dim, { align: 'center' });
        break;
      case 'invite':
        text(renderer, 'INVITE A CHARACTER', W / 2, 14, 2, C.hi, { align: 'center' });
        head('PLAYER ID / CHARACTER NAME, E.G. HYST15/SAUD', 36);
        this.drawField(renderer);
        break;
      case 'waiting': {
        const g = this.joining;
        text(renderer, g?.name ?? '', W / 2, 66, 2, C.hi, { align: 'center' });
        head(g?.via === 'invite' ? 'JOINING THEIR GAME...' : 'ASKING TO JOIN... WAIT FOR THEM TO ACCEPT', 90);
        break;
      }
      case 'request': {
        const g = this.asks[0];
        text(renderer, g?.name ?? '?', W / 2, 66, 2, C.hi, { align: 'center' });
        head(`(PLAYER ${g?.id ?? '?'}) WANTS TO JOIN YOUR GAME`, 90);
        if (this.asks.length > 1) text(renderer, `${this.asks.length - 1} MORE WAITING`, W / 2, 104, 1, C.dim, { align: 'center' });
        break;
      }
      case 'players':
        text(renderer, 'PLAYERS', W / 2, 20, 2, C.hi, { align: 'center' });
        head('IN YOUR GAME', 42);
        break;
      case 'notice':
        text(renderer, this.noticeTitle ?? '', W / 2, 80, 2, C.hi, { align: 'center' });
        break;
      case 'look':
        text(renderer, this.newName, 92, 6, 2, C.hi, { align: 'center' });
        text(renderer, 'CHOOSE HOW THEY LOOK', 92, 24, 1, C.head, { align: 'center' });
        break;
      case 'name':
        text(renderer, 'NEW CHARACTER', W / 2, 14, 2, C.hi, { align: 'center' });
        head('NAME YOUR CHARACTER', 36);
        this.drawField(renderer);
        break;
      case 'join': {
        text(renderer, 'JOIN OTHER GAME', W / 2, 14, 2, C.hi, { align: 'center' });
        head(`OTHERS CAN INVITE YOU AS ${this.hooks.myId()}/${this.save.name}`, 36);
        if (!this.hooks.online()) {
          text(renderer, 'CONNECTING TO THE LOBBY' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), W / 2, 64, 1, C.dim, { align: 'center' });
        } else if (!this.hooks.games(this.save.name).length) {
          text(renderer, 'NO INVITES OR PUBLIC GAMES YET' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), W / 2, 64, 1, C.dim, { align: 'center' });
        }
        break;
      }
    }
    if (['characters', 'character', 'name', 'delete'].includes(this.page)) {
      text(renderer, `PLAYER ID: ${this.hooks.myId()}`, W - 4, 4, 1, C.dim, { align: 'right' });
    }
    this.items.forEach((it, i) => this.drawItem(renderer, it, i === this.focus));
    if (this.page === 'look') text(renderer, 'STARTS IN PLAIN CLOTHES', 92, 212, 1, C.dim, { align: 'center' });
    if (this.note) text(renderer, this.note, this.page === 'look' ? 92 : W / 2, 206, 1, this.noteTime < 0.25 && (this.noteTime * 16 & 1) ? C.hi : C.note, { align: 'center' });
    text(renderer, this.hint(), W / 2, 226, 1, C.dim, { align: 'center' });
  }

  drawField(renderer) {
    const max = this.fieldMax;
    const scale = max > 16 ? 1 : 2, w = Math.max(160, textWidth('M'.repeat(max), scale) + 12), h = 7 * scale + 8;
    const x = (W - w) / 2, y = 54;
    rect(renderer, x, y, w, h, C.box, C.boxEdge);
    const shown = this.field + (this.time * 2.5 & 1 && this.field.length < max ? '_' : ' ');
    text(renderer, shown, x + 6, y + 4, scale, C.hi);
  }

  drawItem(renderer, it, sel) {
    const col = it.disabled ? C.off : sel ? C.hi : C.text;
    if (it.key) {
      if (sel) rect(renderer, it.x, it.y, it.w, it.h, C.selFill, C.selEdge);
      text(renderer, it.label, it.x + it.w / 2, it.y + (it.h - 7) / 2, 1, col, { align: 'center' });
      return;
    }
    rect(renderer, it.x, it.y, it.w, it.h, sel ? C.selFill : C.box, sel ? C.selEdge : C.boxEdge);
    const ty = it.y + Math.floor((it.h - 7) / 2);
    if (it.check != null) {
      // A checkbox: a small box on the right, ticked with an X.
      text(renderer, it.label, it.x + 8, ty, 1, col);
      const bx = it.x + it.w - 16, by = it.y + Math.floor((it.h - 9) / 2);
      rect(renderer, bx, by, 9, 9, C.box, sel ? C.hi : C.text);
      if (it.check) text(renderer, 'X', bx + 2, by + 1, 1, C.hi);
    } else if (it.detail != null) {
      text(renderer, it.label, it.x + 8, ty, 1, col);
      text(renderer, it.detail, it.x + it.w - 7, ty, 1, sel ? C.text : C.dim, { align: 'right' });
    } else {
      text(renderer, it.label, it.x + it.w / 2, ty, 1, col, { align: 'center' });
    }
    if (sel) text(renderer, '>', it.x - 8, ty, 1, C.selEdge);
  }

  hint() {
    if (this.typing) return 'TYPE, OR PICK LETTERS - ENTER/START: OK  ESC/B: BACK';
    if (this.page === 'look' || this.page === 'settings') return 'ARROWS/D-PAD: CHOOSE, CHANGE  A: PICK  B: BACK';
    if (this.page === 'request') return 'ARROWS/D-PAD: CHOOSE  ENTER/A: PICK';
    if (this.page === 'characters') return 'ARROWS/D-PAD: CHOOSE  ENTER/A: PICK';
    return 'ARROWS/D-PAD: CHOOSE  ENTER/A: PICK  ESC/B: BACK';
  }
}

// Darken the whole frame (and warm it a touch) so the menu reads over it.
function dim(renderer, k, x0 = 0, x1 = W) {
  const c = renderer.color;
  for (let i = 0; i < c.length; i++) {
    const x = i % W;
    if (x < x0 || x >= x1) continue;
    const v = c[i];
    const r = (v & 255) * (1 - k), g = ((v >> 8) & 255) * (1 - k * 1.08), b = ((v >> 16) & 255) * (1 - k * 1.12);
    c[i] = rgb(r | 0, Math.max(0, g) | 0, Math.max(0, b) | 0);
  }
}

// A filled box with a 1-pixel edge.
function rect(renderer, x, y, w, h, fill, edge) {
  const c = renderer.color;
  x = Math.round(x); y = Math.round(y);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = x + i, py = y + j;
    if (px < 0 || px >= W || py < 0 || py >= H) continue;
    c[py * W + px] = (i === 0 || j === 0 || i === w - 1 || j === h - 1) ? edge : fill;
  }
}
