import { Link } from "react-router-dom";
import { ArrowRight, ListPlus, Sparkles, Wand2 } from "lucide-react";
import Navbar from "../components/Navbar";
import PosterStack from "../components/PosterStack";

const FEATURES = [
  {
    icon: ListPlus,
    title: "Log what you watch",
    body: "Movies, series and anime in one place. Mark each as watching, finished or dropped, and say how it landed.",
  },
  {
    icon: Wand2,
    title: "It learns your taste",
    body: "AfterCredits looks at what you keep choosing and finishing, not just genres, to work out what you enjoy.",
  },
  {
    icon: Sparkles,
    title: "Get picks that fit",
    body: "Recommendations across every format, each with a reason, getting sharper the more you log.",
  },
];

const CURRENT_YEAR = new Date().getFullYear();

export default function Landing() {
  return (
    <>
      <Navbar variant="public" />
      <main>
        <section className="hero container">
          <div>
            <span className="eyebrow">Movies · Series · Anime</span>
            <h1>
              Recommendations that learn what you <span className="gradient-text">actually</span> like
            </h1>
            <p className="muted">
              Tell AfterCredits what you watch. It picks up on the patterns and finds your next favourite.
            </p>
            <div className="hero-actions">
              <Link to="/register" className="btn btn-primary btn-lg">
                Create a free account <ArrowRight size={18} />
              </Link>
              <Link to="/signin" className="btn btn-ghost btn-lg">I already have one</Link>
            </div>
          </div>
          <div className="hero-art">
            <PosterStack />
          </div>
        </section>

        <section className="features container" aria-label="How it works">
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <div key={title} className="feature">
              <div className="feature-icon"><Icon size={22} /></div>
              <h3>{title}</h3>
              <p className="muted">{body}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="footer">
        <div className="container muted">© {CURRENT_YEAR} AfterCredits</div>
      </footer>
    </>
  );
}
