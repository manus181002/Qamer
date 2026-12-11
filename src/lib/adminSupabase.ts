import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabasePublicKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * Admin authentication deliberately uses a different local storage key from the
 * viewer session. This isolates sign-in and sign-out flows; authorization still
 * comes exclusively from the server-side qamar_admins allow-list and RLS.
 */
export const adminSupabase = supabaseUrl && supabasePublicKey
  ? createClient(supabaseUrl, supabasePublicKey, {
      auth: {
        storageKey: 'qamar-admin-auth-v1',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    })
  : null;
