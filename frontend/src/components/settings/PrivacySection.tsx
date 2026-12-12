import { useNavigate } from "react-router-dom";
import { Download, LogOut, Trash2 } from "lucide-react";
import SaveIndicator from "../SaveIndicator";
import { useSaveState } from "../../lib/hooks";
import { supabase } from "../../lib/supabase";

export default function PrivacySection() {
  const navigate = useNavigate();
  const signOutState = useSaveState();

  async function signOut() {
    const ok = await signOutState.run(async () => {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    });
    if (ok) navigate("/");
  }

  return (
    <>
      <div className="settings-card">
        <h3 className="settings-card-title">Sign out</h3>
        <p className="muted small">Sign out of AfterCredits on this device.</p>
        <div className="settings-card-footer">
          <button type="button" className="btn btn-ghost btn-sm" onClick={signOut} disabled={signOutState.status === "saving"}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
        {signOutState.status === "error" && <SaveIndicator status={signOutState.status} error={signOutState.error} />}
      </div>

      <div className="settings-card">
        <h3 className="settings-card-title">Download my data</h3>
        <p className="muted small">Get a copy of your profile and watch log.</p>
        <div className="settings-card-footer">
          {/* TODO: export profile + watch_log as JSON/CSV. */}
          <button type="button" className="btn btn-ghost btn-sm" disabled title="Coming soon">
            <Download size={16} /> Download my data
          </button>
          <span className="muted small">Coming soon</span>
        </div>
      </div>

      <div className="settings-card settings-card-danger">
        <h3 className="settings-card-title">Delete account</h3>
        <p className="muted small">Permanently delete your account, profile, photo and watch log.</p>
        <div className="settings-card-footer">
          {/* TODO: needs a server-side function (service role) to delete the auth user; add a confirmation step. */}
          <button type="button" className="btn btn-danger btn-sm" disabled title="Coming soon">
            <Trash2 size={16} /> Delete account
          </button>
          <span className="muted small">Coming soon</span>
        </div>
      </div>
    </>
  );
}
