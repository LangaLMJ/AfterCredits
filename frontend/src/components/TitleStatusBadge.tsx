import type { LogEntry } from "../lib/log";
import { OPINION_ICON, OPINION_LABEL } from "../lib/opinions";
import { BUCKET_LABEL } from "../lib/series";
import { useTitleState } from "../lib/user-title-state";

function statusLabel(entry: LogEntry): string {
  switch (entry.status) {
    case "watching":
      if (entry.seasonNumber != null && entry.episodeNumber != null) {
        return `Watching · S${entry.seasonNumber} E${entry.episodeNumber}`;
      }
      return entry.progressBucket ? `Watching · ${BUCKET_LABEL[entry.progressBucket]}` : "Watching";
    case "finished":
      return entry.opinion ? `Finished · ${OPINION_LABEL[entry.opinion]}` : "Finished";
    case "dropped":
      return "Dropped";
    default:
      // Onboarding picks: just what they thought of it.
      return entry.opinion ? OPINION_LABEL[entry.opinion] : "Logged";
  }
}

/** "Watching · S2 E5" / "Finished · Loved ♥" / "Dropped" for a logged title; nothing otherwise. */
export default function TitleStatusBadge({ titleId, className = "" }: { titleId: string; className?: string }) {
  const { entry } = useTitleState(titleId);
  if (!entry) return null;
  const Icon = entry.opinion && entry.status !== "watching" && entry.status !== "dropped" ? OPINION_ICON[entry.opinion] : null;
  return (
    <span className={`status-badge status-${entry.status ?? "picked"} ${className}`.trim()}>
      {Icon && <Icon size={12} aria-hidden="true" />}
      {statusLabel(entry)}
    </span>
  );
}
