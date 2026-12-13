import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import LogTitleButton from "./LogTitleButton";
import WatchlistButton from "./WatchlistButton";
import type { Trailer } from "../lib/api";
import { loadYouTubeApi, recordTrailerView, updateTrailerView, type YTPlayer } from "../lib/trailers";
import { KIND_LABEL, type Title } from "../mock/titles";

/** Watching this long counts as a (weak) taste signal. */
const TRAILER_MIN_SECONDS = 10;

interface TrailerModalProps {
  title: Title;
  trailer: Trailer;
  onClose: () => void;
}

/** A YouTube trailer in a modal. The iframe only exists while the modal is open,
 * so nothing loads with the page, and closing it stops the video. */
export default function TrailerModal({ title, trailer, onClose }: TrailerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  // Count seconds actually played (YouTube IFrame API); 10+ seconds saves a trailer view.
  useEffect(() => {
    let cancelled = false;
    let player: YTPlayer | null = null;
    let timer: number | undefined;
    let seconds = 0;
    let view: Promise<number> | null = null;
    const warn = (err: unknown) => console.warn("Trailer tracking:", err);

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled || !iframeRef.current) return;
        player = new YT.Player(iframeRef.current, {
          events: {
            onStateChange: ({ data }) => {
              window.clearInterval(timer);
              timer = undefined;
              if (data !== YT.PlayerState.PLAYING) return;
              timer = window.setInterval(() => {
                seconds += 1;
                if (seconds >= TRAILER_MIN_SECONDS && !view) {
                  view = recordTrailerView(title.id, seconds);
                  view.catch(warn);
                }
              }, 1000);
            },
          },
        });
      })
      .catch(warn);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      // Save the final watch time. (No player.destroy(): React removes the iframe itself.)
      view?.then((id) => updateTrailerView(id, seconds)).catch(warn);
      void player;
    };
  }, [title.id]);

  const close = () => dialogRef.current?.close();
  const origin = encodeURIComponent(window.location.origin);

  return (
    <dialog
      ref={dialogRef}
      className="trailer-modal"
      aria-labelledby="trailer-modal-title"
      // This can open inside another dialog (the log panel) or a clickable card:
      // keep its events to itself so it doesn't close or trigger them.
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onCancel={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close(); // backdrop
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="trailer-header">
        <div>
          <h2 id="trailer-modal-title" className="trailer-title">{title.name}</h2>
          <p className="search-result-meta">
            <span className="type-badge type-badge-inline">{KIND_LABEL[title.kind]}</span>
            {title.year && <span>{title.year}</span>}
            <span className="muted">{trailer.name}</span>
          </p>
        </div>
        <button type="button" className="icon-button" aria-label="Close trailer" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="trailer-frame">
        <iframe
          ref={iframeRef}
          src={`https://www.youtube-nocookie.com/embed/${trailer.youtubeKey}?autoplay=1&enablejsapi=1&rel=0&origin=${origin}`}
          title={`${title.name}: ${trailer.name}`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      </div>
      <div className="trailer-actions">
        <LogTitleButton title={title} onBeforeOpen={close} />
        <WatchlistButton titleId={title.id} />
      </div>
    </dialog>
  );
}
