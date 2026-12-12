import { useState, type FormEvent } from "react";
import AvatarEditor from "./AvatarEditor";
import FormField from "../FormField";
import SaveIndicator from "../SaveIndicator";
import { useAuth } from "../../lib/auth-context";
import type { Profile } from "../../lib/db";
import { useSaveState } from "../../lib/hooks";
import { useProfile } from "../../lib/profile-context";

export default function AccountSection({ profile }: { profile: Profile }) {
  const { session } = useAuth();
  const { update } = useProfile();
  const [name, setName] = useState(profile.username);
  const [nameError, setNameError] = useState("");
  const save = useSaveState();

  function saveName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 3) {
      setNameError("Display name must be at least 3 characters.");
      return;
    }
    setNameError("");
    save.run(() => update({ username: trimmed }));
  }

  return (
    <>
      <div className="settings-card">
        <h3 className="settings-card-title">Profile photo</h3>
        <AvatarEditor />
      </div>

      <form className="settings-card" onSubmit={saveName} noValidate>
        <h3 className="settings-card-title">Display name</h3>
        <FormField
          label="Display name"
          name="displayName"
          autoComplete="nickname"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={nameError}
        />
        <div className="settings-card-footer">
          <SaveIndicator status={save.status} error={save.error} />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={save.status === "saving" || name.trim() === profile.username}
          >
            Save name
          </button>
        </div>
      </form>

      <div className="settings-card">
        <h3 className="settings-card-title">Sign-in details</h3>
        <FormField label="Email" name="email" type="email" value={session?.user.email ?? ""} readOnly />
        <p className="muted small">Your email can't be changed here yet.</p>
        <div className="settings-card-footer">
          {/* TODO: change password (supabase.auth.updateUser({ password })) with re-authentication. */}
          <button type="button" className="btn btn-ghost btn-sm" disabled title="Coming soon">
            Change password
          </button>
          <span className="muted small">Coming soon</span>
        </div>
      </div>
    </>
  );
}
