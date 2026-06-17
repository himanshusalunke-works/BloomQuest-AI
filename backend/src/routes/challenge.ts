import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { aiGenerationRateLimit } from '../middleware/rateLimit';
import { groq, GROQ_MODEL } from '../lib/groq';
import { supabaseAdmin } from '../lib/supabase';
import { sanitizeAIOutput, isGroqOutputSafe } from '../lib/sanitize';
import { buildChallengePrompt } from '../lib/prompts';
import { getRandomFallbackChallenge, CATEGORY_EMOJI } from '../lib/fallbackChallenges';

const router = Router();

// ─── Validation Schemas ───────────────────────────────────────────────────────

const GenerateChallengeSchema = z.object({
  worldType: z.enum(['island', 'forest', 'mountain', 'eco_city']).default('forest'),
  stage: z.string().max(30).default('seed'),
  preferences: z
    .object({
      living_situation: z.string().max(20).optional(),
      transport_mode: z.string().max(20).optional(),
      diet_type: z.string().max(20).optional(),
      work_style: z.string().max(20).optional(),
      interest_areas: z.array(z.string().max(30)).max(8).optional(),
    })
    .optional()
    .default({}),
  history: z.array(z.string().max(30)).max(10).optional().default([]),
});

const CompleteSchema = z.object({
  challengeId: z.string().uuid('Invalid challenge ID'),
});

const SkipSchema = z.object({
  challengeId: z.string().uuid('Invalid challenge ID'),
});

const ReplaceSchema = z.object({
  challengeId: z.string().uuid('Invalid challenge ID'),
});

// ─── Stage → Energy thresholds ───────────────────────────────────────────────

const STAGE_THRESHOLDS: Record<string, number> = {
  seed: 0,
  flowers: 50,
  forest: 150,
  village: 300,
  eco_city: 500,
  living_planet: 800,
};

const STAGES = ['seed', 'flowers', 'forest', 'village', 'eco_city', 'living_planet'];

function getStageFromEnergy(energy: number): string {
  let stage = 'seed';
  for (const s of STAGES) {
    if (energy >= STAGE_THRESHOLDS[s]) stage = s;
  }
  return stage;
}

// ─── AI Challenge Generator ───────────────────────────────────────────────────

async function generateChallengeViaGroq(
  preferences: Record<string, unknown>,
  worldType: string,
  stage: string,
  history: string[]
): Promise<{ text: string; category: string; emoji: string } | null> {
  if (!process.env.GROQ_API_KEY || process.env.GROQ_API_KEY === 'missing') {
    return null;
  }

  try {
    const prompt = buildChallengePrompt(preferences as any, worldType, stage, history);

    const completion = await groq.chat.completions.create({
      model: GROQ_MODEL,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 150,
      temperature: 0.85,
    });

    const raw = completion.choices[0]?.message?.content?.trim() ?? '';

    if (!raw || raw.length < 10) return null;
    if (!isGroqOutputSafe(raw)) {
      console.warn('⚠️  Groq output failed safety check — using fallback');
      return null;
    }

    const sanitized = sanitizeAIOutput(raw, 300);

    // Detect category keyword from text
    const category = detectCategory(sanitized);
    const emoji = CATEGORY_EMOJI[category as keyof typeof CATEGORY_EMOJI] ?? '🌱';

    return { text: sanitized, category, emoji };
  } catch (err) {
    console.error('Groq challenge generation failed:', err);
    return null;
  }
}

function detectCategory(text: string): string {
  const lower = text.toLowerCase();
  if (/walk|bike|cycle|transit|bus|train|car/.test(lower)) return 'transport';
  if (/meal|eat|food|cook|plant.based|vegan|vegetable/.test(lower)) return 'food';
  if (/recycle|waste|plastic|bag|compost|litter/.test(lower)) return 'waste';
  if (/unplug|energy|light|electric|charger|shower/.test(lower)) return 'energy';
  if (/water|tap|shower|drip/.test(lower)) return 'water';
  if (/buy|shop|second.hand|borrow|brand/.test(lower)) return 'shopping';
  if (/friend|share|community|neighbour|tip/.test(lower)) return 'community';
  if (/plant|garden|outdoor|nature|tree|seed/.test(lower)) return 'nature';
  return 'nature';
}

