import Groq from 'groq-sdk';

if (!process.env.GROQ_API_KEY) {
  console.warn('⚠️  GROQ_API_KEY not set — AI generation will use fallback library');
}

export const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY || 'missing',
});

export const GROQ_MODEL = 'llama3-8b-8192';
