import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { supabaseAdmin } from '../lib/supabase';

const router = Router();

// ─── Validation Schema ────────────────────────────────────────────────────────

const UpdateProfileSchema = z.object({
  displayName: z.string().min(1).max(50).optional(),
  username: z
    .string()
    .min(3)
    .max(20)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username: only letters, numbers, and underscores allowed')
    .optional(),
  avatarUrl: z.string().url().max(500).optional(),
});

const UpdatePreferencesSchema = z.object({
  living_situation: z.enum(['apartment', 'house', 'shared', 'rural']).optional(),
  transport_mode: z.enum(['car', 'public', 'cycle', 'walk', 'mixed']).optional(),
  diet_type: z.enum(['omnivore', 'vegetarian', 'vegan', 'flexitarian']).optional(),
  work_style: z.enum(['remote', 'office', 'hybrid']).optional(),
  interest_areas: z.array(z.string().max(30)).max(8).optional(),
});

// ─── GET /api/profile — fetch own profile ────────────────────────────────────

router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const { data: profile, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error || !profile) {
    return res.status(404).json({ error: 'Profile not found', code: 'NOT_FOUND' });
  }

  const { data: preferences } = await supabaseAdmin
    .from('user_preferences')
    .select('*')
    .eq('user_id', userId)
    .single();

  return res.json({
    id: profile.id,
    username: profile.username,
    displayName: profile.display_name,
    avatarUrl: profile.avatar_url,
    seedsRemaining: profile.seeds_remaining,
    streakDays: profile.streak_days,
    lastActiveAt: profile.last_active_at,
    createdAt: profile.created_at,
    preferences: preferences
      ? {
          livingSituation: preferences.living_situation,
          transportMode: preferences.transport_mode,
          dietType: preferences.diet_type,
          workStyle: preferences.work_style,
          interestAreas: preferences.interest_areas ?? [],
        }
      : null,
  });
});

// ─── PATCH /api/profile — update profile ─────────────────────────────────────

router.patch('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.displayName !== undefined) updates.display_name = parsed.data.displayName;
  if (parsed.data.avatarUrl !== undefined) updates.avatar_url = parsed.data.avatarUrl;

  // Handle username update with uniqueness check
  if (parsed.data.username !== undefined) {
    const { data: existing } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('username', parsed.data.username)
      .neq('id', userId)
      .single();

    if (existing) {
      return res.status(409).json({ error: 'Username already taken', code: 'USERNAME_TAKEN' });
    }
    updates.username = parsed.data.username;
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields to update', code: 'NO_UPDATE' });
  }

  const { data, error } = await supabaseAdmin
    .from('profiles')
    .update(updates)
    .eq('id', userId)
    .select()
    .single();

  if (error || !data) {
    return res.status(500).json({ error: 'Failed to update profile', code: 'DB_ERROR' });
  }

  return res.json({
    id: data.id,
    username: data.username,
    displayName: data.display_name,
    avatarUrl: data.avatar_url,
  });
});

// ─── PUT /api/profile/preferences — save onboarding preferences ──────────────

router.put('/preferences', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = UpdatePreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { data, error } = await supabaseAdmin
    .from('user_preferences')
    .upsert({ user_id: userId, ...parsed.data }, { onConflict: 'user_id' })
    .select()
    .single();

  if (error || !data) {
    return res.status(500).json({ error: 'Failed to save preferences', code: 'DB_ERROR' });
  }

  return res.json({
    livingSituation: data.living_situation,
    transportMode: data.transport_mode,
    dietType: data.diet_type,
    workStyle: data.work_style,
    interestAreas: data.interest_areas ?? [],
  });
});

// ─── GET /api/profile/history — challenge history ────────────────────────────

router.get('/history', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = Math.min(50, parseInt(req.query.limit as string) || 20);
  const offset = (page - 1) * limit;

  const { data, error, count } = await supabaseAdmin
    .from('challenges')
    .select('*', { count: 'exact' })
    .eq('user_id', userId)
    .neq('status', 'replaced')
    .order('challenge_date', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return res.status(500).json({ error: 'Failed to fetch history', code: 'DB_ERROR' });
  }

  const challenges = (data ?? []).map((c) => ({
    id: c.id,
    text: c.text,
    emoji: c.emoji,
    category: c.category,
    difficulty: c.difficulty,
    status: c.status,
    energyValue: c.energy_value,
    challengeDate: c.challenge_date,
    completedAt: c.completed_at,
    skippedAt: c.skipped_at,
  }));

  return res.json({
    challenges,
    total: count ?? 0,
    page,
    limit,
    hasMore: offset + limit < (count ?? 0),
  });
});

export default router;
