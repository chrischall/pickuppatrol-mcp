import {
  createEnvSessionCache,
  credentialBinding,
  reportCacheWriteFailure as cacheWriteReporter,
  type PersistedCookieSession,
  type SyncStatePersistence,
} from '@chrischall/mcp-utils/session';
import { readEnvVar } from '@chrischall/mcp-utils';

/**
 * What goes on disk: the two things a request carries, the bearer token (when
 * the deployment issues one) and the session cookies. Never the login's refresh
 * token, which nothing reads.
 */
export interface StoredPupSession {
  bearerToken: string | null;
  cookieHeader: string;
}

/** Guard the stored envelope: a usable token or cookie, and a login time. */
function isStored(raw: unknown): raw is PersistedCookieSession<StoredPupSession> {
  if (raw === null || typeof raw !== 'object') return false;
  const r = raw as Partial<PersistedCookieSession<StoredPupSession>>;
  if (typeof r.sessionAt !== 'number') return false;
  const s = r.session as Partial<StoredPupSession> | undefined;
  if (s === null || typeof s !== 'object') return false;
  if (typeof s.cookieHeader !== 'string') return false;
  if (s.bearerToken !== null && typeof s.bearerToken !== 'string') return false;
  // The same rule the sign-in applies: no token and no cookie is no session.
  return s.cookieHeader !== '' || (s.bearerToken ?? '') !== '';
}

/** Options for {@link createSessionCache}. */
export interface SessionCacheOptions {
  /** The credentials actually in use; each falls back to its env var when omitted. */
  username?: string | null;
  password?: string | null;
  env?: NodeJS.ProcessEnv;
}

/**
 * The session cache, or `null` when it must not be used
 * (`PICKUPPATROL_SESSION_CACHE=false`, or no username and password to bind to).
 * The file is `PICKUPPATROL_SESSION_FILE`, else
 * `<MCP_DATA_DIR|HOME>/.pickuppatrol-mcp/session.json`, written 0600 in a 0700
 * directory.
 *
 * PickUp Patrol counts sign-ins against the account, and a server that restarts
 * often (an idle timeout, a scale-to-zero host) would otherwise post the
 * password on every start. With the cache, a restart reuses the saved session;
 * a refused one is caught by the 401 replay in `withAuth`, which drops the file
 * before the one fresh sign-in.
 *
 * The record is bound to the username (case-folded) and password that minted
 * it, so changing either discards it. Only a salted digest of that binding is
 * written, never the username or password. The session token and cookies ARE
 * on disk in plaintext; set `PICKUPPATROL_SESSION_CACHE=false` on a shared or
 * backed-up machine to keep the session in memory only.
 */
export function createSessionCache(
  opts: SessionCacheOptions = {},
): SyncStatePersistence<PersistedCookieSession<StoredPupSession>> | null {
  const env = opts.env ?? process.env;
  const username = opts.username ?? readEnvVar('PICKUPPATROL_USERNAME', { env });
  const password = opts.password ?? readEnvVar('PICKUPPATROL_PASSWORD', { env });
  return createEnvSessionCache<PersistedCookieSession<StoredPupSession>>({
    env,
    envPrefix: 'PICKUPPATROL',
    subdir: '.pickuppatrol-mcp',
    boundTo: credentialBinding('login', username, password),
    validate: (raw) => (isStored(raw) ? raw : null),
  });
}

/**
 * Report a cache write that failed. Not fatal: the session can be signed in
 * again from the credentials, so a lost write costs the next start a sign-in
 * rather than access. stderr only; stdout is the JSON-RPC channel.
 */
export const reportCacheWriteFailure = cacheWriteReporter('pickuppatrol-mcp', { consequence: 'sign in again' });
