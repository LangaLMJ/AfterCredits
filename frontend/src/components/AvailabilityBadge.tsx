import { useBadge } from "../lib/availability";

/** "On Netflix", "Rent on Apple TV"… for the signed-in user's country. Nothing when unknown. */
export default function AvailabilityBadge({ titleId }: { titleId: string }) {
  const badge = useBadge(titleId);
  if (!badge) return null;
  return (
    <span
      className={`provider-badge${badge.mine ? " provider-badge-mine" : ""}`}
      title={badge.mine ? "On one of your services" : undefined}
    >
      {badge.provider.logoUrl && <img src={badge.provider.logoUrl} alt="" loading="lazy" />}
      {badge.label}
    </span>
  );
}
