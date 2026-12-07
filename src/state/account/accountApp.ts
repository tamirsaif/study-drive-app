import { createDemoBackend } from './demoBackend';
import { createAccount, type Account } from './store';
import { createSupabaseBackend } from './supabaseBackend';

/**
 * The app's one account, created on first use. Supabase when .env.local has its
 * settings; demo accounts in this browser during development; otherwise none, and the
 * account button is hidden.
 */

let instance: Account | null | undefined;

export function appAccount(): Account | null {
  if (instance !== undefined) return instance;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (url && key) instance = createAccount(createSupabaseBackend(url, key));
  else if (import.meta.env.DEV) instance = createAccount(createDemoBackend(window.localStorage));
  else instance = null;
  void instance?.start();
  return instance;
}
