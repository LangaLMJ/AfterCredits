import { KIND_PLURAL, type TitleKind } from "../mock/titles";

interface FormatChipsProps {
  /** The formats to offer, after "All". */
  formats: TitleKind[];
  /** null = All. */
  value: TitleKind | null;
  onChange: (value: TitleKind | null) => void;
  counts?: Record<TitleKind | "all", number>;
  /** What the control filters, for screen readers. */
  label: string;
}

/** "All · Movies · Series · Anime" segmented control (dashboard, watchlist and search). */
export default function FormatChips({ formats, value, onChange, counts, label }: FormatChipsProps) {
  return (
    <div className="format-chips" role="group" aria-label={label}>
      {[null, ...formats].map((format) => (
        <button
          key={format ?? "all"}
          type="button"
          className={`segment${value === format ? " segment-active" : ""}`}
          aria-pressed={value === format}
          onClick={() => onChange(format)}
        >
          {format ? KIND_PLURAL[format] : "All"}
          {counts && <span className="option-count"> {counts[format ?? "all"]}</span>}
        </button>
      ))}
    </div>
  );
}
