// Player account on this device: a claimed name and its recovery code. Progress (the save) is copied
// to the cloud after every change, so typing the code on another device brings everything along.
import { loadSave, writeSave, setSaveHook } from './data.js';

const KEY = 'scrapline_account';
export function getAccount() { try { const a = JSON.parse(localStorage.getItem(KEY) || 'null'); return a && a.name && a.code ? a : null; } catch (e) { return null; } }
function setAccount(a) { try { if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
export const formatCode = (c) => String(c || '').replace(/(.{4})(?=.)/g, '$1-');

async function api(body) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch('/api/account', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Accounts are unavailable right now.');
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Timed out. Check your connection.');
    throw e;
  } finally { clearTimeout(t); }
}

// Claim a name: uploads this device's progress and keeps the code here.
export async function claim(name) {
  const save = loadSave();
  const res = await api({ action: 'claim', name, save });
  setAccount({ name: res.name, code: res.code, syncedAt: res.updatedAt });
  if (save.updatedAt !== res.updatedAt) { save.updatedAt = res.updatedAt; writeSave(save, true); }
  return res;
}

// Sign in with a code. keep: 'cloud' replaces this device's progress with the account's,
// 'device' keeps this device's progress and uploads it to the account.
export async function lookup(code) { return api({ action: 'signin', code }); }
export async function signIn(code, keep = 'cloud') {
  const res = await api({ action: 'signin', code });
  const acct = { name: res.name, code: code.toUpperCase().replace(/[^A-Z0-9]/g, '') };
  setAccount(acct);
  if (keep === 'cloud' && res.save) { writeSave({ ...res.save, updatedAt: res.updatedAt }, true); }
  else await pushNow(true);
  return res;
}
export function signOut() { setAccount(null); }

// ---------- sync ----------
let timer = null, pushing = false;
export function status() { return { pending: !!timer || pushing, error: lastError }; }
let lastError = '';
async function pushNow(force = false) {
  const a = getAccount(); if (!a) return;
  clearTimeout(timer); timer = null; pushing = true;
  try {
    const save = loadSave();
    const res = await api({ action: 'save', code: a.code, save, updatedAt: force ? Date.now() : save.updatedAt || Date.now() });
    if (res.newer && res.save) writeSave({ ...res.save, updatedAt: res.updatedAt }, true); // another device played more recently
    lastError = '';
  } catch (e) { lastError = e.message; }
  finally { pushing = false; }
}
// every local save schedules an upload a moment later (batches several changes into one)
setSaveHook(() => { if (!getAccount()) return; clearTimeout(timer); timer = setTimeout(() => pushNow(), 1500); });

// On start-up: if the cloud has newer progress (played on another device), use it here.
export async function pullOnStart() {
  const a = getAccount(); if (!a) return false;
  try {
    const res = await api({ action: 'load', code: a.code });
    const local = loadSave();
    if (res.save && (res.updatedAt || 0) > (local.updatedAt || 0)) { writeSave({ ...res.save, updatedAt: res.updatedAt }, true); return true; }
    if ((local.updatedAt || 0) > (res.updatedAt || 0)) pushNow();
  } catch (e) { lastError = e.message; }
  return false;
}
