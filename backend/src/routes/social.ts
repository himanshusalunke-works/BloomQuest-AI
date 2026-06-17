import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { supabaseAdmin } from '../lib/supabase';

const router = Router();

// ─── Validation Schemas ───────────────────────────────────────────────────────

const SeedGiftSchema = z.object({
  recipientUserId: z.string().uuid('Invalid recipient user ID'),
});

const AddFriendSchema = z.object({
  username: z.string().min(3).max(20),
});

const FriendActionSchema = z.object({
  friendshipId: z.string().uuid('Invalid friendship ID'),
  action: z.enum(['accept', 'reject', 'remove']),
});

// ─── GET /api/social/friends ─────────────────────────────────────────────────

router.get('/friends', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const { data: friendships, error } = await supabaseAdmin
    .from('friendships')
    .select(`
      id,
      status,
      user_id,
      friend_id
    `)
    .or(`user_id.eq.${userId},friend_id.eq.${userId}`)
    .eq('status', 'accepted');

  if (error) {
    console.error('Fetch friends error:', error);
    return res.status(500).json({ error: 'Failed to fetch friends', code: 'DB_ERROR' });
  }

  // Get friend IDs (the other person in each friendship)
  const friendIds = (friendships ?? []).map((f) =>
    f.user_id === userId ? f.friend_id : f.user_id
  );

  if (friendIds.length === 0) {
    return res.json({ friends: [] });
  }

  // Fetch friend profiles + worlds
  const { data: profiles } = await supabaseAdmin
    .from('profiles')
    .select('id, display_name, username, avatar_url, streak_days')
    .in('id', friendIds);

  const { data: worlds } = await supabaseAdmin
    .from('worlds')
    .select('user_id, id, name, world_type, stage, total_energy, is_public')
    .in('user_id', friendIds)
    .eq('is_public', true);

  const worldsByUserId = Object.fromEntries((worlds ?? []).map((w) => [w.user_id, w]));

  const friends = (profiles ?? []).map((p) => {
    const w = worldsByUserId[p.id];
    return {
      id: p.id,
      displayName: p.display_name,
      username: p.username,
      avatarUrl: p.avatar_url,
      streakDays: p.streak_days,
      world: w
        ? {
            id: w.id,
            name: w.name,
            worldType: w.world_type,
            stage: w.stage,
            totalEnergy: w.total_energy,
            isPublic: w.is_public,
          }
        : null,
    };
  });

  return res.json({ friends });
});

// ─── GET /api/social/friends/pending ─────────────────────────────────────────

router.get('/friends/pending', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const { data: requests, error } = await supabaseAdmin
    .from('friendships')
    .select('id, user_id, created_at')
    .eq('friend_id', userId)
    .eq('status', 'pending');

  if (error) {
    return res.status(500).json({ error: 'Failed to fetch pending requests', code: 'DB_ERROR' });
  }

  const requesterIds = (requests ?? []).map((r) => r.user_id);
  if (requesterIds.length === 0) return res.json({ requests: [] });

  const { data: profiles } = await supabaseAdmin
    .from('profiles')
    .select('id, display_name, username, avatar_url')
    .in('id', requesterIds);

  const profileMap = Object.fromEntries((profiles ?? []).map((p) => [p.id, p]));

  const enrichedRequests = (requests ?? []).map((r) => ({
    friendshipId: r.id,
    requester: profileMap[r.user_id] ?? { id: r.user_id },
    createdAt: r.created_at,
  }));

  return res.json({ requests: enrichedRequests });
});

// ─── POST /api/social/friends — send friend request ─────────────────────────

router.post('/friends', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = AddFriendSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { username } = parsed.data;

  // Lookup target user by username
  const { data: targetProfile, error: lookupError } = await supabaseAdmin
    .from('profiles')
    .select('id, display_name, username')
    .eq('username', username)
    .single();

  if (lookupError || !targetProfile) {
    return res.status(404).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
  }

  if (targetProfile.id === userId) {
    return res.status(400).json({ error: 'Cannot add yourself as a friend', code: 'SELF_FRIEND' });
  }

  // Check: friendship already exists
  const { data: existing } = await supabaseAdmin
    .from('friendships')
    .select('id, status')
    .or(
      `and(user_id.eq.${userId},friend_id.eq.${targetProfile.id}),and(user_id.eq.${targetProfile.id},friend_id.eq.${userId})`
    )
    .limit(1)
    .single();

  if (existing) {
    return res.status(409).json({
      error: `Friendship already exists (status: ${existing.status})`,
      code: 'ALREADY_EXISTS',
    });
  }

  const { data: friendship, error: insertError } = await supabaseAdmin
    .from('friendships')
    .insert({ user_id: userId, friend_id: targetProfile.id, status: 'pending' })
    .select()
    .single();

  if (insertError || !friendship) {
    return res.status(500).json({ error: 'Failed to send friend request', code: 'DB_ERROR' });
  }

  return res.status(201).json({
    friendshipId: friendship.id,
    status: friendship.status,
    recipient: {
      id: targetProfile.id,
      displayName: targetProfile.display_name,
      username: targetProfile.username,
    },
  });
});

