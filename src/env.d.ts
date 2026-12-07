/// <reference types="vite/client" />

/** Settings read from .env.local (see .env.example). Both are optional. */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
