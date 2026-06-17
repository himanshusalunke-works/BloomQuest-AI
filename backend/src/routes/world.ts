import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { supabaseAdmin } from '../lib/supabase';
import { sanitizeWorldName } from '../lib/sanitize';

const router = Router();

// ─── Validation Schemas ───────────────────────────────────────────────────────

const CreateWorldSchema = z.object({
  name: z.string().min(1).max(30),
  worldType: z.enum(['island', 'forest', 'mountain', 'eco_city']),
  preferences: z
    .object({
      living_situation: z.enum(['apartment', 'house', 'shared', 'rural']).optional(),
      transport_mode: z.enum(['car', 'public', 'cycle', 'walk', 'mixed']).optional(),
      diet_type: z.enum(['omnivore', 'vegetarian', 'vegan', 'flexitarian']).optional(),
      work_style: z.enum(['remote', 'office', 'hybrid']).optional(),
      interest_areas: z.array(z.string().max(30)).max(8).optional(),
    })
    .optional()
    .default({}),
});

const UpdateWorldSchema = z.object({
  name: z.string().min(1).max(30).optional(),
  isPublic: z.boolean().optional(),
});

const MigrateGuestSchema = z.object({
  worldType: z.enum(['island', 'forest', 'mountain', 'eco_city']),
  worldName: z.string().min(1).max(30),
  stage: z.enum(['seed', 'flowers', 'forest', 'village', 'eco_city', 'living_planet']).default('seed'),
  totalEnergy: z.number().int().min(0).max(10000).default(0),
  preferences: z
    .object({
      living_situation: z.string().optional(),
      transport_mode: z.string().optional(),
      diet_type: z.string().optional(),
      work_style: z.string().optional(),
      interest_areas: z.array(z.string()).optional(),
    })
    .optional()
    .default({}),
});

// ─── GET /api/world — fetch authenticated user's world ───────────────────────

router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const { data: world, error } = await supabaseAdmin
    .from('worlds')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error && error.code === 'PGRST116') {
    return res.status(404).json({ error: 'World not found', code: 'NOT_FOUND' });
  }

  if (error) {
    console.error('Fetch world error:', error);
    return res.status(500).json({ error: 'Failed to fetch world', code: 'DB_ERROR' });
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('seeds_remaining, streak_days')
    .eq('id', userId)
    .single();

  return res.json({
    id: world.id,
    name: world.name,
    worldType: world.world_type,
    stage: world.stage,
    totalEnergy: world.total_energy,
    isPublic: world.is_public,
    seedsRemaining: profile?.seeds_remaining ?? 3,
    streakDays: profile?.streak_days ?? 0,
    createdAt: world.created_at,
  });
});

// ─── GET /api/world/:userId — fetch any user's world (friends only) ──────────

