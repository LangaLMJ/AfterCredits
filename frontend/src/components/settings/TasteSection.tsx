import { useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import ConfirmDialog from "../ConfirmDialog";
import SaveIndicator from "../SaveIndicator";
import { ALL_FORMATS, errorMessage, type Profile } from "../../lib/db";
import { useSaveState } from "../../lib/hooks";
import { useLogPanel } from "../../lib/log-panel-context";
import { useProfile } from "../../lib/profile-context";
import { useToast } from "../../lib/toast-context";
import type { TitleKind } from "../../mock/titles";

const FORMAT_LABEL: Record<TitleKind, string> = { movie: "Movies", series: "Series", anime: "Anime" };

// TMDB genre names, so they line up with what titles are tagged with.
const GENRES = [
  "Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy",
  "History", "Horror", "Kids", "Music", "Mystery", "Reality", "Romance", "Science Fiction", "Thriller",
  "War", "Western",
];

export default function TasteSection({ profile }: { profile: Profile }) {
  const { update, setTasteReset } = useProfile();
  const { bumpLogVersion } = useLogPanel();
  const { showToast } = useToast();
  const formatsSave = useSaveState();
  const genresSave = useSaveState();
  const [formatError, setFormatError] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  function toggleFormat(format: TitleKind) {
    const next = profile.formats.includes(format)
      ? profile.formats.filter((f) => f !== format)
      : [...profile.formats, format];
    if (next.length === 0) {
      setFormatError("Keep at least one format.");
      return;
    }
    setFormatError("");
    formatsSave.run(() => update({ formats: ALL_FORMATS.filter((f) => next.includes(f)) }));
  }

  function toggleGenre(genre: string) {
    const next = profile.neverShow.includes(genre)
      ? profile.neverShow.filter((g) => g !== genre)
      : [...profile.neverShow, genre];
    // TODO: hide never_show genres from recommendations and search results.
    genresSave.run(() => update({ neverShow: next }));
  }

  async function resetTaste() {
    const previous = profile.tasteResetAt;
    setConfirmReset(false);
    setResetting(true);
    try {
      await setTasteReset("now");
      showToast({
        message: "Taste reset",
        action: {
          label: "Undo",
          onClick: () => {
            setTasteReset(previous)
              .then(bumpLogVersion) // the dashboard reloads if they've gone there meanwhile
              .catch((err) => showToast({ message: `Couldn't undo: ${errorMessage(err)}` }));
          },
        },
      });
    } catch (err) {
      showToast({ message: `Couldn't reset your taste: ${errorMessage(err)}` });
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <div className="settings-card">
        <h3 className="settings-card-title">Formats</h3>
        <p className="muted small">What you watch. Search, onboarding and your dashboard only show these.</p>
        <div className="toggle-list">
          {ALL_FORMATS.map((format) => {
            const on = profile.formats.includes(format);
            return (
              <button
                key={format}
                type="button"
                className={`chip chip-toggle${on ? " chip-active" : ""}`}
                aria-pressed={on}
                onClick={() => toggleFormat(format)}
                disabled={formatsSave.status === "saving"}
              >
                {on && <Check size={15} />} {FORMAT_LABEL[format]}
              </button>
            );
          })}
        </div>
        {formatError && <p className="form-error" role="alert">{formatError}</p>}
        <SaveIndicator status={formatsSave.status} error={formatsSave.error} />
      </div>

      <div className="settings-card">
        <h3 className="settings-card-title">Never show me</h3>
        <p className="muted small">Genres you never want recommended.</p>
        <div className="toggle-list">
          {GENRES.map((genre) => {
            const on = profile.neverShow.includes(genre);
            return (
              <button
                key={genre}
                type="button"
                className={`chip chip-toggle${on ? " chip-never" : ""}`}
                aria-pressed={on}
                onClick={() => toggleGenre(genre)}
                disabled={genresSave.status === "saving"}
              >
                {genre}
              </button>
            );
          })}
        </div>
        <SaveIndicator status={genresSave.status} error={genresSave.error} />
      </div>

      <div className="settings-card">
        <h3 className="settings-card-title">Reset learned taste</h3>
        <p className="muted small">
          Start fresh: AfterCredits forgets what it has learned from your history. Your watch log stays.
        </p>
        <div className="settings-card-footer">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(true)} disabled={resetting}>
            <RotateCcw size={16} /> Reset learned taste
          </button>
        </div>
        {profile.tasteResetAt && (
          <p className="muted small last-reset">
            Last reset: {new Date(profile.tasteResetAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset your learned taste?"
        confirmLabel="Reset taste"
        onConfirm={() => void resetTaste()}
        onCancel={() => setConfirmReset(false)}
      >
        Your log stays in My log, but recommendations will start fresh from what you log next.
      </ConfirmDialog>
    </>
  );
}
