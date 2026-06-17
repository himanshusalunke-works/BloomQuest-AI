import { Router, Request, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';

const router = Router();

/**
 * GET /api/health
 * Used by uptime monitors (BetterStack). Returns DB connectivity status.
 */
router.get('/', async (_req: Request, res: Response) => {
  let dbStatus: 'ok' | 'error' = 'ok';
  let dbLatencyMs: number | null = null;

  try {
    const start = Date.now();
    const { error } = await supabaseAdmin.from('worlds').select('id').limit(1);
    dbLatencyMs = Date.now() - start;
    if (error) dbStatus = 'error';
  } catch {
    dbStatus = 'error';
  }

  const groqConfigured = !!process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'missing';

  const healthy = dbStatus === 'ok';

  return res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    services: {
      database: { status: dbStatus, latencyMs: dbLatencyMs },
      ai: { status: groqConfigured ? 'configured' : 'fallback_mode' },
    },
    version: process.env.npm_package_version ?? '1.0.0',
  });
});

export default router;
