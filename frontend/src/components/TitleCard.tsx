import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Pencil, Plus } from "lucide-react";
import AvailabilityBadge from "./AvailabilityBadge";
import Poster from "./Poster";
import TitleStatusBadge from "./TitleStatusBadge";
import TrailerButton from "./TrailerButton";
import { useLogPanel } from "../lib/log-panel-context";
import { titlePath } from "../lib/titles";
import { prefetchTrailer } from "../lib/trailers";
import { useTitleState } from "../lib/user-title-state";
import { KIND_LABEL, type Title } from "../mock/titles";

interface TitleCardProps {
  title: Title;
  /** Small badge shown on top of the poster, e.g. "New episode". */
  badge?: ReactNode;
  /** Shows a "+ Log" / "Update" button on the poster (on hover on desktop, always on touch screens). */
  loggable?: boolean;
  /** Shows the "Watching · S2 E5" style badge for logged titles. Off where the card already says it. */
  showState?: boolean;
  /** Shows "▶ Trailer" on the poster (same hover rules as "+ Log"). */
  trailer?: boolean;
  /** Called when a trailer is opened from this card. */
  onTrailerOpen?: () => void;
  onTrailerClose?: () => void;
  /** Extra content under the title name: progress, reason, buttons, etc. */
  children?: ReactNode;
}

export default function TitleCard({
  title,
  badge,
  loggable = true,
  showState = true,
  trailer = true,
  onTrailerOpen,
  onTrailerClose,
  children,
}: TitleCardProps) {
  const { openLogPanel } = useLogPanel();
  const { entry } = useTitleState(title.id);
  const logged = entry !== null;
  const path = titlePath(title.id);
  const season = title.id.startsWith("tv-") ? entry?.seasonNumber : null;
  // Look the trailer up lazily, when someone shows interest in the card.
  const prefetch = trailer ? () => prefetchTrailer(title.id, season) : undefined;

  return (
    <article className="title-card" onMouseEnter={prefetch} onFocusCapture={prefetch}>
      <div className="title-card-poster">
        {path ? (
          // The name below is the same link, so keyboards and screen readers only need that one.
          <Link to={path} tabIndex={-1} aria-hidden="true">
            <Poster title={title} />
          </Link>
        ) : (
          <Poster title={title} />
        )}
        {(logged || badge) && (
          <div className="title-card-badge">
            {logged && (
              <span className="logged-check" title="In your log" aria-label="In your log">
                <Check size={13} strokeWidth={3} />
              </span>
            )}
            {badge}
          </div>
        )}
        {trailer && (
          <div className="card-trailer">
            <TrailerButton title={title} variant="poster" onOpen={onTrailerOpen} onClose={onTrailerClose} />
          </div>
        )}
        {loggable && (
          <button
            type="button"
            className="card-log-button"
            onClick={() => openLogPanel(title)}
            aria-label={logged ? `Update ${title.name}` : `Log ${title.name}`}
          >
            {logged ? (
              <>
                <Pencil size={13} /> Update
              </>
            ) : (
              <>
                <Plus size={15} /> Log
              </>
            )}
          </button>
        )}
      </div>
      <div className="title-card-body">
        <h3 className="title-card-name">{path ? <Link to={path}>{title.name}</Link> : title.name}</h3>
        <p className="title-card-meta">
          {[KIND_LABEL[title.kind], title.year, title.genres.slice(0, 2).join(", ")].filter(Boolean).join(" · ")}
        </p>
        {showState && <TitleStatusBadge titleId={title.id} />}
        <AvailabilityBadge titleId={title.id} />
        {children}
      </div>
    </article>
  );
}
