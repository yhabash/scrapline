// Account: claim a name (get a recovery code), or type a code to sign in on this device.
// No email or password. The code is the key to the account, so players are told to write it down.
import Phaser from 'phaser';
import { H, centerLayout, txt, panel, Button, FocusNav, COL, fmt } from '../ui.js';
import { loadSave } from '../data.js';
import { tidyName, isNameAllowed, NAME_MAX } from '../shared/names.js';
import { getAccount, claim, lookup, signIn, signOut, formatCode, status } from '../account.js';
import { drawRooftop, transitionTo } from './rooftop.js';
import { playMusic, sfx } from '../audio.js';

const W = 480; // laid out at 480 wide, centred with centerLayout()

function makeInput(placeholder, max, filter) {
  const el = document.createElement('input');
  el.type = 'text'; el.maxLength = max; el.autocomplete = 'off'; el.spellcheck = false;
  el.setAttribute('autocapitalize', 'characters'); el.placeholder = placeholder;
  Object.assign(el.style, {
    width: '150px', height: '16px', boxSizing: 'border-box', padding: '1px 4px', font: '8px Silkscreen, monospace',
    color: '#ffffff', background: '#0b0614', border: '1px solid #3df5ff', outline: 'none', textTransform: 'uppercase', letterSpacing: '1px',
  });
  el.addEventListener('input', () => { const v = filter(el.value); if (v !== el.value) el.value = v; });
  el.addEventListener('keydown', (e) => e.stopPropagation());
  return el;
}

export default class Account extends Phaser.Scene {
  constructor() { super('Account'); }
  init(data) { this.justClaimed = data?.justClaimed || null; this.choice = data?.choice || null; }

  create() {
    centerLayout(this);
    this._leaving = false; this.busy = false; this.doms = []; this.armedOut = false;
    this.input.keyboard.clearCaptures();
    drawRooftop(this, { dim: 0.55 });
    playMusic('menu');
    panel(this, 16, 14, W - 32, H - 28, { border: COL.cyan });
    txt(this, 28, 24, 'ACCOUNT', { head: true, color: '#3df5ff' });
    this.nav = new FocusNav(this, () => this.back());
    this.msg = txt(this, 28, 206, '', { color: '#ff3d8b', wrap: 420 });
    this.events.once('shutdown', () => this.doms.forEach(d => d.destroy()));
    const acct = getAccount();
    if (this.justClaimed) this.showCode(this.justClaimed);
    else if (this.choice) this.showChoice(this.choice);
    else if (acct) this.signedIn(acct);
    else this.guest();
    this.cameras.main.fadeIn(250);
  }
  dom(x, y, el) { const d = this.add.dom(x, y, el).setOrigin(0, 0); this.doms.push(d); return d; }
  say(t, col = '#ff3d8b') { this.msg.setText(t).setColor(col); }
  back() { transitionTo(this, 'Menu'); }

