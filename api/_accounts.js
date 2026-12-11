// Player accounts (no email, no password). Claiming a name creates a secret recovery code
// of three random 4-letter words (shown as BOLT-RUST-NEON, about a billion possible codes). The code is the only key: the game keeps it on the
// device, and typing it on another device signs in there. Only a SHA-256 hash of the code is stored.
//   accounts/names/<NAME>.json   {name, codeHash, created}    who owns a leaderboard name
//   accounts/codes/<hash>.json   {name, created}              sign in with a code
//   accounts/saves/<hash>.json   {save, updatedAt}            cloud save
// Staging and previews use their own folder (accounts-preview/...), like the leaderboard.
// (Files starting with _ in /api are helpers, not endpoints.)
import { get, put, del, BlobNotFoundError } from '@vercel/blob';
import { createHash, randomInt } from 'node:crypto';

const ENV = process.env.VERCEL_ENV || 'development';
const ROOT = ENV === 'production' ? 'accounts' : `accounts-${ENV}`;
const USE_BLOB = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const memory = globalThis.__scraplineAccounts || (globalThis.__scraplineAccounts = new Map()); // local dev fallback

import { WORDS } from './_words.js';
export const newCode = () => Array.from({ length: 3 }, () => WORDS[randomInt(WORDS.length)]).join('');
export const normCode = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const formatCode = (c) => c.replace(/(.{4})(?=.)/g, '$1-');
export const validCode = (c) => /^[A-Z0-9]{12}$/.test(c); // typed with or without dashes/spaces, any case
export const hashCode = (c) => createHash('sha256').update('scrapline:' + c).digest('hex');
const nameKey = (name) => encodeURIComponent(name.toUpperCase());

const p = (kind, id) => `${ROOT}/${kind}/${id}.json`;
export async function readJson(path) {
  if (!USE_BLOB) { const v = memory.get(path); return v ? JSON.parse(v) : null; }
  try {
    const r = await get(path, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text() || 'null');
  } catch (e) { if (e instanceof BlobNotFoundError) return null; throw e; }
}
// create=true fails if the file already exists (used so two players can't claim one name at once)
export async function writeJson(path, data, create = false) {
  const body = JSON.stringify(data);
  if (!USE_BLOB) { if (create && memory.has(path)) { const e = new Error('exists'); e.exists = true; throw e; } memory.set(path, body); return; }
  try {
    await put(path, body, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: !create, cacheControlMaxAge: 60 });
  } catch (e) {
    if (create && /already exists|exists/i.test(String(e.message))) { const x = new Error('exists'); x.exists = true; throw x; }
    throw e;
  }
}

export const ownerOf = (name) => readJson(p('names', nameKey(name)));          // -> {name, codeHash} | null
export const accountForCode = (code) => readJson(p('codes', hashCode(code)));  // -> {name} | null
export const loadCloudSave = (code) => readJson(p('saves', hashCode(code)));
export const storeCloudSave = (code, save, updatedAt) => writeJson(p('saves', hashCode(code)), { save, updatedAt });

export async function claimName(name) {
  let code = newCode();
  for (let i = 0; i < 5 && await readJson(p('codes', hashCode(code))); i++) code = newCode(); // already in use: draw again
  const codeHash = hashCode(code), created = Date.now();
  await writeJson(p('names', nameKey(name)), { name, codeHash, created }, true); // throws {exists} if taken
  await writeJson(p('codes', codeHash), { name, created }, true);
  return code;
}

// For the leaderboard: may this request use this name?
// Unclaimed names are open to anyone; a claimed name needs its owner's code.
export async function nameCheck(name, code) {
  const owner = await ownerOf(name);
  if (!owner) return { ok: true, claimed: false };
  const c = normCode(code);
  return { ok: validCode(c) && hashCode(c) === owner.codeHash, claimed: true };
}

async function removeJson(path) {
  if (!USE_BLOB) { memory.delete(path); return; }
  await del(path);
}

// Support tool: give a claimed name a brand-new code (e.g. moving an old-style code to words).
// The cloud save moves to the new code and the old code stops working. Returns the new code.
export async function rekeyName(name) {
  const owner = await ownerOf(name);
  if (!owner) return null;
  let code = newCode();
  for (let i = 0; i < 5 && await readJson(p('codes', hashCode(code))); i++) code = newCode();
  const h = hashCode(code), old = owner.codeHash;
  const save = await readJson(p('saves', old));
  if (save) await writeJson(p('saves', h), save);
  await writeJson(p('codes', h), { name: owner.name, created: owner.created }, true);
  await writeJson(p('names', nameKey(owner.name)), { ...owner, codeHash: h, rekeyed: Date.now() });
  await removeJson(p('codes', old));
  if (save) await removeJson(p('saves', old));
  return { name: owner.name, code, movedSave: !!save };
}
