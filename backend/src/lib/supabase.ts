import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env variables');
}

/**
 * Admin client — bypasses RLS. Use only for:
 *  - Seed reset cron
 *  - Guest migration
 *  - Account deletion
 */
export const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

/**
 * Creates a user-scoped Supabase client from a JWT token.
 * RLS is enforced for all operations.
 */
export function createUserClient(jwt: string) {
  return createClient(supabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || serviceRoleKey, {
    auth: { persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${jwt}` },
    },
  });
}