router.get('/:userId', requireAuth, async (req: AuthRequest, res: Response) => {
  const requesterId = req.userId!;
  const targetUserId = req.params.userId;

  // Allow viewing own world
  if (targetUserId === requesterId) {
    return res.redirect(`/api/world`);
  }

  // Verify friendship exists
  const { data: friendship } = await supabaseAdmin
    .from('friendships')
    .select('status')
    .or(`and(user_id.eq.${requesterId},friend_id.eq.${targetUserId}),and(user_id.eq.${targetUserId},friend_id.eq.${requesterId})`)
    .eq('status', 'accepted')
    .limit(1)
    .single();

  if (!friendship) {
    return res.status(403).json({ error: 'Not friends with this user', code: 'FORBIDDEN' });
  }

  const { data: world, error } = await supabaseAdmin
    .from('worlds')
    .select('id, name, world_type, stage, total_energy, is_public, created_at')
    .eq('user_id', targetUserId)
    .eq('is_public', true)
    .single();

  if (error || !world) {
    return res.status(404).json({ error: 'World not found or private', code: 'NOT_FOUND' });
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('display_name, username, avatar_url, streak_days')
    .eq('id', targetUserId)
    .single();

  return res.json({
    id: world.id,
    name: world.name,
    worldType: world.world_type,
    stage: world.stage,
    totalEnergy: world.total_energy,
    isPublic: world.is_public,
    owner: {
      displayName: profile?.display_name ?? 'Grower',
      username: profile?.username,
      avatarUrl: profile?.avatar_url,
      streakDays: profile?.streak_days ?? 0,
    },
  });
});

// ─── POST /api/world — create world (onboarding) ─────────────────────────────

router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = CreateWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { name, worldType, preferences } = parsed.data;
  const safeName = sanitizeWorldName(name);

  // Check: world already exists
  const { data: existingWorld } = await supabaseAdmin
    .from('worlds')
    .select('id')
    .eq('user_id', userId)
    .single();

  if (existingWorld) {
    return res.status(409).json({ error: 'World already exists for this user', code: 'ALREADY_EXISTS' });
  }

  // Create world
  const { data: world, error: worldError } = await supabaseAdmin
    .from('worlds')
    .insert({
      user_id: userId,
      name: safeName,
      world_type: worldType,
      stage: 'seed',
      total_energy: 0,
      is_public: true,
    })
    .select()
    .single();

  if (worldError || !world) {
    console.error('Create world error:', worldError);
    return res.status(500).json({ error: 'Failed to create world', code: 'DB_ERROR' });
  }

  // Save preferences
  if (preferences && Object.keys(preferences).length > 0) {
    await supabaseAdmin
      .from('user_preferences')
      .upsert(
        {
          user_id: userId,
          ...preferences,
        },
        { onConflict: 'user_id' }
      );
  }

  return res.status(201).json({
    id: world.id,
    name: world.name,
    worldType: world.world_type,
    stage: world.stage,
    totalEnergy: world.total_energy,
    isPublic: world.is_public,
  });
});

// ─── PATCH /api/world — update world settings ────────────────────────────────

router.patch('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = UpdateWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) updates.name = sanitizeWorldName(parsed.data.name);
  if (parsed.data.isPublic !== undefined) updates.is_public = parsed.data.isPublic;

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'No valid fields to update', code: 'NO_UPDATE' });
  }

  const { data, error } = await supabaseAdmin
    .from('worlds')
    .update(updates)
    .eq('user_id', userId)
    .select()
    .single();

  if (error || !data) {
    return res.status(500).json({ error: 'Failed to update world', code: 'DB_ERROR' });
  }

  return res.json({
    id: data.id,
    name: data.name,
    worldType: data.world_type,
    stage: data.stage,
    totalEnergy: data.total_energy,
    isPublic: data.is_public,
  });
});

// ─── POST /api/world/migrate — guest → registered migration ──────────────────

router.post('/migrate', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = MigrateGuestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { worldType, worldName, stage, totalEnergy, preferences } = parsed.data;

  // Check: world already exists (migration already done)
  const { data: existingWorld } = await supabaseAdmin
    .from('worlds')
    .select('id')
    .eq('user_id', userId)
    .single();

  if (existingWorld) {
    return res.status(409).json({ error: 'World already migrated', code: 'ALREADY_EXISTS' });
  }

  const safeName = sanitizeWorldName(worldName);

  const { data: world, error: worldError } = await supabaseAdmin
    .from('worlds')
    .insert({
      user_id: userId,
      name: safeName,
      world_type: worldType,
      stage,
      total_energy: totalEnergy,
      is_public: true,
    })
    .select()
    .single();

  if (worldError || !world) {
    console.error('Migrate world error:', worldError);
    return res.status(500).json({ error: 'Failed to migrate world', code: 'DB_ERROR' });
  }

  if (preferences && Object.keys(preferences).length > 0) {
    await supabaseAdmin
      .from('user_preferences')
      .upsert({ user_id: userId, ...preferences }, { onConflict: 'user_id' });
  }

  return res.status(201).json({
    id: world.id,
    name: world.name,
    worldType: world.world_type,
    stage: world.stage,
    totalEnergy: world.total_energy,
    migrated: true,
  });
});

export default router;