  // ---------------- guest: claim a name, or sign in with a code
  guest() {
    txt(this, 28, 40, 'Playing as a guest. Claim a name to protect it on the leaderboard and to', { color: '#8a84ad' });
    txt(this, 28, 51, 'carry your progress to other devices. No email or password needed.', { color: '#8a84ad' });

    txt(this, 28, 74, 'NEW PLAYER', { color: '#ffb03d' });
    const nameEl = makeInput('YOUR NAME', NAME_MAX, v => v.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ').slice(0, NAME_MAX));
    try { nameEl.value = localStorage.getItem('scrapline_name') || ''; } catch (e) { /* ignore */ }
    nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) this.doClaim(nameEl); });
    this.dom(28, 88, nameEl);
    const claimBtn = new Button(this, 186, 88, 110, 16, 'CLAIM NAME', () => this.doClaim(nameEl), { nav: this.nav, color: COL.lime });
    txt(this, 28, 108, 'Your progress on this device comes with you.', { color: '#575177' });

    txt(this, 28, 132, 'ALREADY HAVE A CODE?', { color: '#ffb03d' });
    const codeEl = makeInput('WORD-WORD-WORD', 14, v => {
      const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      return raw.replace(/(.{4})(?=.)/g, '$1-');
    });
    codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) this.doLookup(codeEl); });
    this.dom(28, 146, codeEl);
    const signBtn = new Button(this, 186, 146, 110, 16, 'SIGN IN', () => this.doLookup(codeEl), { nav: this.nav, color: COL.cyan });
    txt(this, 28, 166, 'Type the three words you got when you claimed your name.', { color: '#575177' });

    const back = new Button(this, 28, H - 42, 70, 20, '< BACK', () => this.back(), { nav: this.nav, color: COL.m4 });
    this.nav.set([claimBtn, signBtn, back]);
  }
  async doClaim(el) {
    if (this.busy) return;
    const name = tidyName(el.value);
    if (name.length < 2) return this.say('Names need at least 2 characters.');
    if (!isNameAllowed(name)) return this.say('Please pick a different name.');
    this.busy = true; this.say('Claiming ' + name + '...', '#c9c5e3');
    try {
      const res = await claim(name);
      try { localStorage.setItem('scrapline_name', res.name); } catch (e) { /* ignore */ }
      sfx('victory');
      this.scene.restart({ justClaimed: res });
    } catch (e) { sfx('uiDenied'); this.say(e.message); this.busy = false; }
  }
  async doLookup(el) {
    if (this.busy) return;
    const code = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 12) return this.say('Codes are three 4-letter words, like BOLT-RUST-NEON.');
    this.busy = true; this.say('Checking code...', '#c9c5e3');
    try {
      const res = await lookup(code);
      const local = loadSave();
      const localHas = local.stats.runs > 0 || local.bounty > 0;
      if (res.save && localHas) { this.scene.restart({ choice: { code, name: res.name, cloud: res.save, local } }); return; }
      await signIn(code, res.save ? 'cloud' : 'device');
      try { localStorage.setItem('scrapline_name', res.name); } catch (e) { /* ignore */ }
      sfx('victory'); this.scene.restart({});
    } catch (e) { sfx('uiDenied'); this.say(e.message); this.busy = false; }
  }

  // ---------------- just claimed: show the code once, big
  showCode(res) {
    txt(this, W / 2, 44, 'NAME CLAIMED: ' + res.name, { center: true, color: '#9dff3d' });
    txt(this, W / 2, 64, 'YOUR RECOVERY CODE', { center: true, color: '#ffb03d' });
    const g = this.add.graphics(); g.lineStyle(1, 0xffb03d, 0.8).strokeRect(W / 2 - 110, 78, 220, 34); g.fillStyle(0x0b0614, 0.9).fillRect(W / 2 - 109, 79, 218, 32);
    txt(this, W / 2, 88, formatCode(res.code), { head: true, center: true, color: '#ffffff' });
    txt(this, W / 2, 122, 'Write it down or take a screenshot. It is the only way to sign in on', { center: true, color: '#c9c5e3' });
    txt(this, W / 2, 133, 'another device, or to get your account back if this browser is cleared.', { center: true, color: '#c9c5e3' });
    txt(this, W / 2, 144, 'Keep it private: anyone with the code can use your name.', { center: true, color: '#ff3d8b' });
    const copy = new Button(this, W / 2 - 112, 164, 108, 18, 'COPY CODE', () => this.copy(res.code), { nav: this.nav, color: COL.amber });
    const done = new Button(this, W / 2 + 4, 164, 108, 18, 'I SAVED IT', () => this.scene.restart({}), { nav: this.nav, color: COL.lime });
    this.nav.set([copy, done], 0);
  }
  async copy(code) {
    try { await navigator.clipboard.writeText(formatCode(code)); this.say('Copied.', '#9dff3d'); }
    catch (e) { this.say('Could not copy here. Write the code down instead.'); }
  }

  // ---------------- signing in on a device that already has progress
  showChoice(c) {
    const sum = (s) => fmt(s.bounty) + ' bounty, ' + (s.weapons?.length || 1) + ' weapons, ' + Object.keys(s.achievements || {}).length + ' achievements, best ' + fmt(s.stats?.bestScore || 0);
    txt(this, 28, 42, 'SIGNING IN AS ' + c.name, { color: '#9dff3d' });
    txt(this, 28, 58, 'This device already has progress. Which do you want to keep?', { color: '#c9c5e3' });
    txt(this, 28, 80, 'ACCOUNT', { color: '#3df5ff' }); txt(this, 28, 92, sum(c.cloud), { color: '#c9c5e3' });
    txt(this, 28, 112, 'THIS DEVICE', { color: '#ffb03d' }); txt(this, 28, 124, sum(c.local), { color: '#c9c5e3' });
    txt(this, 28, 146, 'The other one is replaced. This can\'t be undone.', { color: '#ff3d8b' });
    const go = async (keep) => {
      if (this.busy) return; this.busy = true; this.say('Signing in...', '#c9c5e3');
      try { await signIn(c.code, keep); try { localStorage.setItem('scrapline_name', c.name); } catch (e) { /* ignore */ } sfx('victory'); this.scene.restart({}); }
      catch (e) { this.say(e.message); this.busy = false; }
    };
    const a = new Button(this, 28, 166, 140, 18, 'KEEP ACCOUNT\'S', () => go('cloud'), { nav: this.nav, color: COL.cyan });
    const b = new Button(this, 176, 166, 140, 18, 'KEEP THIS DEVICE\'S', () => go('device'), { nav: this.nav, color: COL.amber });
    const back = new Button(this, 28, H - 42, 70, 20, '< CANCEL', () => this.scene.restart({}), { nav: this.nav, color: COL.m4 });
    this.nav.set([a, b, back], 0);
  }

  // ---------------- signed in
  signedIn(acct) {
    txt(this, 28, 42, 'SIGNED IN AS', { color: '#8a84ad' });
    txt(this, 28, 54, acct.name, { head: true, color: '#9dff3d' });
    this.syncT = txt(this, 28, 78, '', { color: '#8a84ad' });
    const tick = () => { const s = status(); this.syncT.setText(s.error ? 'Cloud save: ' + s.error : s.pending ? 'Cloud save: saving...' : 'Cloud save: up to date'); this.syncT.setColor(s.error ? '#ff3d8b' : '#8a84ad'); };
    tick(); this.time.addEvent({ delay: 800, loop: true, callback: tick });
    txt(this, 28, 96, 'Your name is protected on the leaderboard, and your progress is saved to the', { color: '#c9c5e3' });
    txt(this, 28, 107, 'cloud. On another device, open ACCOUNT and sign in with your code.', { color: '#c9c5e3' });
    this.codeT = txt(this, 28, 128, 'CODE: ****-****-****', { color: '#ffb03d' });
    const show = new Button(this, 28, 144, 100, 16, 'SHOW CODE', () => {
      const on = this.codeT.text.includes('*');
      this.codeT.setText('CODE: ' + (on ? formatCode(acct.code) : '****-****-****')); show.setLabel(on ? 'HIDE CODE' : 'SHOW CODE');
    }, { nav: this.nav, color: COL.amber });
    const copy = new Button(this, 134, 144, 100, 16, 'COPY CODE', () => this.copy(acct.code), { nav: this.nav, color: COL.amber });
    const out = new Button(this, 240, 144, 100, 16, 'SIGN OUT', () => {
      if (!this.armedOut) { this.armedOut = true; this.say('Make sure you have your code, then press SIGN OUT again. Progress stays on this device.', '#ffb03d'); return; }
      signOut(); sfx('uiSelect'); this.scene.restart({});
    }, { nav: this.nav, color: COL.m4 });
    const back = new Button(this, 28, H - 42, 70, 20, '< BACK', () => this.back(), { nav: this.nav, color: COL.m4 });
    this.nav.set([show, copy, out, back], 3);
  }
}