// ─── GET /api/challenge — fetch today's challenge ────────────────────────────

router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;
  const today = new Date().toISOString().split('T')[0];

  const { data, error } = await supabaseAdmin
    .from('challenges')
    .select('*')
    .eq('user_id', userId)
    .eq('challenge_date', today)
    .neq('status', 'replaced')
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== 'PGRST116') {
    console.error('Fetch challenge error:', error);
    return res.status(500).json({ error: 'Failed to fetch challenge', code: 'DB_ERROR' });
  }

  if (!data) {
    return res.status(404).json({ error: 'No challenge for today', code: 'NOT_FOUND' });
  }

  return res.json({
    id: data.id,
    text: data.text,
    emoji: data.emoji,
    category: data.category,
    difficulty: data.difficulty,
    status: data.status,
    energyValue: data.energy_value,
    replaceUsed: data.replace_used,
    challengeDate: data.challenge_date,
    completedAt: data.completed_at,
  });
});

// ─── POST /api/challenge — generate new daily challenge ──────────────────────

router.post('/', requireAuth, aiGenerationRateLimit, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;
  const today = new Date().toISOString().split('T')[0];

  // Parse & validate body
  const parsed = GenerateChallengeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { worldType, stage, preferences, history } = parsed.data;

  // Check: already has a challenge today
  const { data: existing } = await supabaseAdmin
    .from('challenges')
    .select('id, status')
    .eq('user_id', userId)
    .eq('challenge_date', today)
    .neq('status', 'replaced')
    .limit(1)
    .single();

  if (existing && existing.status !== 'replaced') {
    return res.status(409).json({ error: 'Challenge already generated today', code: 'ALREADY_EXISTS' });
  }

  // Fetch user's world
  const { data: world, error: worldError } = await supabaseAdmin
    .from('worlds')
    .select('id')
    .eq('user_id', userId)
    .single();

  if (worldError || !world) {
    return res.status(404).json({ error: 'World not found — complete onboarding first', code: 'WORLD_NOT_FOUND' });
  }

  // Try AI generation, fall back to curated library
  const aiResult = await generateChallengeViaGroq(preferences, worldType, stage, history);
  const fallback = getRandomFallbackChallenge(worldType, history);

  const challengeText = aiResult?.text ?? fallback.text;
  const category = aiResult?.category ?? fallback.category;
  const emoji = aiResult?.emoji ?? fallback.emoji;
  const difficulty = fallback.difficulty;
  const energyValue = fallback.energyValue;

  const { data: newChallenge, error: insertError } = await supabaseAdmin
    .from('challenges')
    .insert({
      user_id: userId,
      world_id: world.id,
      text: challengeText,
      emoji,
      category,
      difficulty,
      energy_value: energyValue,
      status: 'pending',
      replace_used: false,
      challenge_date: today,
    })
    .select()
    .single();

  if (insertError || !newChallenge) {
    console.error('Insert challenge error:', insertError);
    return res.status(500).json({ error: 'Failed to save challenge', code: 'DB_ERROR' });
  }

  return res.status(201).json({
    id: newChallenge.id,
    text: newChallenge.text,
    emoji: newChallenge.emoji,
    category: newChallenge.category,
    difficulty: newChallenge.difficulty,
    status: newChallenge.status,
    energyValue: newChallenge.energy_value,
    replaceUsed: newChallenge.replace_used,
    challengeDate: newChallenge.challenge_date,
  });
});

// ─── POST /api/challenge/complete ────────────────────────────────────────────

