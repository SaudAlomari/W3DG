// The menus, drawn into the game's own 320x240 frame over a dimmed picture
// of the courtyard:
//
//   checking     on start: is the login saved in this browser still good?
//   offline      the server can't be reached: RETRY
//   login        email or username + password, LOG IN / CREATE AN ACCOUNT
//   register     email, username, password, confirm password
//   admin        admin only: ADMIN CONTROLS > USERS
//   users        PENDING SIGNUPS, REGISTERED USERS
//   ulist        one of those lists (8 a page)
//   uuser        one user: APPROVE / REJECT (pending), FREEZE / UNFREEZE,
//                DELETE USER (the server refuses these on admins)
//   udelete      "are you sure?"
//   worlds       your worlds (the ones you own and the ones you're
//                invited into) and ADD WORLD (2 of your own at most)
//   wname        typing a new world's name
//   name         typing your character's name (for the world picked)
//   look         what the new character looks like (skin, hair, beard...),
//                beside a preview of them standing in the courtyard
//   world        one world: its name and id, PLAY, INVITE USER, MEMBERS,
//                DELETE WORLD (owner) / JOIN WORLD, LEAVE WORLD (others)
//   winvite      typing the username to invite
//   members      who's in the world (the owner can remove them)
//   mremove      "remove them?"
//   wdelete      "delete the world?" / "leave the world?"
//   waiting      going into a world: finding whoever runs it, connecting
//   pause        in game: RESUME, INVITE USER (owner), PLAYERS, SETTINGS,
//                SAVE GAME, QUIT TO WORLDS
//   settings     show touch controls, where the right-hand touch buttons sit
//                (see settings.js; the touch controls show behind it while
//                it's open, so you can see the change)
//   players      who else is in the world right now, and who's running it
//   cmd          admin only (COMMAND BLOCK in the pause menu): type a command
//                (help() lists them; main.js runs them) and see what it said
//   notice       a message and OK (kicked, declined, connection lost)
//
// Works the same with the mouse (point and click, or tap on a phone), the
// keyboard (arrows / WASD, Enter, Esc) and a gamepad (D-pad or left stick,
// A to pick, B to go back). Picking a text box (click, tap, A) brings up
// the game's own keyboard (keyboard.js); a real keyboard also types
// straight into the box picked, but only what's on the game's keyboard.

import { seedFromId } from './terrain.js';
import { text, textWidth, rgb } from './font.js';
import { Keyboard, KEYBOARD_CHARS, KEYBOARD_TOP } from './keyboard.js';
import { OPTIONS, defaultAppearance, randomAppearance, optionName } from './appearance.js';
import { settings, set as setSetting, DEFAULTS, MARGIN_MAX, MARGIN_STEP } from './settings.js';
import * as auth from './account.js';
import * as worlds from './worlds.js';
import { MAX_OWNED, NAME_MAX, WORLD_NAME_MAX, ago, playTimeText } from './worlds.js';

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

const INVITE_MAX = 16;
const CMD_LINES = 12;  // lines of the command block's output kept

