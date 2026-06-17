import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { loginRateLimit, signupRateLimit } from '../middleware/rateLimit';
import { supabaseAdmin } from '../lib/supabase';

const router = Router();

// ─── Validation Schemas ───────────────────────────────────────────────────────

const SignUpSchema = z.object({
  email: z.string().email('Invalid email'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password too long')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
  displayName: z.string().min(1).max(50).optional(),
});

const SignInSchema = z.object({
  email: z.string().email('Invalid email'),
  password: z.string().min(1),
});

// ─── POST /api/auth/signup ────────────────────────────────────────────────────

router.post('/signup', signupRateLimit, async (req: Request, res: Response) => {
  const parsed = SignUpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { email, password, displayName } = parsed.data;

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: false, // sends confirmation email
    user_metadata: { display_name: displayName ?? 'Grower' },
  });

  if (error) {
    // Intentionally vague — prevents email enumeration
    console.error('Signup error (not exposed to client):', error.message);
    return res.status(400).json({
      error: 'Could not create account. Please check your details and try again.',
      code: 'SIGNUP_FAILED',
    });
  }

  // Update display name in profiles (trigger creates the row)
  if (displayName && data.user) {
    await supabaseAdmin
      .from('profiles')
      .upsert({ id: data.user.id, display_name: displayName }, { onConflict: 'id' });
  }

  return res.status(201).json({
    message: 'Account created. Please check your email to verify your account.',
    userId: data.user?.id,
  });
});

// ─── POST /api/auth/login ─────────────────────────────────────────────────────

router.post('/login', loginRateLimit, async (req: Request, res: Response) => {
  const parsed = SignInSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
  }

  const { email, password } = parsed.data;

  // Use Supabase Auth sign-in (this validates credentials and returns session)
  const supabaseClient = require('@supabase/supabase-js').createClient(
    process.env.SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error || !data.session) {
    // Always return the same vague error
    return res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
  }

  return res.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
    userId: data.user.id,
    email: data.user.email,
  });
});

// ─── POST /api/auth/refresh ───────────────────────────────────────────────────

router.post('/refresh', async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({ error: 'Refresh token required', code: 'BAD_REQUEST' });
  }

  const supabaseClient = require('@supabase/supabase-js').createClient(
    process.env.SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data, error } = await supabaseClient.auth.refreshSession({ refresh_token: refreshToken });

  if (error || !data.session) {
    return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'INVALID_TOKEN' });
  }

  return res.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
  });
});

// ─── POST /api/auth/logout ────────────────────────────────────────────────────

router.post('/logout', requireAuth, async (req: AuthRequest, res: Response) => {
  const authHeader = req.headers.authorization ?? '';
  const token = authHeader.split(' ')[1];

  // Revoke the session on Supabase
  await supabaseAdmin.auth.admin.signOut(token);

  return res.json({ message: 'Logged out successfully' });
});

// ─── DELETE /api/auth/account ─────────────────────────────────────────────────

router.delete('/account', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  // Cascade delete: profiles row → all related data via FK CASCADE
  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);

  if (error) {
    console.error('Account deletion error:', error);
    return res.status(500).json({ error: 'Failed to delete account', code: 'DB_ERROR' });
  }

  return res.json({ message: 'Account and all data permanently deleted.' });
});

export default router;
