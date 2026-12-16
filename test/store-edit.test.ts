import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { EDIT_LINK_TTL_S, EDIT_SESSION_TTL_S, readEdit, signEdit } from '../src/web/editToken';

// Live editing on a store's own site: the admin's short link token and the site's edit session.
describe('store edit tokens', () => {
  const env = { ENCRYPTION_KEY: 'k'.repeat(32), TELEGRAM_WEBHOOK_SECRET: 's' } as unknown as Env;
  const grant = { a: 'admin-uuid', m: 'sy' };
  const now = 1_800_000_000_000;

  it('a link token opens an edit session only for its market, and only for two minutes', async () => {
    const link = await signEdit(env, 'link', grant, now);
    expect(await readEdit(env, 'link', link, now + 1000)).toEqual(grant);
    expect(await readEdit(env, 'link', link, now + (EDIT_LINK_TTL_S + 1) * 1000)).toBeNull();
  });

  it('a link is not a session and a session is not a link', async () => {
    const link = await signEdit(env, 'link', grant, now);
    const session = await signEdit(env, 'session', grant, now);
    expect(await readEdit(env, 'session', link, now)).toBeNull();
    expect(await readEdit(env, 'link', session, now)).toBeNull();
    expect(await readEdit(env, 'session', session, now + (EDIT_SESSION_TTL_S - 60) * 1000)).toEqual(grant);
    expect(await readEdit(env, 'session', session, now + (EDIT_SESSION_TTL_S + 1) * 1000)).toBeNull();
  });

  it('refuses a changed token, another key, and junk', async () => {
    const session = await signEdit(env, 'session', grant, now);
    const [payload, sig] = session.split('.');
    const other = btoa(JSON.stringify({ k: 'session', a: 'someone-else', m: 'sy', exp: now / 1000 + 999 })).replace(/=+$/, '');
    expect(await readEdit(env, 'session', `${other}.${sig}`, now)).toBeNull();
    expect(await readEdit({ ...env, ENCRYPTION_KEY: 'other' } as Env, 'session', `${payload}.${sig}`, now)).toBeNull();
    for (const junk of ['', 'abc', 'a.b', '.', `${payload}.`, 'x'.repeat(700)]) expect(await readEdit(env, 'session', junk, now)).toBeNull();
  });
});
