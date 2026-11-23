import { useEffect, useState } from 'react';
import { requestJson } from '../utils/api';

export default function AccessGate({ children }) {
  const [authenticated, setAuthenticated] = useState(null);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    requestJson('/api/auth/session').then(data => setAuthenticated(data.authenticated)).catch(() => setAuthenticated(false));
    const expired = () => setAuthenticated(false);
    window.addEventListener('auth-required', expired);
    return () => window.removeEventListener('auth-required', expired);
  }, []);
  if (authenticated === null) return <p role="status">Подключение…</p>;
  if (authenticated) return children;
  return <main style={{ maxWidth: 420, margin: '15vh auto', padding: 24 }}>
    <h1>StudioRadar</h1>
    <form onSubmit={async event => {
      event.preventDefault(); setError('');
      try { await requestJson('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }); setToken(''); setAuthenticated(true); }
      catch (err) { setError(err.message); }
    }}>
      <label htmlFor="access-token">Код доступа</label>
      <input id="access-token" type="password" autoComplete="current-password" required value={token} onChange={event => setToken(event.target.value)} style={{ display: 'block', width: '100%', margin: '12px 0', padding: 10 }} />
      <button className="btn btn-primary" type="submit">Войти</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </main>;
}
