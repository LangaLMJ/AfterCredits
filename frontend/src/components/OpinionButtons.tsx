import type { ReactNode } from "react";
import { Heart, Meh, ThumbsDown, ThumbsUp } from "lucide-react";
import type { Opinion } from "../mock/titles";

const OPINIONS: { value: Opinion; label: string; icon: ReactNode }[] = [
  { value: "disliked", label: "Not for me", icon: <ThumbsDown size={18} /> },
  { value: "neutral", label: "It's OK", icon: <Meh size={18} /> },
  { value: "liked", label: "Liked", icon: <ThumbsUp size={18} /> },
  { value: "loved", label: "Loved", icon: <Heart size={18} /> },
];

interface OpinionButtonsProps {
  value: Opinion | null;
  /** Called with null when the selected opinion is clicked again (it's optional). */
  onChange: (opinion: Opinion | null) => void;
  disabled?: boolean;
  /** Group label, e.g. "So far?" */
  label: string;
}

/** Optional four-way rating: Not for me / It's OK / Liked / Loved. */
export default function OpinionButtons({ value, onChange, disabled, label }: OpinionButtonsProps) {
  return (
    <div className="opinion-buttons" role="group" aria-label={label}>
      {OPINIONS.map(({ value: option, label: optionLabel, icon }) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            className={`opinion-button opinion-${option}${active ? " opinion-active" : ""}`}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(active ? null : option)}
          >
            {icon}
            <span>{optionLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
