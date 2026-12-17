import { useEffect, useState } from "react";
import JustWatchCredit from "./JustWatchCredit";
import ScrollRow from "./ScrollRow";
import TitleCard from "./TitleCard";
import { loadTitles } from "../lib/notifications";
import { bySoonest, isReleased, upcomingLabel } from "../lib/releases";
import { useWatchlistReleases } from "../lib/watchlist-releases";
import type { Title, TitleKind } from "../mock/titles";

/** Dashboard row: every watchlist title that isn't out yet, soonest first. Hidden when there are none. */
export default function ComingUpRow({ formats }: { formats: TitleKind[] }) {
  const { idList, releaseOf, today, loading } = useWatchlistReleases();
  const [titles, setTitles] = useState<Map<string, Title>>(new Map());

  const coming = (loading ? [] : idList)
    .flatMap((id) => {
      const release = releaseOf(id);
      return release && !isReleased(release, today) ? [{ id, release }] : [];
    })
    .sort((a, b) => bySoonest(a.release, b.release));
  const idsKey = coming.map((c) => c.id).join(",");

  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    void loadTitles(idsKey.split(",")).then((found) => !cancelled && setTitles(found));
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  const cards = coming.flatMap(({ id, release }) => {
    const title = titles.get(id);
    return title && formats.includes(title.kind) ? [{ title, release }] : [];
  });
  if (cards.length === 0) return null;

  return (
    <ScrollRow
      title="Coming up from your watchlist"
      footer={<JustWatchCredit titleIds={cards.map((c) => c.title.id)} />}
    >
      {cards.map(({ title, release }) => (
        <TitleCard key={title.id} title={title}>
          <span className="release-badge">{upcomingLabel(release, today)}</span>
        </TitleCard>
      ))}
    </ScrollRow>
  );
}
