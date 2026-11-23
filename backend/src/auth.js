import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const cookieName = 'studioradar_session';
const digest = value => createHash('sha256').update(String(value || '')).digest();
export function createAuth({ token, origins = [] }) {
  if (!token || token.length < 32) throw new Error('Задайте APP_ACCESS_TOKEN длиной не менее 32 символов в backend/.env');
  const matches = value => timingSafeEqual(digest(value), digest(token));
  const sign = value => createHmac('sha256', token).update(value).digest('hex');
  const attempts = new Map();
  const originAllowed = request => {
    const origin = request.headers.origin;
    return !origin || origins.includes(origin) || origin === `${request.protocol || (request.socket.encrypted ? 'https' : 'http')}://${request.headers.host}`;
  };
  const authenticated = request => {
    const bearer = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (bearer && matches(bearer)) return true;
    const cookie = (request.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const [expiry, signature] = (cookie || '').split('.');
    return /^\d+$/.test(expiry || '') && Number(expiry) > Date.now() && typeof signature === 'string'
      && timingSafeEqual(digest(signature), digest(sign(expiry)));
  };
  const requireAuth = (req, res, next) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Источник запроса не разрешён' });
    if (!authenticated(req)) return res.status(401).json({ error: 'Введите код доступа', code: 'AUTH_REQUIRED' });
    next();
  };
  const login = (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Источник запроса не разрешён' });
    const now = Date.now(), ip = req.ip;
    for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
    const attempt = attempts.get(ip) || { count: 0, until: now + 15 * 60000 };
    if (attempt.count >= 10) return res.status(429).json({ error: 'Слишком много попыток. Повторите позже.' });
    if (!matches(req.body?.token)) {
      attempt.count++; if (attempts.size < 10000 || attempts.has(ip)) attempts.set(ip, attempt);
      return res.status(401).json({ error: 'Неверный код доступа' });
    }
    attempts.delete(ip);
    const expiry = String(now + 12 * 60 * 60000);
    res.cookie(cookieName, `${expiry}.${sign(expiry)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 12 * 60 * 60000, path: '/' });
    res.json({ authenticated: true });
  };
  return { originAllowed, authenticated, requireAuth, login,
    logout(req, res) { res.clearCookie(cookieName, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' }); res.json({ authenticated: false }); } };
}
