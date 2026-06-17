/**
 * Curated fallback challenge library — used when Groq is unavailable or rate-limited.
 * These are the same as the frontend constants, kept server-side for resilience.
 */

export type ChallengeCategory =
  | 'transport'
  | 'food'
  | 'waste'
  | 'energy'
  | 'water'
  | 'shopping'
  | 'community'
  | 'nature';

export interface FallbackChallenge {
  text: string;
  emoji: string;
  category: ChallengeCategory;
  difficulty: 'easy' | 'medium' | 'hard';
  energyValue: number;
  worldTypes: string[];
}

export const FALLBACK_CHALLENGES: FallbackChallenge[] = [
  // Transport
  { text: 'Walk or cycle for any journey under 2km today instead of taking a car or ride-share.', emoji: '🚶', category: 'transport', difficulty: 'easy', energyValue: 20, worldTypes: ['island', 'mountain', 'eco_city', 'forest'] },
  { text: 'Take public transport for one journey you would normally make by car today.', emoji: '🚌', category: 'transport', difficulty: 'easy', energyValue: 20, worldTypes: ['eco_city', 'mountain', 'forest'] },
  { text: 'Skip one motorised trip entirely and find another way to get what you need.', emoji: '🚲', category: 'transport', difficulty: 'medium', energyValue: 30, worldTypes: ['island', 'eco_city', 'mountain', 'forest'] },

  // Food
  { text: 'Cook one plant-based meal today using only vegetables, legumes, or grains.', emoji: '🥗', category: 'food', difficulty: 'easy', energyValue: 20, worldTypes: ['forest', 'island', 'mountain', 'eco_city'] },
  { text: 'Visit a local farmer\'s market or buy at least one locally-grown item today.', emoji: '🧺', category: 'food', difficulty: 'medium', energyValue: 25, worldTypes: ['forest', 'mountain', 'eco_city'] },
  { text: 'Eat a meal that uses up leftover ingredients rather than cooking fresh.', emoji: '🍲', category: 'food', difficulty: 'easy', energyValue: 15, worldTypes: ['island', 'forest', 'mountain', 'eco_city'] },
  { text: 'Try swapping one dairy product today for a plant-based alternative.', emoji: '🌿', category: 'food', difficulty: 'easy', energyValue: 20, worldTypes: ['forest', 'eco_city'] },

  // Waste
  { text: 'Bring your own reusable bag on your next shopping trip instead of using plastic ones.', emoji: '🛍️', category: 'waste', difficulty: 'easy', energyValue: 20, worldTypes: ['island', 'forest', 'mountain', 'eco_city'] },
  { text: 'Refuse single-use plastic straws, cutlery, or cups for all drinks and meals today.', emoji: '♻️', category: 'waste', difficulty: 'easy', energyValue: 15, worldTypes: ['island', 'forest', 'eco_city'] },
  { text: 'Sort your waste properly and check that all recyclables are clean before binning them.', emoji: '🗑️', category: 'waste', difficulty: 'easy', energyValue: 20, worldTypes: ['forest', 'mountain', 'eco_city'] },
  { text: 'Find one item you were going to throw away and find a way to repair or repurpose it.', emoji: '🔧', category: 'waste', difficulty: 'medium', energyValue: 30, worldTypes: ['mountain', 'eco_city', 'forest'] },

  // Energy
  { text: 'Unplug all devices and chargers that are not actively in use for the full day.', emoji: '🔌', category: 'energy', difficulty: 'easy', energyValue: 20, worldTypes: ['mountain', 'eco_city', 'forest'] },
  { text: 'Switch off all lights when leaving any room — even for a few minutes.', emoji: '💡', category: 'energy', difficulty: 'easy', energyValue: 15, worldTypes: ['mountain', 'eco_city', 'island', 'forest'] },
  { text: 'Wash one load of laundry in cold water instead of hot today.', emoji: '🧺', category: 'energy', difficulty: 'easy', energyValue: 20, worldTypes: ['mountain', 'eco_city'] },
  { text: 'Shorten your shower by two minutes today compared to your usual routine.', emoji: '🚿', category: 'energy', difficulty: 'easy', energyValue: 20, worldTypes: ['island', 'mountain', 'eco_city', 'forest'] },

  // Water
  { text: 'Turn the tap off while brushing your teeth morning and night.', emoji: '🦷', category: 'water', difficulty: 'easy', energyValue: 15, worldTypes: ['island', 'forest', 'mountain', 'eco_city'] },
  { text: 'Collect water while waiting for the shower to warm up and use it to water plants.', emoji: '💧', category: 'water', difficulty: 'medium', energyValue: 25, worldTypes: ['island', 'forest'] },
  { text: 'Fix or report any dripping taps you notice at home or work today.', emoji: '🔧', category: 'water', difficulty: 'medium', energyValue: 30, worldTypes: ['mountain', 'eco_city', 'island'] },

  // Shopping
  { text: 'Before buying something new today, check if you can borrow, rent, or buy it second-hand.', emoji: '🔄', category: 'shopping', difficulty: 'medium', energyValue: 30, worldTypes: ['mountain', 'eco_city', 'forest'] },
  { text: 'Resist buying any non-essential item you see today — wait 24 hours before deciding.', emoji: '⏸️', category: 'shopping', difficulty: 'medium', energyValue: 25, worldTypes: ['mountain', 'eco_city', 'island', 'forest'] },

  // Community
  { text: 'Share one environmental tip or piece of hopeful news with someone in your life today.', emoji: '💬', category: 'community', difficulty: 'easy', energyValue: 20, worldTypes: ['island', 'forest', 'mountain', 'eco_city'] },
  { text: 'Spend 15 minutes outdoors in a green space and notice three things about nature around you.', emoji: '🌳', category: 'community', difficulty: 'easy', energyValue: 20, worldTypes: ['forest', 'mountain', 'island', 'eco_city'] },

  // Nature
  { text: 'Spend 10 minutes observing and noting something interesting about a plant or animal near you.', emoji: '🌿', category: 'nature', difficulty: 'easy', energyValue: 20, worldTypes: ['forest', 'island', 'mountain'] },
  { text: 'Plant a seed — in a pot, garden, or community planter — and commit to caring for it.', emoji: '🌱', category: 'nature', difficulty: 'medium', energyValue: 35, worldTypes: ['forest', 'island', 'mountain', 'eco_city'] },
  { text: 'Pick up at least 5 pieces of litter from a public space near your home or work.', emoji: '🧹', category: 'nature', difficulty: 'easy', energyValue: 25, worldTypes: ['island', 'forest', 'eco_city', 'mountain'] },
];

export function getRandomFallbackChallenge(worldType: string, excludeCategories: string[] = []): FallbackChallenge {
  const pool = FALLBACK_CHALLENGES.filter(
    (c) =>
      c.worldTypes.includes(worldType) &&
      !excludeCategories.includes(c.category)
  );

  const candidates = pool.length > 0 ? pool : FALLBACK_CHALLENGES;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export const CATEGORY_EMOJI: Record<ChallengeCategory, string> = {
  transport: '🚌',
  food: '🥗',
  waste: '♻️',
  energy: '⚡',
  water: '💧',
  shopping: '🛍️',
  community: '🤝',
  nature: '🌿',
};
