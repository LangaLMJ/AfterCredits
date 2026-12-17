import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Tv } from "lucide-react";
import JustWatchCredit from "./JustWatchCredit";
import ScrollRow from "./ScrollRow";
import TitleCard from "./TitleCard";
import WatchlistButton from "./WatchlistButton";
import { isAbortError, type Recommendation } from "../lib/api";
import { errorMessage } from "../lib/db";
import { useLogPanel } from "../lib/log-panel-context";
import { useProfile } from "../lib/profile-context";
import { fetchRecommendations } from "../lib/recommendations";

const COUNT = 12;

interface Loaded {
  /** What it was loaded for. */
  key: string;
  items: Recommendation[];
  error: string;
}

/** Dashboard: recommendations streaming on the user's services. Without services, a card
 * that sends them to Settings. Availability only filters here; it never changes a score. */
export default function WatchTonight() {
  const { profile } = useProfile();
  const { logVersion } = useLogPanel();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const country = profile?.country ?? "";
  const services = profile?.services ?? [];
  const ready = Boolean(country) && services.length > 0;
  const key = [country, services.join(","), logVersion].join("|");

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    fetchRecommendations(COUNT, null, controller.signal, [], true)
      .then(({ items }) => setLoaded({ key, items, error: "" }))
      .catch((err) => !isAbortError(err) && setLoaded({ key, items: [], error: errorMessage(err) }));
    return () => controller.abort();
  }, [ready, key]);

  if (!profile) return null;
  if (!ready) {
    return (
      <section className="dash-section watch-tonight-empty" aria-label="Watch tonight">
        <Tv size={22} className="section-icon" aria-hidden="true" />
        <p>Add your streaming services to see what you can watch tonight</p>
        <Link to="/settings/region" className="btn btn-ghost btn-sm">Add services</Link>
      </section>
    );
  }

  const current = loaded?.key === key ? loaded : null;
  if (!current || current.error || current.items.length === 0) {
    return (
      <section className="dash-section" aria-busy={!current}>
        <h2 className="section-title">Watch tonight</h2>
        {!current ? (
          <p className="muted">Finding what's on your services…</p>
        ) : current.error ? (
          <p className="form-error">Couldn't load what's on your services: {current.error}</p>
        ) : (
          <p className="muted">
            Nothing on your services fits your taste right now.{" "}
            <Link to="/settings/region" className="link">Check your services</Link>
          </p>
        )}
      </section>
    );
  }

  return (
    <ScrollRow title="Watch tonight" footer={<JustWatchCredit titleIds={current.items.map((r) => r.title.id)} />}>
      {current.items.map(({ title }) => (
        <TitleCard key={title.id} title={title}>
          <WatchlistButton titleId={title.id} />
        </TitleCard>
      ))}
    </ScrollRow>
  );
}