router.post('/complete', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = CompleteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { challengeId } = parsed.data;

  // Fetch challenge — verify ownership and current status
  const { data: challenge, error: fetchError } = await supabaseAdmin
    .from('challenges')
    .select('*')
    .eq('id', challengeId)
    .eq('user_id', userId)
    .single();

  if (fetchError || !challenge) {
    return res.status(404).json({ error: 'Challenge not found', code: 'NOT_FOUND' });
  }

  // Idempotent: already completed
  if (challenge.status === 'completed') {
    const { data: world } = await supabaseAdmin
      .from('worlds')
      .select('total_energy, stage')
      .eq('user_id', userId)
      .single();

    return res.json({
      energyAwarded: 0,
      totalEnergy: world?.total_energy ?? 0,
      newStage: null,
      alreadyCompleted: true,
    });
  }

  if (challenge.status === 'skipped') {
    return res.status(409).json({ error: 'Challenge was already skipped', code: 'ALREADY_SKIPPED' });
  }

  // Mark complete
  const now = new Date().toISOString();
  const { error: updateError } = await supabaseAdmin
    .from('challenges')
    .update({ status: 'completed', completed_at: now })
    .eq('id', challengeId);

  if (updateError) {
    return res.status(500).json({ error: 'Failed to update challenge', code: 'DB_ERROR' });
  }

  // Award energy to world
  const { data: world, error: worldFetchError } = await supabaseAdmin
    .from('worlds')
    .select('id, total_energy, stage')
    .eq('user_id', userId)
    .single();

  if (worldFetchError || !world) {
    return res.status(500).json({ error: 'World not found', code: 'DB_ERROR' });
  }

  const energyAwarded = challenge.energy_value;
  const newTotalEnergy = world.total_energy + energyAwarded;
  const newStage = getStageFromEnergy(newTotalEnergy);
  const evolved = newStage !== world.stage;

  const { error: worldUpdateError } = await supabaseAdmin
    .from('worlds')
    .update({ total_energy: newTotalEnergy, stage: newStage })
    .eq('id', world.id);

  if (worldUpdateError) {
    return res.status(500).json({ error: 'Failed to update world energy', code: 'DB_ERROR' });
  }

  // Update streak
  await updateStreak(userId);

  // Contribute 1 energy to community forest
  await contributeToCommunityForest(userId, challengeId);

  return res.json({
    energyAwarded,
    totalEnergy: newTotalEnergy,
    newStage: evolved ? newStage : null,
  });
});

// ─── POST /api/challenge/skip ─────────────────────────────────────────────────

router.post('/skip', requireAuth, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = SkipSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { challengeId } = parsed.data;

  const { data: challenge, error } = await supabaseAdmin
    .from('challenges')
    .select('status, user_id')
    .eq('id', challengeId)
    .eq('user_id', userId)
    .single();

  if (error || !challenge) {
    return res.status(404).json({ error: 'Challenge not found', code: 'NOT_FOUND' });
  }

  if (challenge.status !== 'pending') {
    return res.json({ status: challenge.status, alreadyFinished: true });
  }

  const { error: updateError } = await supabaseAdmin
    .from('challenges')
    .update({ status: 'skipped', skipped_at: new Date().toISOString() })
    .eq('id', challengeId);

  if (updateError) {
    return res.status(500).json({ error: 'Failed to skip challenge', code: 'DB_ERROR' });
  }

  return res.json({ status: 'skipped' });
});

// ─── POST /api/challenge/replace ─────────────────────────────────────────────

