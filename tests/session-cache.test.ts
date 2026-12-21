import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistedCookieSession, SyncStatePersistence } from '@chrischall/mcp-utils/session';
import { PickUpPatrolAuth, UNUSABLE_SESSION_COOLDOWN_MS } from '../src/auth.js';
import { createSessionCache, type StoredPupSession } from '../src/session-cache.js';

const CREDS = { username: 'Parent@Example.com', password: 'correct horse' };

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pup-session-'));
  file = join(dir, 'session.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function signIn(n: number): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  headers.append('set-cookie', `ss-id=sid${n}; path=/`);
  return new Response(JSON.stringify({ BearerToken: null }), { headers });
}

function rejected(): Response {
  return new Response(
    JSON.stringify({ ResponseStatus: { ErrorCode: 'LOGIN-ERROR-INVALID', Message: 'Invalid password.' } }),
    { status: 400, headers: { 'content-type': 'application/json' } },
  );
}

/** A sign-in endpoint that counts its calls and mints `ss-id=sid<n>`. */
function service(answer: (n: number) => Response = signIn) {
  let n = 0;
  const fetchImpl = vi.fn().mockImplementation(async () => answer(++n));
  return { fetchImpl, logins: () => fetchImpl.mock.calls.length };
}

function cache(over: { password?: string; env?: Record<string, string> } = {}) {
  return createSessionCache({
    username: CREDS.username,
    password: over.password ?? CREDS.password,
    env: { PICKUPPATROL_SESSION_FILE: file, ...over.env },
  });
}

function auth(s: ReturnType<typeof service>, over: { password?: string; now?: () => number } = {}) {
  const password = over.password ?? CREDS.password;
  return new PickUpPatrolAuth({
    username: CREDS.username,
    password,
    fetchImpl: s.fetchImpl,
    persistence: cache({ password }),
    ...(over.now ? { now: over.now } : {}),
  });
}

const ok = () => new Response('{}', { status: 200 });
const unauthorized = () => new Response('', { status: 401 });

describe('the sign-in survives a restart', () => {
  it('a second instance reuses the saved session without signing in', async () => {
    const s = service();
    await auth(s).ensure();
    expect(s.logins()).toBe(1);

    // A restart: a fresh instance over the same file.
    const restarted = auth(s);
    const session = await restarted.ensure();
    expect(s.logins()).toBe(1);
    expect(session).toEqual({ bearerToken: null, refreshToken: null, cookieHeader: 'ss-id=sid1' });
    expect(restarted.isAuthenticated).toBe(true);
  });

  it('writes the file 0600 with neither the password nor the username', async () => {
    await auth(service()).ensure();
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain(CREDS.password);
    expect(raw).not.toContain(CREDS.username.toLowerCase());
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('signs in again when the restored session is refused, and saves the new one', async () => {
    const s = service();
    await auth(s).ensure();
    const call = vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok());
    const res = await auth(s).withAuth(call);
    expect(res.status).toBe(200);
    expect(s.logins()).toBe(2);
    expect(call.mock.calls.map(([sess]) => (sess as { cookieHeader: string }).cookieHeader)).toEqual([
      'ss-id=sid1',
      'ss-id=sid2',
    ]);
    // The replacement is what the next restart restores.
    expect((await auth(s).ensure()).cookieHeader).toBe('ss-id=sid2');
    expect(s.logins()).toBe(2);
  });

  it('keeps the double-401 latch and its cool-down for a restored session', async () => {
    const s = service();
    await auth(s).ensure();
    let now = 1_000;
    const a = auth(s, { now: () => now });
    const always401 = vi.fn().mockImplementation(async () => unauthorized());
    await expect(a.withAuth(always401)).rejects.toThrow(/rejected the session it just issued/);
    // Restored session refused, ONE fresh sign-in, refused too: latched.
    expect(s.logins()).toBe(2);
    await expect(a.ensure()).rejects.toThrow(/rejected the session it just issued/);
    expect(s.logins()).toBe(2);
    // Nothing usable is left on disk for a restart to pick up.
    expect(() => readFileSync(file, 'utf8')).toThrow();
    now += UNUSABLE_SESSION_COOLDOWN_MS;
    await a.ensure();
    expect(s.logins()).toBe(3);
  });

  it('never restores a session minted with a different password', async () => {
    const s = service();
    await auth(s).ensure();
    await auth(s, { password: 'another one' }).ensure();
    expect(s.logins()).toBe(2);
  });

  it('clears the file when the service rejects the credentials', async () => {
    await auth(service()).ensure();
    const bad = service(() => rejected());
    // A file this binding cannot load (another password) is still removed by a
    // judged rejection: the account's saved session is no good.
    const a = auth(bad, { password: 'another one' });
    await expect(a.ensure()).rejects.toThrow(/Invalid password/);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });

  it('keeps working when the file cannot be written or cleared', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken: SyncStatePersistence<PersistedCookieSession<StoredPupSession>> = {
      load: () => null,
      save: () => {
        throw new Error('read-only data dir');
      },
      clear: () => {
        throw new Error('read-only data dir');
      },
    };
    const s = service();
    const a = new PickUpPatrolAuth({ ...CREDS, fetchImpl: s.fetchImpl, persistence: broken });
    await expect(a.ensure()).resolves.toMatchObject({ cookieHeader: 'ss-id=sid1' });
    a.invalidate();
    await expect(a.ensure()).resolves.toMatchObject({ cookieHeader: 'ss-id=sid2' });
    expect(stderr.mock.calls.some(([line]) => /could not cache the session/.test(String(line)))).toBe(true);
    stderr.mockRestore();
  });

  it('is off with PICKUPPATROL_SESSION_CACHE=false, and without credentials', () => {
    expect(cache({ env: { PICKUPPATROL_SESSION_CACHE: 'false' } })).toBeNull();
    expect(createSessionCache({ username: CREDS.username, password: undefined, env: {} })).toBeNull();
  });

  it('reads the credentials from the environment when none are passed', () => {
    vi.stubEnv('PICKUPPATROL_USERNAME', CREDS.username);
    vi.stubEnv('PICKUPPATROL_PASSWORD', CREDS.password);
    vi.stubEnv('PICKUPPATROL_SESSION_FILE', file);
    const fromEnv = createSessionCache();
    expect(fromEnv).not.toBeNull();
    fromEnv!.save({ session: { bearerToken: 'jwt', cookieHeader: '' }, sessionAt: 1 });
    // Same binding: the explicit form reads what the env form wrote.
    expect(cache()!.load()).toEqual({ session: { bearerToken: 'jwt', cookieHeader: '' }, sessionAt: 1 });
  });

  it.each([
    ['not an object', 'x'],
    ['no login time', { session: { bearerToken: null, cookieHeader: 'a=b' } }],
    ['no session', { session: null, sessionAt: 1 }],
    ['a session that is not an object', { session: 'a=b', sessionAt: 1 }],
    ['no cookie header', { session: { bearerToken: 'jwt' }, sessionAt: 1 }],
    ['a token that is not a string', { session: { bearerToken: 7, cookieHeader: 'a=b' }, sessionAt: 1 }],
    ['neither a token nor a cookie', { session: { bearerToken: null, cookieHeader: '' }, sessionAt: 1 }],
  ])('refuses a stored record with %s', (_label, record) => {
    const c = cache()!;
    c.save(record as unknown as PersistedCookieSession<StoredPupSession>);
    expect(c.load()).toBeNull();
  });
});
