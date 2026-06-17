import rateLimit from 'express-rate-limit';

/** Global API rate limit: 60 requests / IP / minute */
export const globalRateLimit = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests', code: 'RATE_LIMITED' },
});

/** Auth signup: 5 / IP / hour */
export const signupRateLimit = rateLimit({
  windowMs: 60 * 60_000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many signup attempts', code: 'RATE_LIMITED' },
});

/** Auth login: 10 / IP / 15 minutes */
export const loginRateLimit = rateLimit({
  windowMs: 15 * 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts', code: 'RATE_LIMITED' },
});

/** AI challenge/reflection generation: 5 / IP / minute (Groq cost control) */
export const aiGenerationRateLimit = rateLimit({
  windowMs: 60_000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'AI generation rate limit exceeded — try again shortly', code: 'AI_RATE_LIMITED' },
});
