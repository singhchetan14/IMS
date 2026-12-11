import type { SessionUser } from '@ims/shared';

/**
 * The signed-in user's profile (name, shop, roles) is remembered so the till still opens
 * when the server cannot be reached. It holds no token or password: the session itself stays
 * in HttpOnly cookies, and the server checks it again on every request.
 */
const KEY = 'ims.lastUser';

export function rememberUser(user: SessionUser | null): void {
  try {
    if (user) localStorage.setItem(KEY, JSON.stringify(user));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be disabled (private mode); the app still works online.
  }
}

export function rememberedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const u = JSON.parse(raw) as Partial<SessionUser>;
    if (typeof u.id === 'string' && typeof u.tenantId === 'string' && Array.isArray(u.roles)) {
      return u as SessionUser;
    }
  } catch {
    // Ignore corrupt data.
  }
  return null;
}
