import { Link } from "react-router-dom";
import { X } from "lucide-react";
import type { SearchChip } from "../lib/api";
import { useProfile } from "../lib/profile-context";

interface SearchChipsProps {
  chips: SearchChip[];
  /** Searches again without this chip. */
  onRemove: (key: string) => void;
  /** Runs when the user follows the link to Settings. */
  onLeave?: () => void;
  disabled?: boolean;
}

/** "Results for: Horror ✕ · Movies ✕": how the search was understood. Also says so when it asks
 * for a genre the user chose never to see. */
export default function SearchChips({ chips, onRemove, onLeave, disabled }: SearchChipsProps) {
  const { profile } = useProfile();
  if (chips.length === 0) return null;
  const hidden = chips.filter(({ key, label }) => key.startsWith("genre:") && profile?.neverShow.includes(label));
  return (
    <div className="search-chips" role="group" aria-label="Results for">
      <span className="muted">Results for:</span>
      {chips.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          className="chip search-chip"
          aria-label={`Remove ${label} to widen the search`}
          title={`Remove ${label} to widen the search`}
          disabled={disabled}
          // Keeps the cursor in the search box.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onRemove(key)}
        >
          {label} <X size={13} />
        </button>
      ))}
      {hidden.length > 0 && (
        <p className="search-hidden-note muted">
          {hidden.map(({ label }) => label).join(" and ")} {hidden.length > 1 ? "are" : "is"} in your “Never show me”
          list. <Link to="/settings/taste" onClick={onLeave}>Change it in Settings</Link>
        </p>
      )}
    </div>
  );
}
