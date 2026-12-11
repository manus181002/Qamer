import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // Read the build environment but expose only the two public Supabase client values below.
  // Never map service-role, secret, JWT, or PostgreSQL credentials into the browser bundle.
  const env = loadEnv(mode, '.', '');
  const firstValue = (...names: string[]) => names.map((name) => env[name]?.trim()).find(Boolean) ?? '';

  const supabaseUrl = firstValue(
    'VITE_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_URL',
  );
  const supabasePublicKey = firstValue(
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY',
  );

  return {
    plugins: [react()],
    server: { host: '0.0.0.0' },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(supabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(supabasePublicKey),
    },
  };
});
