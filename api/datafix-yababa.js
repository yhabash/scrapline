// ONE-TIME data fix (staging only): give YABABA a three-word recovery code in place of the old one.
// Runs once; a second call is refused so the code can't be changed again by accident. Delete this file after use.
import { ownerOf, rekeyName, formatCode } from './_accounts.js';

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default {
  async fetch() {
    if (process.env.VERCEL_ENV === 'production') return json({ error: 'not here' }, 404);
    const owner = await ownerOf('YABABA');
    if (!owner) return json({ error: 'No account named YABABA in this environment.', env: process.env.VERCEL_ENV }, 404);
    if (owner.rekeyed) return json({ error: 'Already done.', at: new Date(owner.rekeyed).toISOString() }, 409);
    const r = await rekeyName('YABABA');
    return json({ name: r.name, code: formatCode(r.code), movedSave: r.movedSave });
  },
};
