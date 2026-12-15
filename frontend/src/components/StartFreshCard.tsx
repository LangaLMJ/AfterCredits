import { Link } from "react-router-dom";
import { MIN_PICKS } from "../lib/db";

/** Shown on the dashboard after a taste reset, until there's something new to learn from. */
export default function StartFreshCard() {
  return (
    <section className="dash-section still-watching" aria-label="Start fresh">
      <div className="still-watching-card">
        <p>
          <strong>Start fresh:</strong> pick {MIN_PICKS} titles you've enjoyed
        </p>
        <Link to="/onboarding?fresh=1" className="btn btn-primary btn-sm">Pick titles</Link>
      </div>
    </section>
  );
}
