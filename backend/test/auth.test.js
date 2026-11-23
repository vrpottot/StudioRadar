import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../src/auth.js';

const token = 'fixture-access-token-with-more-than-32-characters';
const request = headers => ({ headers: { host: 'localhost:8001', ...headers }, protocol: 'http', socket: {}, ip: '127.0.0.1' });
function response() { return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, cookie(name, value, flags) { this.cookieValue = `${name}=${value}`; this.flags = flags; }, clearCookie() {} }; }

test('API requires authentication and accepts only signed, unexpired sessions or the server bearer', () => {
  const auth = createAuth({ token });
  const res = response(); auth.requireAuth(request(), res, () => assert.fail('anonymous request'));
  assert.equal(res.statusCode, 401);
  const req = { ...request(), body: { token } }, login = response(); auth.login(req, login);
  assert.equal(login.flags.httpOnly, true); assert.equal(login.flags.sameSite, 'strict');
  assert.equal(auth.authenticated(request({ cookie: login.cookieValue })), true);
  assert.equal(auth.authenticated(request({ cookie: `${login.cookieValue}tampered` })), false);
  assert.equal(auth.authenticated(request({ cookie: 'studioradar_session=1.anything' })), false);
  assert.equal(auth.authenticated(request({ authorization: `Bearer ${token}` })), true);
});

test('foreign origins cannot log in or use authenticated endpoints and guessing is rate limited', () => {
  const auth = createAuth({ token, origins: ['http://localhost:5173'] });
  const res = response(); auth.login({ ...request({ origin: 'https://foreign.example' }), body: { token } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(auth.originAllowed(request({ origin: 'http://localhost:5173' })), true);
  for (let i = 0; i < 10; i++) auth.login({ ...request(), body: { token: 'wrong' } }, response());
  const blocked = response(); auth.login({ ...request(), body: { token } }, blocked);
  assert.equal(blocked.statusCode, 429);
});
