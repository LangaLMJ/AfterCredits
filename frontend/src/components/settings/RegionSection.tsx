import SaveIndicator from "../SaveIndicator";
import type { Profile } from "../../lib/db";
import { useSaveState } from "../../lib/hooks";
import { useProfile } from "../../lib/profile-context";
import { countryOptions } from "../../lib/region";

export default function RegionSection({ profile }: { profile: Profile }) {
  const { update } = useProfile();
  const save = useSaveState();

  return (
    <>
      <div className="settings-card">
        <h3 className="settings-card-title">Country</h3>
        <p className="muted small">So we can show what's available to stream where you are.</p>
        <label className="field">
          <span className="visually-hidden">Country</span>
          <select
            className="select"
            value={profile.country}
            onChange={(e) => save.run(() => update({ country: e.target.value }))}
            disabled={save.status === "saving"}
          >
            {!profile.country && <option value="">Choose your country</option>}
            {countryOptions(profile.country || undefined).map(({ code, name }) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </label>
        <SaveIndicator status={save.status} error={save.error} />
      </div>

      <div className="settings-card">
        <h3 className="settings-card-title">My services</h3>
        <p className="muted small">
          Pick the streaming services you pay for, and we'll show where to watch first.
        </p>
        {/* TODO: list TMDB watch providers for the user's country and save their choices. */}
        <p className="placeholder-box">Coming soon</p>
      </div>
    </>
  );
}