// ─── PATCH /api/social/friends — accept / reject / remove ────────────────────

router.patch('/friends', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = FriendActionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { friendshipId, action } = parsed.data;

  const { data: friendship, error } = await supabaseAdmin
    .from('friendships')
    .select('*')
    .eq('id', friendshipId)
    .or(`user_id.eq.${userId},friend_id.eq.${userId}`)
    .single();

  if (error || !friendship) {
    return res.status(404).json({ error: 'Friendship not found', code: 'NOT_FOUND' });
  }

  if (action === 'accept') {
    if (friendship.friend_id !== userId) {
      return res.status(403).json({ error: 'Only the recipient can accept a request', code: 'FORBIDDEN' });
    }
    await supabaseAdmin
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('id', friendshipId);
    return res.json({ status: 'accepted' });
  }

  if (action === 'reject' || action === 'remove') {
    await supabaseAdmin.from('friendships').delete().eq('id', friendshipId);
    return res.json({ status: 'removed' });
  }

  return res.status(400).json({ error: 'Invalid action', code: 'BAD_REQUEST' });
});

// ─── POST /api/social/seed — gift a seed ─────────────────────────────────────

router.post('/seed', requireAuth, async (req: AuthRequest, res: Response) => {
  const senderId = req.userId!;

  const parsed = SeedGiftSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { recipientUserId } = parsed.data;

  if (recipientUserId === senderId) {
    return res.status(403).json({ error: 'Cannot gift a seed to yourself', code: 'SELF_GIFT' });
  }

  // Fetch sender's seed count
  const { data: senderProfile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('seeds_remaining')
    .eq('id', senderId)
    .single();

  if (profileError || !senderProfile) {
    return res.status(404).json({ error: 'Sender profile not found', code: 'NOT_FOUND' });
  }

  if (senderProfile.seeds_remaining <= 0) {
    return res.status(429).json({ error: 'No seeds remaining today', code: 'NO_SEEDS' });
  }

  // Verify friendship
  const { data: friendship } = await supabaseAdmin
    .from('friendships')
    .select('status')
    .or(
      `and(user_id.eq.${senderId},friend_id.eq.${recipientUserId}),and(user_id.eq.${recipientUserId},friend_id.eq.${senderId})`
    )
    .eq('status', 'accepted')
    .limit(1)
    .single();

  if (!friendship) {
    return res.status(403).json({ error: 'Can only gift seeds to friends', code: 'NOT_FRIENDS' });
  }

  // Fetch recipient's world
  const { data: recipientWorld, error: worldError } = await supabaseAdmin
    .from('worlds')
    .select('id, total_energy')
    .eq('user_id', recipientUserId)
    .single();

  if (worldError || !recipientWorld) {
    return res.status(404).json({ error: 'Recipient world not found', code: 'NOT_FOUND' });
  }

  // Decrement sender's seeds
  const { error: senderUpdateError } = await supabaseAdmin
    .from('profiles')
    .update({ seeds_remaining: senderProfile.seeds_remaining - 1 })
    .eq('id', senderId);

  if (senderUpdateError) {
    return res.status(500).json({ error: 'Failed to update seed count', code: 'DB_ERROR' });
  }

  // Award +5 energy to recipient's world
  const newEnergy = recipientWorld.total_energy + 5;
  const { error: worldUpdateError } = await supabaseAdmin
    .from('worlds')
    .update({ total_energy: newEnergy })
    .eq('id', recipientWorld.id);

  if (worldUpdateError) {
    // Rollback seed decrement
    await supabaseAdmin
      .from('profiles')
      .update({ seeds_remaining: senderProfile.seeds_remaining })
      .eq('id', senderId);
    return res.status(500).json({ error: 'Failed to update recipient world', code: 'DB_ERROR' });
  }

  // Record the gift
  await supabaseAdmin.from('seed_gifts').insert({
    sender_id: senderId,
    recipient_id: recipientUserId,
    energy_amount: 5,
  });

  return res.json({
    seedsRemaining: senderProfile.seeds_remaining - 1,
    recipientEnergyTotal: newEnergy,
  });
});

// ─── GET /api/social/community ────────────────────────────────────────────────

router.get('/community', async (_req, res: Response) => {
  const { data: forest, error } = await supabaseAdmin
    .from('community_forest')
    .select('*')
    .limit(1)
    .single();

  if (error || !forest) {
    return res.status(500).json({ error: 'Failed to fetch community forest', code: 'DB_ERROR' });
  }

  // Count contributors
  const { count } = await supabaseAdmin
    .from('community_contributions')
    .select('user_id', { count: 'exact', head: true })
    .eq('community_forest_id', forest.id);

  return res.json({
    name: forest.name,
    totalEnergy: forest.total_energy,
    stage: forest.stage,
    contributorCount: count ?? 0,
  });
});

export default router;
