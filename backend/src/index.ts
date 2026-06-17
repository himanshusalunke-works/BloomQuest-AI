import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

// Load env variables first — before any lib imports that read process.env
dotenv.config();

import { globalRateLimit } from './middleware/rateLimit';

// Route handlers
import challengeRouter from './routes/challenge';
import reflectionRouter from './routes/reflection';
import worldRouter from './routes/world';
import socialRouter from './routes/social';
import authRouter from './routes/auth';
import profileRouter from './routes/profile';
import healthRouter from './routes/health';

// ─── App Setup ────────────────────────────────────────────────────────────────

const app = express();
const PORT = parseInt(process.env.PORT || '4000', 10);

// ─── Allowed Origins ──────────────────────────────────────────────────────────

const ALLOWED_ORIGINS = [
  process.env.CLIENT_URL ?? 'http://localhost:3000',
  'https://app.bloomquest.ai',
  'https://staging.bloomquest.ai',
].filter(Boolean);

// ─── Core Middleware ──────────────────────────────────────────────────────────

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow server-to-server or curl (no origin) in development
      if (!origin && process.env.NODE_ENV !== 'production') {
        return callback(null, true);
      }
      if (origin && ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      callback(new Error(`CORS: origin ${origin} not allowed`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '50kb' })); // Guard against large payloads
app.use(express.urlencoded({ extended: false, limit: '50kb' }));

// ─── Security Headers ─────────────────────────────────────────────────────────

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});

// ─── Request Logger ───────────────────────────────────────────────────────────

app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    // Never log Authorization headers or request bodies (may contain tokens/passwords)
    console.log(
      JSON.stringify({
        event: 'api_request',
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs,
        timestamp: new Date().toISOString(),
      })
    );
  });
  next();
});

// ─── Global Rate Limit ────────────────────────────────────────────────────────

app.use('/api/', globalRateLimit);

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/challenge', challengeRouter);
app.use('/api/reflection', reflectionRouter);
app.use('/api/world', worldRouter);
app.use('/api/social', socialRouter);
app.use('/api/profile', profileRouter);

// ─── Root ─────────────────────────────────────────────────────────────────────

app.get('/', (_req: Request, res: Response) => {
  res.json({
    name: 'BloomQuest AI Backend',
    version: '1.0.0',
    status: 'running',
    docs: 'See TechSpec.md for full API documentation',
  });
});

// ─── 404 Handler ──────────────────────────────────────────────────────────────

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  // Never expose internal error details to clients
  console.error('Unhandled error:', err.message);

  if (err.message?.startsWith('CORS:')) {
    return res.status(403).json({ error: 'CORS policy violation', code: 'CORS_BLOCKED' });
  }

  res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
});

// ─── Start Server ─────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`\n🌱 BloomQuest AI Backend`);
  console.log(`🚀 Running on http://localhost:${PORT}`);
  console.log(`🌍 Environment: ${process.env.NODE_ENV ?? 'development'}`);
  console.log(`🤖 Groq AI: ${process.env.GROQ_API_KEY ? 'configured ✓' : 'not set — using fallback library'}`);
  console.log(`🗄️  Supabase: ${process.env.SUPABASE_URL ? 'configured ✓' : 'not set — DB calls will fail'}`);
  console.log(`🔗 Allowed origins: ${ALLOWED_ORIGINS.join(', ')}\n`);
});

export default app;