router.post('/replace', requireAuth, aiGenerationRateLimit, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;
  const today = new Date().toISOString().split('T')[0];

  const parsed = ReplaceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { challengeId } = parsed.data;

  // Fetch challenge
  const { data: challenge, error } = await supabaseAdmin
    .from('challenges')
    .select('*')
    .eq('id', challengeId)
    .eq('user_id', userId)
    .single();

  if (error || !challenge) {
    return res.status(404).json({ error: 'Challenge not found', code: 'NOT_FOUND' });
  }

  // Block if replace already used today
  if (challenge.replace_used) {
    return res.status(429).json({ error: 'Replace already used today', code: 'REPLACE_LIMIT' });
  }

  if (challenge.status !== 'pending') {
    return res.status(409).json({ error: 'Can only replace a pending challenge', code: 'INVALID_STATE' });
  }

  // Mark old challenge as replaced
  await supabaseAdmin
    .from('challenges')
    .update({ status: 'replaced', replaced_at: new Date().toISOString() })
    .eq('id', challengeId);

  // Fetch world + preferences for new generation
  const { data: world } = await supabaseAdmin
    .from('worlds')
    .select('id, world_type, stage')
    .eq('user_id', userId)
    .single();

  const { data: prefs } = await supabaseAdmin
    .from('user_preferences')
    .select('*')
    .eq('user_id', userId)
    .single();

  const worldType = world?.world_type ?? 'forest';
  const stage = world?.stage ?? 'seed';

  const aiResult = await generateChallengeViaGroq(prefs ?? {}, worldType, stage, [challenge.category]);
  const fallback = getRandomFallbackChallenge(worldType, [challenge.category]);

  const challengeText = aiResult?.text ?? fallback.text;
  const category = aiResult?.category ?? fallback.category;
  const emoji = aiResult?.emoji ?? fallback.emoji;

  const { data: newChallenge, error: insertError } = await supabaseAdmin
    .from('challenges')
    .insert({
      user_id: userId,
      world_id: world?.id,
      text: challengeText,
      emoji,
      category,
      difficulty: fallback.difficulty,
      energy_value: fallback.energyValue,
      status: 'pending',
      replace_used: true,  // block future replaces
      replaced_from: challengeId,
      challenge_date: today,
    })
    .select()
    .single();

  if (insertError || !newChallenge) {
    return res.status(500).json({ error: 'Failed to create replacement challenge', code: 'DB_ERROR' });
  }

  return res.json({
    id: newChallenge.id,
    text: newChallenge.text,
    emoji: newChallenge.emoji,
    category: newChallenge.category,
    difficulty: newChallenge.difficulty,
    status: newChallenge.status,
    energyValue: newChallenge.energy_value,
    replaceUsed: newChallenge.replace_used,
    challengeDate: newChallenge.challenge_date,
  });
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function updateStreak(userId: string): Promise<void> {
  try {
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('streak_days, last_active_at')
      .eq('id', userId)
      .single();

    if (!profile) return;

    const today = new Date().toISOString().split('T')[0];
    const lastActive = profile.last_active_at?.split('T')[0];
    const yesterday = new Date(Date.now() - 86400_000).toISOString().split('T')[0];

    let newStreak = profile.streak_days;
    if (lastActive === yesterday) {
      newStreak += 1; // Continued streak
    } else if (lastActive !== today) {
      newStreak = 1; // Reset streak
    }

    await supabaseAdmin
      .from('profiles')
      .update({ streak_days: newStreak, last_active_at: new Date().toISOString() })
      .eq('id', userId);
  } catch (err) {
    console.error('Streak update error:', err);
  }
}

async function contributeToCommunityForest(userId: string, challengeId: string): Promise<void> {
  try {
    const { data: forest } = await supabaseAdmin
      .from('community_forest')
      .select('id, total_energy')
      .limit(1)
      .single();

    if (!forest) return;

    await supabaseAdmin
      .from('community_forest')
      .update({ total_energy: forest.total_energy + 1 })
      .eq('id', forest.id);

    await supabaseAdmin
      .from('community_contributions')
      .insert({
        community_forest_id: forest.id,
        user_id: userId,
        challenge_id: challengeId,
        energy_contributed: 1,
      });
  } catch (err) {
    console.error('Community forest contribution error:', err);
  }
}

export default router;
