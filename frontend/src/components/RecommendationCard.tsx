import { useCallback, useRef, useState } from "react";
import { Ban, Eye, MoreHorizontal, Sparkles, ThumbsDown, ThumbsUp, type LucideIcon } from "lucide-react";
import TitleCard from "./TitleCard";
import WatchlistButton from "./WatchlistButton";
import { useClickOutside, useEscape } from "../lib/hooks";
import type { Feedback, Recommendation } from "../lib/recommendations";

interface RecommendationCardProps {
  rec: Recommendation;
  onFeedback: (rec: Recommendation, feedback: Feedback) => void;
  onAlreadySeen: (rec: Recommendation) => void;
  /** Any click on the card (logging, watchlist, menu): recorded as "clicked". */
  onInteract: (rec: Recommendation) => void;
  onTrailer: (rec: Recommendation) => void;
  disabled?: boolean;
}

const MENU: { label: string; icon: LucideIcon; action: Feedback | "seen" }[] = [
  { label: "More like this", icon: ThumbsUp, action: "more_like_this" },
  { label: "Less like this", icon: ThumbsDown, action: "less_like_this" },
  { label: "Not interested", icon: Ban, action: "not_interested" },
  { label: "Already seen", icon: Eye, action: "seen" },
];

function CardMenu({
  rec,
  onFeedback,
  onAlreadySeen,
  disabled,
}: Omit<RecommendationCardProps, "onInteract" | "onTrailer">) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(rootRef, close, open);
  useEscape(close, open);

  return (
    <div className="card-menu" ref={rootRef}>
      <button
        type="button"
        className="card-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More options for ${rec.title.name}`}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className="menu card-menu-list" role="menu">
          {MENU.map(({ label, icon: Icon, action }) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                close();
                if (action === "seen") onAlreadySeen(rec);
                else onFeedback(rec, action);
              }}
            >
              <Icon size={16} /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function RecommendationCard({
  rec,
  onFeedback,
  onAlreadySeen,
  onInteract,
  onTrailer,
  disabled,
}: RecommendationCardProps) {
  return (
    <div className="rec-card" onClickCapture={() => onInteract(rec)}>
      <TitleCard
        title={rec.title}
        onTrailerOpen={() => onTrailer(rec)}
        badge={<CardMenu rec={rec} onFeedback={onFeedback} onAlreadySeen={onAlreadySeen} disabled={disabled} />}
      >
        {rec.isExploration && <span className="explore-label">Something different</span>}
        <div className="rec-reasons">
          {rec.reasons
            .filter((r) => r !== "Something different")
            .map((reason) => (
              <p key={reason} className="rec-reason">
                <Sparkles size={14} aria-hidden="true" /> <span>{reason}</span>
              </p>
            ))}
        </div>
        <WatchlistButton titleId={rec.title.id} />
      </TitleCard>
    </div>
  );
}

export function RecommendationSkeleton() {
  return (
    <div className="title-card skeleton-card" aria-hidden="true">
      <div className="skeleton skeleton-poster" />
      <div className="title-card-body">
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-line short" />
        <div className="skeleton skeleton-line" />
      </div>
    </div>
  );
}
