import { useState, type MouseEvent } from "react";
import { Play } from "lucide-react";
import TrailerModal from "./TrailerModal";
import { isTmdbId, type Trailer } from "../lib/api";
import { useToast } from "../lib/toast-context";
import { loadTrailer, prefetchTrailer, useTrailerLookup } from "../lib/trailers";
import { useTitleState } from "../lib/user-title-state";
import type { Title } from "../mock/titles";

interface TrailerButtonProps {
  title: Title;
  /** poster = pill over a poster, compact = icon only, button = small ghost button. */
  variant?: "poster" | "compact" | "button";
  /** Called when the trailer actually opens (recommendations record it). */
  onOpen?: () => void;
  onClose?: () => void;
}

/** "▶ Trailer". Looks the trailer up lazily (hover, focus or click), and shows
 * "No trailer available" instead once we know there isn't one. */
export default function TrailerButton({ title, variant = "button", onOpen, onClose }: TrailerButtonProps) {
  const { entry } = useTitleState(title.id);
  // For a series they're partway through, try that season's trailer first.
  const season = title.id.startsWith("tv-") ? entry?.seasonNumber : null;
  const lookup = useTrailerLookup(title.id, season);
  const { showToast } = useToast();
  const [open, setOpen] = useState<Trailer | null>(null);
  const [busy, setBusy] = useState(false);

  if (!isTmdbId(title.id)) return null;

  if (lookup.status === "none") {
    return <span className={`no-trailer no-trailer-${variant}`}>No trailer available</span>;
  }

  async function handleClick(e: MouseEvent) {
    e.stopPropagation();
    setBusy(true);
    try {
      const trailer = await loadTrailer(title.id, season);
      if (trailer) {
        setOpen(trailer);
        onOpen?.();
      }
    } catch {
      showToast({ message: "Couldn't load the trailer. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  }

  const prefetch = () => prefetchTrailer(title.id, season);
  const common = {
    type: "button" as const,
    onClick: handleClick,
    onMouseEnter: prefetch,
    onFocus: prefetch,
    disabled: busy,
    "aria-label": `Play trailer for ${title.name}`,
  };

  return (
    <>
      {variant === "compact" ? (
        <button {...common} className="icon-button" title="Trailer">
          <Play size={16} />
        </button>
      ) : variant === "poster" ? (
        <button {...common} className="card-trailer-button">
          <Play size={13} fill="currentColor" /> <span className="card-trailer-label">Trailer</span>
        </button>
      ) : (
        <button {...common} className="btn btn-ghost btn-sm">
          <Play size={15} /> Trailer
        </button>
      )}
      {open && (
        <TrailerModal
          title={title}
          trailer={open}
          onClose={() => {
            setOpen(null);
            onClose?.();
          }}
        />
      )}
    </>
  );
}
