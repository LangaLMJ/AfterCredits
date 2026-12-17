import SaveIndicator from "../SaveIndicator";
import type { Profile } from "../../lib/db";
import { useSaveState } from "../../lib/hooks";
import type { NotificationType } from "../../lib/notifications";
import { useProfile } from "../../lib/profile-context";

const OPTIONS: { type: NotificationType; label: string; description: string }[] = [
  { type: "new_episode", label: "New episodes", description: "When a show you're watching has episodes you haven't seen." },
  { type: "new_season", label: "New seasons", description: "A week before a new season starts, and when it's out." },
  { type: "watchlist_release", label: "Watchlist releases", description: "When something on your watchlist comes out." },
  {
    type: "now_on_service",
    label: "On my services",
    description: "When something on your watchlist comes to one of your streaming services.",
  },
];

export default function NotificationsSection({ profile }: { profile: Profile }) {
  const { update } = useProfile();
  const save = useSaveState();
  const prefs = profile.notificationPrefs;

  return (
    <div className="settings-card">
      <h3 className="settings-card-title">Notify me about</h3>
      <p className="muted small">These show up under the bell at the top of the page.</p>
      {OPTIONS.map(({ type, label, description }) => (
        <label key={type} className="switch notification-pref">
          <input
            type="checkbox"
            role="switch"
            checked={prefs[type]}
            disabled={save.status === "saving"}
            onChange={(e) => {
              const on = e.target.checked;
              void save.run(() => update({ notificationPrefs: { ...prefs, [type]: on } }));
            }}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>
            {label}
            <span className="muted small">{description}</span>
          </span>
        </label>
      ))}
      <SaveIndicator status={save.status} error={save.error} />
    </div>
  );
}
