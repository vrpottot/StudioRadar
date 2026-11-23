import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { PORT, HOST, CORS_ORIGINS } from './config/index.js';
import { db } from './db/index.js';
import { initWs } from './ws/index.js';
import { createAuth } from './auth.js';
import { jobs } from './services/jobService.js';
import { safeErrorMessage } from '../../ai/llm.js';
import { closePool } from './db/connection.js';
import routes from './routes/index.js';

const app = express();
const server = createServer(app);
const auth = createAuth({ token: process.env.APP_ACCESS_TOKEN, origins: CORS_ORIGINS });
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

// Middlewares
app.use(cors({ origin: CORS_ORIGINS, credentials: true }));
app.use(express.json({ limit: '32kb' }));
app.get('/api/auth/session', (req, res) => res.json({ authenticated: auth.authenticated(req) }));
app.post('/api/auth/login', auth.login);
app.post('/api/auth/logout', auth.requireAuth, auth.logout);
app.use('/api', auth.requireAuth);

// Routes
app.use(routes);
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.type === 'entity.parse.failed' ? 400 : 500).json({ error: safeErrorMessage(error.message) });
});

// WebSocket
initWs(server, auth);

// Инициализация базы данных и запуск сервера
async function start() {
  await db.init();
  await jobs.recover();

  server.listen(PORT, HOST, () => {
    console.log(`[StudioRadar] Backend запущен на http://localhost:${PORT}`);
    console.log(`[StudioRadar] WebSocket доступен на ws://localhost:${PORT}`);
  });
}

start().catch(async error => { console.error('[Startup]', error.message); await closePool(); process.exitCode = 1; });

async function shutdown() {
  jobs.stop();
  server.close();
  await closePool();
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

export { app, server };
