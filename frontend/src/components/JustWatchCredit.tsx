import { useAnyBadge } from "../lib/availability";

/** Required credit for TMDB's streaming data. Under a list, it shows once any title in it has a badge. */
export default function JustWatchCredit({ titleIds, always = false }: { titleIds?: string[]; always?: boolean }) {
  const anyBadge = useAnyBadge(always ? [] : (titleIds ?? []));
  if (!always && !anyBadge) return null;
  return <p className="justwatch-credit">Streaming data by JustWatch</p>;
}
