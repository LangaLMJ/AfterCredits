import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Clapperboard, MapPin, Sparkles, Tv } from "lucide-react";
import type { TitleKind } from "../../mock/titles";
import { countryName, countryOptions } from "../../lib/region";

const FORMAT_OPTIONS: { value: TitleKind; label: string; description: string; icon: ReactNode }[] = [
  { value: "movie", label: "Movies", description: "From blockbusters to indie gems", icon: <Clapperboard size={26} /> },
  { value: "series", label: "Series", description: "TV shows and limited series", icon: <Tv size={26} /> },
  { value: "anime", label: "Anime", description: "Japanese animation, series and films", icon: <Sparkles size={26} /> },
];

interface FormatStepProps {
  formats: Set<TitleKind>;
  onToggleFormat: (format: TitleKind) => void;
  country: string;
  onCountryChange: (country: string) => void;
  onContinue: () => void;
}

export default function FormatStep({ formats, onToggleFormat, country, onCountryChange, onContinue }: FormatStepProps) {
  const [editingRegion, setEditingRegion] = useState(false);

  return (
    <section className="onboarding-step">
      <p className="eyebrow">Step 1 of 2</p>
      <h1 className="onboarding-title">What do you watch?</h1>
      <p className="muted onboarding-subtitle">Pick all that apply. You can change this later.</p>

      <div className="format-grid">
        {FORMAT_OPTIONS.map(({ value, label, description, icon }) => {
          const selected = formats.has(value);
          return (
            <button
              key={value}
              type="button"
              className={`format-card${selected ? " format-card-selected" : ""}`}
              aria-pressed={selected}
              onClick={() => onToggleFormat(value)}
            >
              <span className="format-check" aria-hidden="true">{selected && <Check size={14} />}</span>
              <span className="format-icon">{icon}</span>
              <span className="format-label">{label}</span>
              <span className="format-desc">{description}</span>
            </button>
          );
        })}
      </div>

      <div className="region">
        <p className="region-line">
          <MapPin size={16} className="region-icon" />
          Region: <strong>{countryName(country)}</strong>
          <span aria-hidden="true">·</span>
          <button type="button" className="link-button" onClick={() => setEditingRegion((v) => !v)}>
            {editingRegion ? "Done" : "Change"}
          </button>
        </p>
        {editingRegion && (
          <select
            className="region-select"
            aria-label="Country"
            value={country}
            onChange={(e) => onCountryChange(e.target.value)}
          >
            {countryOptions(country).map(({ code, name }) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        )}
        <p className="muted region-note">So we can show what's available to stream where you are.</p>
      </div>

      <div className="onboarding-actions">
        <Link to="/dashboard" className="link-muted">Skip for now</Link>
        <button type="button" className="btn btn-primary btn-lg" disabled={formats.size === 0} onClick={onContinue}>
          Continue <ArrowRight size={18} />
        </button>
      </div>
      {formats.size === 0 && <p className="muted onboarding-hint">Choose at least one to continue.</p>}
    </section>
  );
}
