import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** False until frontend/.env.local has the Supabase URL and key; the app shows setup steps instead. */
export const isSupabaseConfigured = Boolean(url && anonKey);

// Placeholders keep the import from crashing before setup; nothing calls Supabase until it's configured.
export const supabase = createClient(url ?? "http://localhost:54321", anonKey ?? "not-configured");
