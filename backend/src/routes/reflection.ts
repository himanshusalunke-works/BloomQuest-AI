import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { aiGenerationRateLimit } from '../middleware/rateLimit';
import { groq, GROQ_MODEL } from '../lib/groq';
import { supabaseAdmin } from '../lib/supabase';
import { sanitizeAIOutput, isGroqOutputSafe } from '../lib/sanitize';
import { buildReflectionPrompt } from '../lib/prompts';

const router = Router();

// ─── Validation Schema ────────────────────────────────────────────────────────

const ReflectionSchema = z.object({
  challengeId: z.string().uuid('Invalid challenge ID'),
  challengeText: z.string().min(5).max(200),
  worldType: z.string().max(30).default('forest'),
  stage: z.string().max(30).default('seed'),
  userName: z.string().max(30).default('Grower'),
});

// ─── POST /api/reflection ─────────────────────────────────────────────────────

router.post('/', requireAuth, aiGenerationRateLimit, async (req: AuthRequest, res: Response) => {
  const userId = req.userId!;

  const parsed = ReflectionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message, code: 'VALIDATION_ERROR' });
  }

  const { challengeId, challengeText, worldType, stage, userName } = parsed.data;

  // Verify challenge belongs to user and is completed
  const { data: challenge, error: challengeError } = await supabaseAdmin
    .from('challenges')
    .select('id, status')
    .eq('id', challengeId)
    .eq('user_id', userId)
    .single();

  if (challengeError || !challenge) {
    return res.status(404).json({ error: 'Challenge not found', code: 'NOT_FOUND' });
  }

  if (challenge.status !== 'completed') {
    return res.status(409).json({
      error: 'Reflection can only be generated for completed challenges',
      code: 'INVALID_STATE',
    });
  }

  // Idempotent: return existing reflection if already generated
  const { data: existing } = await supabaseAdmin
    .from('reflections')
    .select('*')
    .eq('challenge_id', challengeId)
    .single();

  if (existing) {
    return res.json({
      id: existing.id,
      reflectionText: existing.reflection_text,
      worldNarrative: existing.world_narrative,
      cached: true,
    });
  }

  // Generate via Groq
  let reflectionText = '';
  let worldNarrative = '';

  if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'missing') {
    try {
      const prompt = buildReflectionPrompt(challengeText, worldType, stage, userName);

      const completion = await groq.chat.completions.create({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 200,
        temperature: 0.9,
      });

      const raw = completion.choices[0]?.message?.content?.trim() ?? '';

      if (raw && isGroqOutputSafe(raw)) {
        const parts = raw.split('|');
        reflectionText = sanitizeAIOutput(parts[0] ?? '', 300);
        worldNarrative = sanitizeAIOutput(parts[1] ?? '', 300);
      }
    } catch (err) {
      console.error('Groq reflection generation failed:', err);
    }
  }

  // Fallback reflection if Groq failed or unavailable
  if (!reflectionText) {
    reflectionText = `Every action you take sends ripples through the world, ${userName}. Your ${worldType} world grows stronger with every conscious choice you make.`;
    worldNarrative = generateFallbackNarrative(worldType, stage, challengeText);
  }

  // Save reflection to DB (UNIQUE on challenge_id — idempotent)
  const { data: savedReflection, error: saveError } = await supabaseAdmin
    .from('reflections')
    .insert({
      challenge_id: challengeId,
      user_id: userId,
      reflection_text: reflectionText,
      world_narrative: worldNarrative,
    })
    .select()
    .single();

  if (saveError) {
    // Race condition: another request saved it first — fetch and return
    if (saveError.code === '23505') {
      const { data: raceResult } = await supabaseAdmin
        .from('reflections')
        .select('*')
        .eq('challenge_id', challengeId)
        .single();

      if (raceResult) {
        return res.json({
          id: raceResult.id,
          reflectionText: raceResult.reflection_text,
          worldNarrative: raceResult.world_narrative,
          cached: true,
        });
      }
    }

    console.error('Save reflection error:', saveError);
    return res.status(500).json({ error: 'Failed to save reflection', code: 'DB_ERROR' });
  }

  return res.json({
    id: savedReflection.id,
    reflectionText: savedReflection.reflection_text,
    worldNarrative: savedReflection.world_narrative,
    cached: false,
  });
});

// ─── Fallback Narrative Generator ────────────────────────────────────────────

function generateFallbackNarrative(worldType: string, stage: string, challengeText: string): string {
  const narratives: Record<string, string[]> = {
    forest: [
      'The canopy stirred with newfound life — a new fern uncurled toward the light you created.',
      'Deep in the forest, roots stretched a little further, feeding on the energy of your action.',
      'A beam of golden light pierced the canopy, and somewhere a bird sang a new song.',
    ],
    island: [
      'The tides around your island grew a little calmer, the coral reef a little brighter.',
      'Seabirds wheeled overhead as the island shores grew cleaner and the tide a little clearer.',
      'A new tide pool formed along the shore, teeming with the smallest, most determined life.',
    ],
    mountain: [
      'Snow on the peaks sparkled a little brighter, reflecting the light of your steady commitment.',
      'The mountain breathed — and somewhere in the highlands, a wildflower opened for the first time.',
      'The summit glittered as the cold, clear air carried the impact of your choice upward.',
    ],
    eco_city: [
      'Solar panels on rooftops hummed with a little more purpose today. The city noticed.',
      'The city grid lit up in soft greens — your action rippled through its networks invisibly.',
      'A community garden on a rooftop bloomed a little wider, drinking in today\'s clean air.',
    ],
  };

  const worldNarratives = narratives[worldType] ?? narratives.forest;
  return worldNarratives[Math.floor(Math.random() * worldNarratives.length)];
}

export default router;