// What each kind of box takes: allow(ch, typed so far) gives back what goes
// in (lower-cased, say) or null to refuse it. `letters` is how the game's
// keyboard shows (and types) letters: 'lower', 'upper' or 'any' (SHIFT).
const only = (re, f = (c) => c) => (ch) => (re.test(ch) ? f(ch) : null);
const lower = (re) => only(re, (c) => c.toLowerCase());
const ALLOW = {
  secret: (ch) => (ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126 ? ch : null),
  email: lower(/^[A-Za-z0-9@._+-]$/),
  user: lower(/^[A-Za-z0-9_-]$/),
  cmd: lower(/^[A-Za-z0-9()_ ,+;-]$/),
  // Names: capitals, digits, - and ', and single spaces between words.
  name: (ch, v = '') => {
    if (ch === ' ') return v && !v.endsWith(' ') ? ' ' : null;
    return /^[A-Za-z0-9'-]$/.test(ch) ? ch.toUpperCase() : null;
  },
};

// The text boxes: on the login / register pages, the command block, and
// the name / world name / invite pages (those type into this.field).
const FIELDS = {
  login: { label: 'EMAIL OR USERNAME', max: 100, allow: ALLOW.email, letters: 'lower' },
  password: { label: 'PASSWORD', max: auth.PASSWORD_MAX, secret: true, allow: ALLOW.secret, letters: 'any' },
  email: { label: 'EMAIL', max: 100, allow: ALLOW.email, letters: 'lower' },
  username: { label: 'USERNAME', max: 16, allow: ALLOW.user, letters: 'lower' },
  rpass: { label: 'PASSWORD', max: auth.PASSWORD_MAX, secret: true, allow: ALLOW.secret, letters: 'any' },
  rpass2: { label: 'CONFIRM PASSWORD', max: auth.PASSWORD_MAX, secret: true, allow: ALLOW.secret, letters: 'any' },
  cmd: { label: 'COMMAND', max: 40, allow: ALLOW.cmd, letters: 'lower', okLabel: 'RUN' },
  name: { label: 'NAME', max: NAME_MAX, allow: ALLOW.name, letters: 'upper', page: true },
  wname: { label: 'WORLD NAME', max: WORLD_NAME_MAX, allow: ALLOW.name, letters: 'upper', page: true },
  winvite: { label: 'USERNAME', max: INVITE_MAX, allow: ALLOW.user, letters: 'lower', page: true, okLabel: 'INVITE' },
};
const NAME_PAGES = ['name', 'wname', 'winvite'];
const BOX_CHARS = 37; // characters that fit in a box
const LIST_PAGE = 8;  // users shown a page

// Gamepad (standard mapping).
const PAD = { A: 0, B: 1, X: 2, SELECT: 8, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const REPEAT_DELAY = 0.38, REPEAT_RATE = 0.11;
// The look page's preview: radians turned per canvas pixel dragged, and per
// second with the right stick pushed all the way.
const DRAG_START = 4, DRAG_TURN = 0.025, STICK_TURN = 3;

export class Menu {
  // hooks: play(world, char), cancelJoin(), resume(), saveGame() -> Promise<bool>,
  // quit(), toTitle(), world(), hostName(), players(), isGuest(), touchShown(),
  // enterStatus(), enterSeconds()
  constructor(canvas, hooks) {
    this.canvas = canvas;
    this.hooks = hooks;
    this.active = false;
    this.page = null;      // name of the page showing
    this.worldList = null; // the worlds page's list (null: loading)
    this.world = null;     // the world picked (a summary from the list)
    this.wd = null;        // its details (null: loading)
    this.focus = 0;        // index into items
    this.items = [];
    this.field = '';       // text being typed (name / code pages)
    this.note = '';        // a line of feedback ("SAVED", errors)
    this.noteTime = 0;
    this.time = 0;
    this.padHeld = new Set();
    this.repeat = { dir: null, t: 0 };

    this.form = { login: '', password: '', email: '', username: '', rpass: '', rpass2: '', cmd: '' };
    this.cmdOut = [];      // the command block's output
    this.kb = new Keyboard(); // the game's own keyboard
    this.busy = false;     // waiting for the server
    this.userLists = {};   // admin: { pending: [...], registered: [...] }
    this.listKind = 'pending';
    this.listPage = 0;
    this.lookYaw = 0;      // the look page's preview: turned by hand, not on its own
    this.drag = null;      // a pointer turning it: { id, x, y, moved }
    this.skipClick = false;
    canvas.addEventListener('pointerdown', (e) => {
      // The look page: a drag (left mouse button or a finger) turns the
      // preview. It only counts as a drag once it has moved a little, so a
      // plain tap or click still picks the row under it.
      this.drag = null;
      this.skipClick = false;
      if (this.active && this.page === 'look' && !document.pointerLockElement && (e.pointerType !== 'mouse' || e.button === 0)) {
        this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId || this.page !== 'look') return;
      const r = canvas.getBoundingClientRect();
      const dx = (e.clientX - d.x) / r.width * W, dy = (e.clientY - d.y) / r.height * H;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_START) return;
        d.moved = true;
        try { canvas.setPointerCapture(e.pointerId); } catch {}
      }
      this.lookYaw += dx * DRAG_TURN;
      d.x = e.clientX; d.y = e.clientY;
    });
    const endDrag = (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      // A drag that turned the preview isn't a click on whatever row it
      // ended over.
      if (d.moved) this.skipClick = true;
      this.drag = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    document.addEventListener('paste', (e) => {
      if (!this.active || !this.typing) return;
      e.preventDefault();
      for (const ch of e.clipboardData?.getData('text') ?? '') this.typeChar(ch);
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!this.active || document.pointerLockElement || this.drag?.moved) return;
      const [x, y] = this.framePoint(e);
      if (this.kb.contains(x, y)) { this.kb.hover(x, y); return; }
      const i = this.itemAt(e);
      if (i >= 0 && !this.items[i].disabled) this.focus = i;
    });
    canvas.addEventListener('click', (e) => {
      if (!this.active || document.pointerLockElement) return;
      if (this.skipClick) { this.skipClick = false; return; }
      // The keyboard first: a key, or (anywhere else) closing it.
      const [x, y] = this.framePoint(e);
      if (this.kb.click(x, y)) return;
      this.kb.hide();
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
    if (page !== this.page) { this.note = ''; this.kb.hide(); }
    this.page = page;
    if (NAME_PAGES.includes(page) && !keepField) this.field = '';
    if (page === 'worlds') this.loadWorlds();
    if (page === 'world' && !keepField) this.loadWorld();
    this.build();
    if (!keepFocus) this.focus = this.items.findIndex((it) => !it.disabled);
    if (document.pointerLockElement) document.exitPointerLock();
    // A page that's only for typing a name: the keyboard comes straight up.
    if (NAME_PAGES.includes(page)) this.openKeyboard(page);
  }

  close() {
    this.active = false;
    this.page = null;
    this.kb.hide();
  }

  // --- Accounts --------------------------------------------------------------

  // On start: straight to the worlds if this browser is still logged
  // in, else the login page.
  async start() {
    this.open('checking');
    const r = await auth.resume();
    if (r === 'ok') this.open('worlds');
    else if (r === 'none') this.open('login');
    else { this.open('offline'); this.say(r); }
  }

  formField() {
    const f = this.items[this.focus]?.field;
    return f && !FIELDS[f].page ? f : null;
  }

  async submitAuth() {
    if (this.busy) return;
    const f = this.form;
    let err = null;
    if (this.page === 'login') {
      if (!f.login.trim() || !f.password) return this.say('TYPE YOUR EMAIL OR USERNAME AND PASSWORD');
      this.busy = true;
      this.say('LOGGING IN...');
      err = await auth.login(f.login.trim(), f.password);
    } else {
      if (!auth.EMAIL.test(f.email.trim())) return this.say('THAT EMAIL DOES NOT LOOK RIGHT');
      if (!auth.USERNAME.test(f.username)) return this.say('USERNAME: 3-16 LETTERS, DIGITS, - OR _');
      if (f.rpass.length < auth.PASSWORD_MIN) return this.say(`PASSWORD: AT LEAST ${auth.PASSWORD_MIN} CHARACTERS`);
      if (f.rpass !== f.rpass2) return this.say("THE PASSWORDS DON'T MATCH");
      this.busy = true;
      this.say('CREATING YOUR ACCOUNT...');
      err = await auth.register(f.email.trim(), f.username, f.rpass);
    }
    this.busy = false;
    if (err?.pending) {
      // Made, but an admin has to approve it before it can log in.
      const name = f.username;
      this.form = { login: name, password: '', email: '', username: '', rpass: '', rpass2: '', cmd: '' };
      this.open('login');
      this.say('ACCOUNT MADE: AN ADMIN MUST APPROVE IT FIRST');
      return;
    }
    if (err) return this.say(err);
    this.form = { login: '', password: '', email: '', username: '', rpass: '', rpass2: '', cmd: '' };
    this.cmdOut = [];      // the command block's output
    this.open('worlds');
    this.say(`WELCOME, ${auth.account.username}`);
  }

  // --- Worlds ----------------------------------------------------------------

  async loadWorlds() {
    this.worldList = null;
    const r = await worlds.listWorlds();
    if (this.page !== 'worlds') return;
    if (r.error) { this.worldList = []; this.say(r.error); if (r.status === 401) this.open('login'); return; }
    this.worldList = r.worlds;
  }

  get ownedCount() { return (this.worldList ?? []).filter((w) => w.role === 'owner').length; }

  async loadWorld() {
    this.wd = null;
    const id = this.world.id;
    const r = await worlds.getWorld(id);
    if (this.world?.id !== id) return;
    if (r.error) { this.open('worlds'); this.say(r.error); return; }
    this.wd = r.world;
  }

  // A server call from a button: one at a time, with a line while it runs.
  async busyCall(msg, fn) {
    if (this.busy) return null;
    this.busy = true;
    this.say(msg);
    try { return await fn(); } finally { this.busy = false; }
  }

  async addWorld(name) {
    const r = await this.busyCall('MAKING YOUR WORLD...', () => worlds.createWorld(name));
    if (!r) return;
    if (r.error) return this.say(r.error);
    // Straight on to making your character for it.
    this.world = r.world;
    this.wd = null;
    this.field = '';
    this.open('name');
    this.say(`${r.world.name} IS MADE - NOW YOUR CHARACTER`);
  }

  // The look is picked: make the character (in plain peasant clothes), in
  // the world. Your own new world: on to its page. Someone else's: in you go.
  async create() {
    const world = this.world;
    const r = await this.busyCall('MAKING YOUR CHARACTER...', () => worlds.createCharacter(world.id, this.newName, { ...this.look }));
    if (!r) return;
    if (r.error) return this.say(r.error);
    this.look = null;
    this.newName = '';
    if (world.role === 'owner') { this.open('world'); this.say(`${r.char.name} IS READY`); return; }
    world.role = 'member';
    this.hooks.play(world, r.char);
  }

  async sendInvite(name) {
    const r = await this.busyCall('INVITING...', () => worlds.invite(this.world.id, name));
    if (!r) return;
    if (r.error) return this.say(r.error);
    this.field = '';
    this.say(`${r.invited} IS INVITED TO ${this.world.name}`);
  }

  async removeMember() {
    const u = this.member;
    const r = await this.busyCall('...', () => worlds.removeMember(this.world.id, u));
    if (!r) return;
    if (r.error) return this.say(r.error);
    this.open('members');
    this.loadWorld();
    this.say(`${u} IS OUT OF ${this.world.name}`);
  }

  // Owner: delete the world. Anyone else: leave it (or turn the invite down).
  async dropWorld() {
    const w = this.world, owner = w.role === 'owner';
    const r = await this.busyCall('...', () => (owner ? worlds.deleteWorld(w.id) : worlds.leaveWorld(w.id)));
    if (!r) return;
    if (r.error) return this.say(r.error);
    this.world = null;
    this.open('worlds');
    this.say(owner ? `${w.name} WAS DELETED` : `YOU LEFT ${w.name}`);
  }

  // --- Admin: users ---------------------------------------------------------

  async loadUsers() {
    this.loadingUsers = true;
    const [p, r] = await Promise.all([auth.adminUsers('pending'), auth.adminUsers('registered')]);
    this.loadingUsers = false;
    const err = p.error ?? r.error;
    if (err) { this.say(err); return; }
    this.userLists = { pending: p.users, registered: r.users };
  }

  openList(kind) {
    this.listKind = kind;
    this.listPage = 0;
    this.open('ulist');
  }

  async userAction(action, done) {
    if (this.busy) return;
    this.busy = true;
    this.say('...');
    const r = await auth.adminAction(action, this.user.username);
    this.busy = false;
    if (r.error) { this.say(r.error); return; }
    if (r.user) this.user = r.user;
    await this.loadUsers();
    // Gone from this list (approved, rejected, deleted): back to the list.
    if (!(this.userLists[this.listKind] ?? []).some((u) => u.username === this.user.username)) this.open('ulist');
    else this.open('uuser');
    this.say(done);
  }

  async logout() {
    await auth.logout();
    this.open('login');
  }

  // Enter in a box: on to the next box, or send the form from the last one.
  next() {
    const fields = this.items.filter((it) => it.field);
    const i = fields.indexOf(this.items[this.focus]);
    if (i >= 0 && i < fields.length - 1) this.focus = this.items.indexOf(fields[i + 1]);
    else if (this.page === 'cmd') this.runCommand();
    else this.submitAuth();
  }

  // The command block: run what's typed (main.js knows the commands).
  async runCommand() {
    const line = this.form.cmd.trim();
    if (!line) return;
    this.form.cmd = '';
    this.cmdOut.push(`> ${line}`);
    const said = await this.hooks.command?.(line);
    for (const l of [].concat(said ?? [])) this.cmdOut.push(l);
    this.cmdOut = this.cmdOut.slice(-CMD_LINES);
  }

  // --- The game's keyboard --------------------------------------------------

  // What typing goes into: a box (FIELDS key), as the keyboard wants it.
  target(f) {
    const def = FIELDS[f];
    const onPage = def.page;
    return {
      label: def.label, max: def.max, secret: def.secret, letters: def.letters, okLabel: def.okLabel,
      allow: def.allow,
      get: () => (onPage ? this.field : this.form[f]),
      set: (v) => { if (onPage) this.field = v; else this.form[f] = v; },
      ok: () => this.keyboardOk(f),
    };
  }

  openKeyboard(f) {
    this.kb.show(this.target(f));
    const i = this.items.findIndex((it) => it.field === f);
    if (i >= 0) this.focus = i;
  }

  // OK on the game's keyboard.
  keyboardOk(f) {
    if (this.busy) return;
    if (f === 'cmd') { this.runCommand(); return; }       // stays up for the next one
    if (FIELDS[f].page) { this.submit(); return; }        // the page moves on (or says why not)
    // Login / register: on to the next box, or send the form from the last.
    const fields = this.items.filter((it) => it.field).map((it) => it.field);
    const i = fields.indexOf(f);
    if (i >= 0 && i < fields.length - 1) this.openKeyboard(fields[i + 1]);
    else { this.kb.hide(); this.submitAuth(); }
  }

  // The box typing goes into without the game's keyboard up (a real
  // keyboard): the one picked, or the name page's.
  typingField() {
    return this.formField() ?? (NAME_PAGES.includes(this.page) ? this.page : null);
  }

  // A character from a real keyboard (or pasted): only what's on the
  // game's keyboard, and what the box takes.
  typeChar(ch) {
    if (this.kb.open) { this.kb.type(ch); return; }
    const f = this.typingField();
    if (!f || !KEYBOARD_CHARS.has(ch)) return;
    const t = this.target(f), v = t.get();
    if (v.length >= t.max) return;
    const c = t.allow(ch, v);
    if (c != null) t.set(v + c);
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
    const fields = (keys, y, gap = 24) => {
      for (const k of keys) {
        items.push({ x: 40, y, w: 240, h: 13, field: k, label: FIELDS[k].label });
        y += gap;
      }
      return y;
    };
    switch (this.page) {
      case 'login': {
        const y = fields(['login', 'password'], 70);
        list([
          { label: this.busy ? 'LOGGING IN...' : 'LOG IN', disabled: this.busy, act: () => this.submitAuth() },
          { label: 'CREATE AN ACCOUNT', disabled: this.busy, act: () => this.open('register') },
        ], y + 2, 160);
        break;
      }
      case 'register': {
        const y = fields(['email', 'username', 'rpass', 'rpass2'], 54);
        list([
          { label: this.busy ? 'CREATING...' : 'CREATE ACCOUNT', disabled: this.busy, act: () => this.submitAuth() },
          { label: 'BACK TO LOG IN', disabled: this.busy, act: () => this.back() },
        ], y + 2, 160);
        break;
      }
      case 'offline':
        list([{ label: 'TRY AGAIN', act: () => this.start() }], 130);
        break;
      case 'admin':
        list([
          { label: 'USERS', act: () => { this.open('users'); this.loadUsers(); } },
          { label: 'BACK', act: () => this.back() },
        ], 100);
        break;
      case 'users': {
        const n = (k) => (this.userLists[k] ? ` (${this.userLists[k].length})` : '');
        list([
          { label: `PENDING SIGNUPS${n('pending')}`, act: () => this.openList('pending') },
          { label: `REGISTERED USERS${n('registered')}`, act: () => this.openList('registered') },
          { label: 'BACK', act: () => this.back() },
        ], 96);
        break;
      }
      case 'ulist': {
        const all = this.userLists[this.listKind] ?? [];
        const pages = Math.max(1, Math.ceil(all.length / LIST_PAGE));
        this.listPage = Math.min(this.listPage, pages - 1);
        const shown = all.slice(this.listPage * LIST_PAGE, (this.listPage + 1) * LIST_PAGE);
        list(shown.map((u) => ({
          label: u.username, detail: u.role === 'admin' ? 'ADMIN' : u.status === 'frozen' ? 'FROZEN' : u.status === 'pending' ? ago(u.created) : '',
          act: () => { this.user = u; this.open('uuser'); },
        })), 50, 220, 12, 2);
        let y = 50 + Math.max(1, shown.length) * 14 + 6;
        if (pages > 1) {
          items.push({ x: 50, y, w: 107, h: 13, label: '< PREV', disabled: this.listPage === 0, act: () => { this.listPage--; } });
          items.push({ x: 163, y, w: 107, h: 13, label: 'NEXT >', disabled: this.listPage >= pages - 1, act: () => { this.listPage++; } });
          y += 16;
        }
        list([{ label: 'BACK', act: () => this.back() }], y, 220, 13);
        break;
      }
      case 'uuser': {
        const u = this.user, busy = this.busy;
        const acts = [];
        if (u.role === 'admin' || u.username === auth.account.username) { /* no actions */ }
        else if (u.status === 'pending') {
          acts.push({ label: 'APPROVE', disabled: busy, act: () => this.userAction('approve', `${u.username} CAN NOW LOG IN`) });
          acts.push({ label: 'REJECT', disabled: busy, act: () => this.userAction('reject', `${u.username}'S SIGNUP WAS REJECTED`) });
        } else {
          if (u.status === 'frozen') acts.push({ label: 'UNFREEZE', disabled: busy, act: () => this.userAction('unfreeze', `${u.username} IS UNFROZEN`) });
          else acts.push({ label: 'BAN / FREEZE', disabled: busy, act: () => this.userAction('freeze', `${u.username} IS FROZEN AND LOGGED OUT`) });
          acts.push({ label: 'DELETE USER', disabled: busy, act: () => this.open('udelete') });
        }
        acts.push({ label: 'BACK', act: () => this.back() });
        list(acts, 110);
        break;
      }
      case 'udelete':
        list([
          { label: 'NO, KEEP', act: () => this.back() },
          { label: 'YES, DELETE', disabled: this.busy, act: () => this.userAction('delete', `${this.user.username} WAS DELETED`) },
        ], 120);
        break;
      case 'worlds': {
        const all = this.worldList ?? [];
        list(all.map((w) => ({
          label: w.name,
          detail: w.role === 'invited' ? `INVITED BY ${w.by}` : `${w.role === 'owner' ? 'YOURS' : w.owner}${w.char ? ` - ${w.char.name}` : ''}`,
          act: () => { this.world = w; this.open('world'); },
        })), 62, 240, 12, 2);
        const full = this.ownedCount >= MAX_OWNED;
        const y = 62 + all.length * 14 + (all.length ? 6 : 0);
        list([{ label: '+ ADD WORLD', disabled: full || !this.worldList, act: () => this.open('wname') }], y, 240, 13);
        // A row of two under it: ADMIN CONTROLS (admins) and LOG OUT.
        const admin = auth.account.role === 'admin';
        if (admin) items.push({ x: 40, y: y + 16, w: 117, h: 13, label: 'ADMIN CONTROLS', act: () => this.open('admin') });
        items.push({ x: admin ? 163 : 40, y: y + 16, w: admin ? 117 : 240, h: 13, label: 'LOG OUT', act: () => this.logout() });
        if (full && !this.note) this.note = `YOU OWN ${MAX_OWNED} WORLDS: THE MOST YOU CAN MAKE`;
        break;
      }
      case 'world': {
        const w = this.world, d = this.wd, busy = this.busy;
        if (!d) { list([{ label: 'BACK', act: () => this.back() }], 150); break; }
        const owner = w.role === 'owner', acts = [];
        if (d.me) acts.push({ label: d.me.state ? 'CONTINUE' : 'PLAY', act: () => this.hooks.play(w, d.me) });
        else acts.push({ label: owner ? 'MAKE YOUR CHARACTER' : 'JOIN WORLD', act: () => this.open('name') });
        if (owner) {
          acts.push({ label: 'INVITE USER', act: () => this.open('winvite') });
          acts.push({ label: `MEMBERS (${d.members.length - 1})`, disabled: d.members.length < 2, act: () => this.open('members') });
          acts.push({ label: 'DELETE WORLD', disabled: busy, act: () => this.open('wdelete') });
        } else {
          acts.push({ label: w.role === 'invited' ? 'TURN DOWN THE INVITE' : 'LEAVE WORLD', disabled: busy, act: () => this.open('wdelete') });
        }
        acts.push({ label: 'BACK', act: () => this.back() });
        list(acts, 104, 200, 13, 3);
        break;
      }
      case 'members': {
        const ms = (this.wd?.members ?? []).filter((m) => !m.owner);
        list(ms.map((m) => ({
          label: m.username, detail: m.char ?? 'INVITED',
          act: () => { this.member = m.username; this.open('mremove'); },
        })), 62, 220, 12, 2);
        list([{ label: 'BACK', act: () => this.back() }], 62 + Math.max(1, ms.length) * 14 + 6, 220, 13);
        break;
      }
      case 'mremove':
        list([
          { label: 'NO, KEEP', act: () => this.back() },
          { label: 'YES, REMOVE', disabled: this.busy, act: () => this.removeMember() },
        ], 120);
        break;
      case 'wdelete':
        list([
          { label: 'NO, KEEP', act: () => this.back() },
          { label: this.world.role === 'owner' ? 'YES, DELETE' : 'YES, LEAVE', disabled: this.busy, act: () => this.dropWorld() },
        ], 120);
        break;
      case 'pause': {
        const owner = this.hooks.world()?.owner === auth.account.username;
        list([
          { label: 'RESUME', act: () => this.hooks.resume() },
          ...(owner ? [{ label: 'INVITE USER', act: () => this.open('winvite') }] : []),
          ...(auth.account.role === 'admin' ? [{ label: 'COMMAND BLOCK', act: () => this.open('cmd') }] : []),
          { label: `PLAYERS (${this.hooks.players().length + 1})`, act: () => this.open('players') },
          { label: 'SETTINGS', act: () => this.open('settings') },
          { label: 'SAVE GAME', disabled: this.busy, act: () => this.saveNow() },
          { label: 'QUIT TO WORLDS', act: () => this.hooks.quit() },
        ], 86);
        break;
      }
      case 'settings': {
        // Rows with values: LEFT / RIGHT (or tapping the left or right part)
        // changes them; A / Enter / a tap steps forward.
        const touch = this.hooks.touchShown();
        const toggle = () => setSetting({ touch: !touch });
        const margin = (key) => (d) => setSetting({ [key]: (settings[key] + d * MARGIN_STEP + MARGIN_MAX + MARGIN_STEP) % (MARGIN_MAX + MARGIN_STEP) });
        const right = margin('right'), bottom = margin('bottom');
        const vol = (d) => setSetting({ sound: (settings.sound + d * 10 + 110) % 110 });
        list([
          { label: 'SHOW TOUCH CONTROLS', check: touch, change: toggle, act: toggle },
          { label: 'BUTTONS FROM RIGHT', detail: `< ${settings.right} >`, change: right, act: () => right(1) },
          { label: 'BUTTONS FROM BOTTOM', detail: `< ${settings.bottom} >`, change: bottom, act: () => bottom(1) },
          { label: 'SOUND VOLUME', detail: `< ${settings.sound} >`, change: vol, act: () => vol(1) },
          { label: 'RESET', act: () => setSetting({ ...DEFAULTS }) },
          { label: 'BACK', act: () => this.back() },
        ], 70, 220, 13);
        break;
      }
      case 'cmd': {
        fields(['cmd'], 40);
        const bw = 72, gap = 12, x0 = (W - (3 * bw + 2 * gap)) / 2;
        [['RUN', () => this.runCommand()], ['HELP', () => { this.form.cmd = 'help()'; this.runCommand(); }], ['BACK', () => this.back()]]
          .forEach(([label, act], i) => items.push({ label, x: x0 + i * (bw + gap), y: 60, w: bw, h: 13, act }));
        break;
      }
      case 'players': {
        const names = this.hooks.players();
        list(names.map((n) => ({ label: n, disabled: true })), 62, 220, 12, 2);
        list([{ label: 'BACK', act: () => this.back() }], 62 + names.length * 14 + 6, 220, 13);
        break;
      }
      case 'waiting':
        list([{ label: 'CANCEL', act: () => this.back() }], 130);
        break;
      case 'notice':
        list([
          ...(this.noticeRetry ? [{ label: 'RETRY', act: () => this.noticeRetry() }] : []),
          { label: this.noticeRetry ? 'BACK TO THE TITLE' : 'OK', act: () => this.hooks.toTitle() },
        ], 130);
        break;
      case 'look': {
        // One row per option: LEFT / RIGHT (or clicking the < or > half)
        // steps through its values; A / Enter / a click steps forward.
        // A woman has no BEARD row (and no beard).
        const x = 6, w = 172;
        const rows = OPTIONS.filter((o) => !(o.key === 'beard' && this.look.sex === 1));
        rows.forEach((o, i) => {
          const change = (d) => {
            this.look[o.key] = (this.look[o.key] + d + o.values.length) % o.values.length;
            if (o.key === 'sex') { this.look.beard = 0; if (this.look.sex === 1 && this.look.hair === 0) this.look.hair = 1; }
          };
          items.push({ x, y: 34 + i * 13, w, h: 11, label: o.label, detail: `< ${optionName(this.look, o)} >`, change, act: () => change(1) });
        });
        const y = 34 + rows.length * 13 + 4;
        [['RANDOM', () => { this.look = randomAppearance(); }],
          [this.busy ? 'MAKING...' : 'CREATE CHARACTER', () => this.create()],
          ['BACK', () => this.back()]]
          .forEach(([label, act], i) => items.push({ x, y: y + i * 15, w, h: 13, label, act }));
        break;
      }
      case 'winvite':
      case 'wname':
      case 'name': {
        // The box (picking it brings the keyboard back up), OK and BACK.
        items.push({ ...this.fieldBox(), field: this.page, label: FIELDS[this.page].label, nameBox: true });
        const bw = 90, gap = 10, x0 = (W - (2 * bw + gap)) / 2;
        [[this.page === 'winvite' ? 'INVITE' : 'OK', () => this.submit()], ['BACK', () => this.back()]]
          .forEach(([label, act], i) => items.push({ label, x: x0 + i * (bw + gap), y: 82, w: bw, h: 13, act }));
        break;
      }
    }
    this.items = items;
  }

  back() {
    switch (this.page) {
      case 'register': if (!this.busy) this.open('login'); break;
      case 'admin': this.open('worlds'); break;
      case 'users': this.open('admin'); break;
      case 'ulist': this.open('users'); break;
      case 'uuser': this.open('ulist'); break;
      case 'udelete': this.open('uuser'); break;
      case 'wname': this.open('worlds'); break;
      case 'world': this.world = null; this.open('worlds'); break;
      case 'name': this.open('world'); break;
      case 'look': this.field = this.newName; this.open('name', { keepField: true }); break;
      case 'winvite': this.open(this.hooks.world() ? 'pause' : 'world', { keepField: true }); break;
      case 'members': case 'wdelete': this.open('world', { keepField: true }); break;
      case 'mremove': this.open('members'); break;
      case 'waiting': this.hooks.cancelJoin(); this.open('world'); break;
      case 'pause': this.hooks.resume(); break;
      case 'players': case 'settings': case 'cmd': this.open('pause'); break;
      case 'notice': this.hooks.toTitle(); break;
    }
  }

  // --- Text entry ------------------------------------------------------------

  get typing() { return !!this.typingField(); }

  erase() {
    const f = this.typingField();
    if (!f) return;
    const t = this.target(f);
    t.set(t.get().slice(0, -1));
  }

  submit() {
    if (this.formField()) { this.next(); return; }
    const v = this.field.trim();
    if (this.busy) return;
    if (this.page === 'wname') {
      if (!v) return this.say('NAME YOUR WORLD FIRST');
      this.addWorld(v);
    } else if (this.page === 'name') {
      if (!v) return this.say('TYPE A NAME FIRST');
      // Next: what they look like (a fresh look each time a name is picked).
      if (this.newName !== v || !this.look) this.look = defaultAppearance();
      this.newName = v;
      this.lookYaw = 0;   // facing the camera again
      this.open('look');
    } else if (this.page === 'winvite') {
      if (!auth.USERNAME.test(v.toLowerCase())) return this.say('TYPE THEIR USERNAME (3-16 LETTERS, DIGITS, - OR _)');
      this.sendInvite(v.toLowerCase());
    }
  }

  async saveNow() {
    const ok = await this.busyCall('SAVING...', () => this.hooks.saveGame());
    if (ok != null) this.say(ok ? 'SAVED' : "COULDN'T SAVE: CHECK YOUR CONNECTION");
  }

  // A message page, e.g. after being kicked (main.js calls this).
  // retry: if given, a RETRY button that calls it.
  notice(title, msg, retry = null) {
    this.noticeTitle = title;
    this.noticeRetry = retry;
    this.open('notice');
    this.say(msg);
  }

  say(msg) { this.note = msg; this.noteTime = 0; }

  // --- Input -----------------------------------------------------------------

  activate() {
    const it = this.items[this.focus];
    if (!it || it.disabled) return;
    if (it.field) { this.openKeyboard(it.field); return; } // a box: up comes the keyboard
    it.act();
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
    if (this.kb.open) {
      if (this.kb.onKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    let handled = true;
    const k = e.code;
    const form = !!this.formField();
    if (this.typing && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) this.typeChar(e.key);
    else if (k === 'Tab' && (this.page === 'login' || this.page === 'register')) this.move(0, e.shiftKey ? -1 : 1);
    else if (k === 'ArrowUp' || (!this.typing && k === 'KeyW')) this.move(0, -1);
    else if (k === 'ArrowDown' || (!this.typing && k === 'KeyS')) this.move(0, 1);
    else if (k === 'ArrowLeft' || (!this.typing && k === 'KeyA')) this.move(-1, 0);
    else if (k === 'ArrowRight' || (!this.typing && k === 'KeyD')) this.move(1, 0);
    else if (k === 'Enter' || k === 'NumpadEnter') { if (this.typing) this.submit(); else this.activate(); }
    else if (form && k === 'Backspace') this.erase();
    else if (k === 'Backspace' && (this.page === 'login' || this.page === 'register')) this.back();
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

  framePoint(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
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

  // Buttons already held when the menu opens (e.g. the Select that opened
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
    // The right stick turns the look page's preview.
    if (this.page === 'look') {
      const rx = this.pad()?.axes[2] ?? 0;
      if (Math.abs(rx) > 0.2) this.lookYaw += Math.sign(rx) * (Math.abs(rx) - 0.2) / 0.8 * STICK_TURN * dt;
    }
    this.kb.update(dt);
    const kb = this.kb.open;
    if (kb) this.kb.pad(pressed, (i) => now.has(i), dt);
    else if (pressed(PAD.A)) this.activate();
    else if (pressed(PAD.B)) this.back();
    else if (pressed(PAD.X) && this.typing) this.erase();
    // Select opened the pause menu, so it closes it too (Start is the game
    // menu's button, and does nothing here).
    else if (pressed(PAD.SELECT) && this.page === 'pause') this.hooks.resume();
    else if (pressed(PAD.START) && this.page !== 'pause') {
      if (this.page === 'login' || this.page === 'register') this.submitAuth();
      else if (this.typing) this.submit();
      else this.activate();
    }
    // Directions repeat while held.
    const dirs = [[PAD.UP, 0, -1], [PAD.DOWN, 0, 1], [PAD.LEFT, -1, 0], [PAD.RIGHT, 1, 0]];
    const held = dirs.find(([b]) => now.has(b));
    if (!held) { this.repeat.dir = null; return; }
    const move = (dx, dy) => (this.kb.open ? this.kb.move(dx, dy) : this.move(dx, dy));
    if (this.repeat.dir !== held[0]) {
      this.repeat = { dir: held[0], t: REPEAT_DELAY };
      move(held[1], held[2]);
    } else if ((this.repeat.t -= dt) <= 0) {
      this.repeat.t = REPEAT_RATE;
      move(held[1], held[2]);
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
      case 'checking':
        text(renderer, 'W3DG', W / 2, 60, 4, C.title, { align: 'center' });
        head('CHECKING YOUR LOGIN' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), 110);
        break;
      case 'offline':
        text(renderer, 'W3DG', W / 2, 40, 4, C.title, { align: 'center' });
        head("CAN'T REACH THE GAME SERVER", 96);
        break;
      case 'login':
        text(renderer, 'W3DG', W / 2, 14, 4, C.title, { align: 'center' });
        head('LOG IN', 48);
        break;
      case 'register':
        text(renderer, 'CREATE ACCOUNT', W / 2, 12, 2, C.hi, { align: 'center' });
        head('NO EMAIL CHECK YET - JUST REMEMBER YOUR PASSWORD', 30);
        break;
      case 'admin':
        text(renderer, 'ADMIN CONTROLS', W / 2, 54, 2, C.hi, { align: 'center' });
        break;
      case 'users':
        text(renderer, 'USERS', W / 2, 50, 2, C.hi, { align: 'center' });
        if (this.loadingUsers) head('LOADING' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), 74);
        break;
      case 'ulist': {
        const all = this.userLists[this.listKind] ?? [];
        text(renderer, this.listKind === 'pending' ? 'PENDING SIGNUPS' : 'REGISTERED USERS', W / 2, 14, 2, C.hi, { align: 'center' });
        const pages = Math.ceil(all.length / LIST_PAGE);
        head(pages > 1 ? `PAGE ${this.listPage + 1} OF ${pages}` : `${all.length} USER${all.length === 1 ? '' : 'S'}`, 34);
        if (!all.length) text(renderer, this.listKind === 'pending' ? 'NOBODY IS WAITING' : 'NO USERS', W / 2, 54, 1, C.dim, { align: 'center' });
        break;
      }
      case 'uuser': {
        const u = this.user;
        text(renderer, u.username, W / 2, 30, 2, C.hi, { align: 'center' });
        text(renderer, u.email, W / 2, 52, 1, C.text, { align: 'center' });
        const status = u.role === 'admin' ? 'ADMIN' : u.status === 'pending' ? 'WAITING FOR APPROVAL' : u.status === 'frozen' ? 'FROZEN: CAN NOT LOG IN' : 'ACTIVE';
        head(status, 68);
        text(renderer, `SIGNED UP ${ago(u.created)}`, W / 2, 82, 1, C.dim, { align: 'center' });
        if (u.role === 'admin' || u.username === auth.account.username) text(renderer, 'NO ACTIONS FOR ADMIN ACCOUNTS', W / 2, 96, 1, C.dim, { align: 'center' });
        break;
      }
      case 'udelete':
        text(renderer, `DELETE ${this.user.username}?`, W / 2, 72, 2, C.title, { align: 'center' });
        head('THEIR ACCOUNT IS GONE FOR GOOD', 96);
        break;
      case 'worlds':
        text(renderer, 'W3DG', W / 2, 14, 4, C.title, { align: 'center' });
        head('CHOOSE A WORLD', 48);
        if (!this.worldList) text(renderer, 'LOADING' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), W / 2, 62, 1, C.dim, { align: 'center' });
        break;
      case 'world': {
        const w = this.world, d = this.wd;
        text(renderer, w.name, W / 2, 26, 2, C.hi, { align: 'center' });
        text(renderer, `WORLD ID: ${w.id.toUpperCase()}  SEED: ${w.seed ?? seedFromId(w.id)}`, W / 2, 46, 1, C.head, { align: 'center' });
        text(renderer, w.role === 'owner' ? 'YOUR WORLD' : `${w.owner}'S WORLD`, W / 2, 58, 1, C.text, { align: 'center' });
        if (!d) { text(renderer, 'LOADING' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), W / 2, 76, 1, C.dim, { align: 'center' }); break; }
        if (d.me) {
          const st = d.me.state;
          text(renderer, `YOUR CHARACTER: ${d.me.name}`, W / 2, 72, 1, C.text, { align: 'center' });
          text(renderer, st ? `LAST PLAYED ${ago(d.me.played)} - ${playTimeText(d.me.playTime)} PLAYED` : 'NOT PLAYED YET', W / 2, 84, 1, C.dim, { align: 'center' });
        } else {
          text(renderer, w.role === 'owner' ? 'YOU HAVE NO CHARACTER HERE YET' : `${w.by ?? w.owner} INVITED YOU: MAKE A CHARACTER TO JOIN`, W / 2, 76, 1, C.dim, { align: 'center' });
        }
        break;
      }
      case 'wname':
        text(renderer, 'ADD WORLD', W / 2, 14, 2, C.hi, { align: 'center' });
        head('NAME YOUR WORLD', 36);
        break;
      case 'winvite':
        text(renderer, 'INVITE USER', W / 2, 14, 2, C.hi, { align: 'center' });
        head(`THEIR USERNAME - TO PLAY IN ${(this.hooks.world() ?? this.world)?.name ?? ''}`, 36);
        break;
      case 'members':
        text(renderer, 'MEMBERS', W / 2, 20, 2, C.hi, { align: 'center' });
        head('PICK SOMEONE TO REMOVE THEM', 42);
        break;
      case 'mremove':
        text(renderer, `REMOVE ${this.member}?`, W / 2, 72, 2, C.title, { align: 'center' });
        head('THEIR CHARACTER IN THIS WORLD IS DELETED', 96);
        break;
      case 'wdelete':
        if (this.world.role === 'owner') {
          text(renderer, `DELETE ${this.world.name}?`, W / 2, 72, 2, C.title, { align: 'center' });
          head("EVERYONE'S CHARACTERS IN IT GO TOO", 96);
        } else {
          text(renderer, `LEAVE ${this.world.name}?`, W / 2, 72, 2, C.title, { align: 'center' });
          head('YOUR CHARACTER IN IT IS DELETED', 96);
        }
        break;
      case 'pause':
        text(renderer, 'PAUSED', W / 2, 46, 3, C.hi, { align: 'center' });
        // Others still playing: the world goes on, and you're standing in it.
        if (this.hooks.players().length) {
          const all = this.hooks.worldPaused();
          text(renderer, all ? 'EVERYONE IS PAUSED: THE WORLD HAS STOPPED' : 'OTHERS ARE STILL PLAYING: YOU CAN BE ATTACKED',
            W / 2, 72, 1, all ? C.head : this.time * 2 & 1 ? C.title : C.note, { align: 'center' });
        }
        break;
      case 'cmd':
        text(renderer, 'COMMAND BLOCK', W / 2, 12, 2, C.hi, { align: 'center' });
        // With the keyboard up, only the last few lines fit above it.
        (this.kb.open ? this.cmdOut.slice(-4) : this.cmdOut)
          .forEach((l, i) => text(renderer, l.slice(0, 50), 14, 82 + i * 10, 1, l.startsWith('>') ? C.head : C.text));
        if (!this.cmdOut.length) text(renderer, 'TYPE HELP() TO SEE THE COMMANDS', W / 2, 82, 1, C.dim, { align: 'center' });
        break;
      case 'settings':
        text(renderer, 'SETTINGS', W / 2, 36, 2, C.hi, { align: 'center' });
        head('MARGINS ARE SCREEN PIXELS', 56);
        break;
      case 'waiting':
        text(renderer, this.world?.name ?? '', W / 2, 66, 2, C.hi, { align: 'center' });
        head('GOING IN' + '...'.slice(0, 1 + (this.time * 2 % 3 | 0)), 90);
        {
          // What it's doing, and for how long (it gives up by itself, see main.js).
          const st = this.hooks.enterStatus(), t = this.hooks.enterSeconds();
          if (st || t >= 3) text(renderer, `${st}${st && t >= 3 ? ' - ' : ''}${t >= 3 ? `${t}S` : ''}`, W / 2, 104, 1, C.dim, { align: 'center' });
        }
        break;
      case 'players': {
        text(renderer, 'PLAYERS', W / 2, 20, 2, C.hi, { align: 'center' });
        const h = this.hooks.hostName();
        head(h === auth.account.username ? 'YOU ARE RUNNING THE WORLD' : `${h} IS RUNNING THE WORLD`, 42);
        text(renderer, `AND YOU${this.hooks.players().length ? ':' : ', ON YOUR OWN'}`, W / 2, 52, 1, C.dim, { align: 'center' });
        break;
      }
      case 'notice':
        text(renderer, this.noticeTitle ?? '', W / 2, 80, 2, C.hi, { align: 'center' });
        break;
      case 'look':
        text(renderer, this.newName, 92, 6, 2, C.hi, { align: 'center' });
        text(renderer, 'CHOOSE HOW THEY LOOK', 92, 24, 1, C.head, { align: 'center' });
        break;
      case 'name':
        text(renderer, 'NEW CHARACTER', W / 2, 14, 2, C.hi, { align: 'center' });
        head(`NAME YOUR CHARACTER IN ${this.world?.name ?? ''}`, 36);
        break;
    }
    if (['worlds', 'world', 'wname', 'name'].includes(this.page)) {
      if (auth.account.username) {
        text(renderer, auth.account.username, 4, 4, 1, C.dim);
        if (auth.account.role === 'admin') text(renderer, 'ADMIN', 4 + textWidth(auth.account.username + ' '), 4, 1, C.head);
      }
    }
    this.items.forEach((it, i) => this.drawItem(renderer, it, i === this.focus));
    if (this.page === 'look') {
      text(renderer, 'STARTS WITH A SHORTSWORD', 92, 213, 1, C.dim, { align: 'center' });
      text(renderer, 'DRAG OR R-STICK: TURN', 252, 213, 1, C.dim, { align: 'center' });
    }
    const kb = this.kb.open;
    // The keyboard covers the bottom: the note goes just above it.
    if (kb) this.kb.draw(renderer, { pad: !!this.pad() });
    if (this.note) {
      const y = kb ? KEYBOARD_TOP - 10 : 206, x = this.page === 'look' ? 92 : W / 2;
      if (kb) { const w = textWidth(this.note) + 8; rect(renderer, x - w / 2, y - 2, w, 11, C.box, C.box); }
      text(renderer, this.note, x, y, 1, this.noteTime < 0.25 && (this.noteTime * 16 & 1) ? C.hi : C.note, { align: 'center' });
    }
    if (!kb) text(renderer, this.hint(), W / 2, 226, 1, C.dim, { align: 'center' });
  }

  // What a form box shows: stars for a password, and the end of anything
  // too long to fit.
  boxText(f, room = BOX_CHARS) {
    const v = FIELDS[f].secret ? '*'.repeat(this.form[f].length) : this.form[f];
    return v.length > room ? v.slice(v.length - room) : v;
  }

  // The name pages' box: big letters for short names.
  fieldBox() {
    const max = FIELDS[this.page].max;
    const scale = max > 16 ? 1 : 2, w = Math.min(300, Math.max(160, textWidth('M'.repeat(max), scale) + 12)), h = 7 * scale + 8;
    return { x: (W - w) / 2, y: 54, w, h, scale };
  }

  drawField(renderer, sel) {
    const { x, y, w, h, scale } = this.fieldBox();
    rect(renderer, x, y, w, h, C.box, sel ? C.selEdge : C.boxEdge);
    const len = this.field.length;
    const shown = this.field + (this.time * 2.5 & 1 && len < FIELDS[this.page].max ? '_' : ' ');
    text(renderer, shown, x + 6, y + 4, scale, C.hi);
    if (sel) text(renderer, '>', x - 8, y + h / 2 - 3, 1, C.selEdge);
  }

  drawItem(renderer, it, sel) {
    const col = it.disabled ? C.off : sel ? C.hi : C.text;
    if (it.nameBox) { this.drawField(renderer, sel); return; }
    if (it.field) {
      // A form box: its name above, what's typed inside.
      text(renderer, it.label, it.x, it.y - 9, 1, sel ? C.head : C.dim);
      rect(renderer, it.x, it.y, it.w, it.h, C.box, sel ? C.selEdge : C.boxEdge);
      const cursor = sel && !this.busy && this.time * 2.5 & 1 ? '_' : '';
      text(renderer, this.boxText(it.field) + cursor, it.x + 5, it.y + 3, 1, C.hi);
      if (sel) text(renderer, '>', it.x - 8, it.y + 3, 1, C.selEdge);
      return;
    }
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
    if (this.page === 'login' || this.page === 'register') return 'PICK A BOX (CLICK, TAP, A) TO TYPE  ENTER: NEXT';
    if (this.page === 'cmd') return 'PICK THE BOX TO TYPE  ENTER: RUN  ESC/B: BACK';
    if (this.page === 'checking') return '';
    if (NAME_PAGES.includes(this.page)) return 'PICK THE BOX TO TYPE  ENTER/START: OK  ESC/B: BACK';
    if (this.page === 'look' || this.page === 'settings') return 'ARROWS/D-PAD: CHOOSE, CHANGE  A: PICK  B: BACK';
    if (this.page === 'worlds') return 'ARROWS/D-PAD: CHOOSE  ENTER/A: PICK';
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
