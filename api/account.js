// Scrapline player accounts (Vercel Function). See _accounts.js for how they are stored.
//   POST /api/account {action:'claim', name, save?}      -> {name, code}   (code is shown to the player once)
//   POST /api/account {action:'signin', code}             -> {name, save, updatedAt}
//   POST /api/account {action:'load', code}               -> {name, save, updatedAt}
//   POST /api/account {action:'save', code, save, updatedAt} -> {ok, updatedAt}
import { tidyName, isNameAllowed } from '../src/shared/names.js';
import { claimName, accountForCode, loadCloudSave, storeCloudSave, normCode, validCode, ownerOf } from './_accounts.js';

const MAX_SAVE = 64 * 1024;
const fails = new Map(); // wrong-code attempts per IP (per function instance)
const claims = new Map(); // name claims per IP
const json = (data, status = 200) => {
  if (status >= 400) console.warn('account rejected', status, data.error); // reason only, never a code
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
};
const limited = (map, ip, max, windowMs) => {
  const now = Date.now(), list = (map.get(ip) || []).filter(t => now - t < windowMs);
  map.set(ip, list); if (map.size > 5000) map.clear();
  return list.length >= max;
};
const hit = (map, ip) => map.set(ip, [...(map.get(ip) || []), Date.now()]);

export default {
  async fetch(request) {
    try {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
      const text = await request.text();
      if (text.length > MAX_SAVE + 2000) return json({ error: 'Save is too large.' }, 413);
      let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'Bad JSON' }, 400); }
      const saveOk = (s) => s && typeof s === 'object' && !Array.isArray(s) && JSON.stringify(s).length <= MAX_SAVE;

      if (body.action === 'claim') {
        if (limited(claims, ip, 5, 3600000)) return json({ error: 'Too many new names from here. Try again later.' }, 429);
        const name = tidyName(body.name);
        if (!name || name.length < 2) return json({ error: 'Names need at least 2 characters.' }, 400);
        if (!isNameAllowed(name)) return json({ error: 'Please pick a different name.' }, 400);
        if (await ownerOf(name)) return json({ error: 'That name is already taken. Pick another one.' }, 409);
        let code;
        try { code = await claimName(name); } catch (e) { if (e.exists) return json({ error: 'That name is already taken. Pick another one.' }, 409); throw e; }
        hit(claims, ip);
        const updatedAt = Date.now();
        if (saveOk(body.save)) await storeCloudSave(code, body.save, updatedAt);
        console.log('account claimed');
        return json({ name, code, updatedAt });
      }

      // everything else needs a valid code
      if (limited(fails, ip, 10, 600000)) return json({ error: 'Too many wrong codes. Wait 10 minutes and try again.' }, 429);
      const code = normCode(body.code);
      const acct = validCode(code) ? await accountForCode(code) : null;
      if (!acct) { hit(fails, ip); return json({ error: 'That code doesn\'t match any player. Check it and try again.' }, 404); }

      if (body.action === 'signin' || body.action === 'load') {
        const cloud = await loadCloudSave(code);
        return json({ name: acct.name, save: cloud?.save || null, updatedAt: cloud?.updatedAt || 0 });
      }
      if (body.action === 'save') {
        if (!saveOk(body.save)) return json({ error: 'Save is too large.' }, 413);
        const updatedAt = Number(body.updatedAt) > 0 ? Math.min(Number(body.updatedAt), Date.now() + 60000) : Date.now();
        const cloud = await loadCloudSave(code);
        if (cloud && cloud.updatedAt > updatedAt) return json({ ok: false, newer: true, save: cloud.save, updatedAt: cloud.updatedAt }); // another device saved later
        await storeCloudSave(code, body.save, updatedAt);
        return json({ ok: true, updatedAt });
      }
      return json({ error: 'Unknown action' }, 400);
    } catch (e) {
      console.error('account error', e);
      return json({ error: 'Accounts are unavailable right now.' }, 503);
    }
  },
};
