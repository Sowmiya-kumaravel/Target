import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'targets_session';
export const SESSION_DAYS = 30;

const digest = (value) => createHash('sha256').update(String(value)).digest();

// Sessions are signed with the app password, so changing APP_PASSWORD signs everyone out.
export function createAuth(password) {
  if (!password) return null;
  const sign = (value) => createHmac('sha256', password).update(`targets-session:${value}`).digest('base64url');
  return {
    checkPassword: (attempt) => typeof attempt === 'string' && timingSafeEqual(digest(attempt), digest(password)),
    issue(now) {
      const expires = now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000;
      return `${expires}.${sign(expires)}`;
    },
    isValid(token, now) {
      const [expires, signature] = String(token ?? '').split('.');
      if (!/^\d+$/.test(expires) || !signature || Number(expires) < now.getTime()) return false;
      return timingSafeEqual(digest(signature), digest(sign(expires)));
    },
  };
}

export function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}
