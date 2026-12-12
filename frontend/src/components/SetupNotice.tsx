/** Shown instead of the app until frontend/.env.local has the Supabase settings. */
export default function SetupNotice() {
  return (
    <main className="container setup">
      <h1>Connect Supabase</h1>
      <p className="muted">AfterCredits needs your Supabase project details before it can run.</p>
      <ol>
        <li>
          Copy <code>frontend/.env.example</code> to <code>frontend/.env.local</code>.
        </li>
        <li>
          Fill in <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> from your project's API
          settings.
        </li>
        <li>
          Run <code>supabase/migrations/20261211000000_init.sql</code> in the Supabase SQL Editor.
        </li>
        <li>Restart <code>npm run dev</code>.</li>
      </ol>
    </main>
  );
}
