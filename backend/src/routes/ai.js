import { checkLlm, applyAiSettings, safeErrorMessage } from '../../../ai/llm.js';
import { db } from '../db/index.js';
import { Router } from 'express';
import { jobs } from '../services/jobService.js';

const router = Router();
router.param('id', (req, res, next, id) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return res.status(400).json({ error: 'Некорректный ID задания' });
  next();
});
router.post('/check', async (req, res) => {
  try { applyAiSettings(await db.getSettings()); res.json(await checkLlm()); }
  catch (err) { res.status(503).json({ error: safeErrorMessage(err.message) }); }
});
export async function startScan(req, res) {
  const limit = req.body?.limit ?? 10, query = req.body?.query ?? null;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20 || (query !== null && (typeof query !== 'string' || query.length > 500))) {
    return res.status(400).json({ error: 'Некорректные параметры поиска' });
  }
  try { res.status(202).json(await jobs.start({ limit, query })); }
  catch (err) { res.status(err.code === 'HUNT_RUNNING' ? 409 : 500).json({ error: safeErrorMessage(err.message), code: err.code }); }
}
router.post('/hunt', startScan);
router.post('/scan', startScan);
router.get('/jobs/latest', async (req, res, next) => {
  try { res.json(await db.getLatestSearchRun() || {}); } catch (err) { next(err); }
});
router.get('/jobs/:id', async (req, res, next) => {
  try { const run = await db.getSearchRun(req.params.id); res.status(run ? 200 : 404).json(run || { error: 'Задание не найдено' }); } catch (err) { next(err); }
});
router.post('/jobs/:id/cancel', async (req, res, next) => {
  try { const run = await jobs.cancel(req.params.id); res.status(run ? 202 : 409).json(run || { error: 'Задание уже завершено' }); } catch (err) { next(err); }
});
export default router;
