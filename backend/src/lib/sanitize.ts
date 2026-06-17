import DOMPurify from 'isomorphic-dompurify';

/**
 * Sanitize AI-generated text output — strips all HTML, enforces length limit.
 */
export function sanitizeAIOutput(raw: string, maxLength = 500): string {
  const stripped = DOMPurify.sanitize(raw, { ALLOWED_TAGS: [] });
  return stripped.slice(0, maxLength).trim();
}

/**
 * Sanitize a world name: only allow alphanumeric, spaces, apostrophes, hyphens.
 */
export function sanitizeWorldName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9 '\-]/g, '').slice(0, 30).trim();
}

/**
 * Validate Groq output for prompt-injection patterns.
 * Returns false if suspicious; caller should fall back to curated library.
 */
export function isGroqOutputSafe(text: string): boolean {
  const injectionPatterns = [
    /ignore previous/i,
    /system:/i,
    /you are/i,
    /<\/s>/i,
    /\[INST\]/i,
    /<<SYS>>/i,
  ];
  return !injectionPatterns.some((p) => p.test(text));
}
