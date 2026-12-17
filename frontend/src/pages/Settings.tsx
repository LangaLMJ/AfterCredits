import { Navigate, NavLink, useParams } from "react-router-dom";
import { Bell, MapPin, ShieldCheck, Sparkles, User } from "lucide-react";
import Navbar from "../components/Navbar";
import AccountSection from "../components/settings/AccountSection";
import NotificationsSection from "../components/settings/NotificationsSection";
import PrivacySection from "../components/settings/PrivacySection";
import RegionSection from "../components/settings/RegionSection";
import TasteSection from "../components/settings/TasteSection";
import { useProfile } from "../lib/profile-context";

const SECTIONS = [
  { id: "account", label: "Account", icon: User },
  { id: "taste", label: "Taste and formats", icon: Sparkles },
  { id: "region", label: "Streaming and region", icon: MapPin },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "privacy", label: "Privacy and data", icon: ShieldCheck },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export default function Settings() {
  const { section = "account" } = useParams();
  const { profile, loading, error } = useProfile();
  const current = SECTIONS.find((s) => s.id === section);

  if (!current) return <Navigate to="/settings/account" replace />;

  return (
    <>
      <Navbar variant="app" />
      <main className="settings container">
        <h1 className="dash-title">Settings</h1>
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Settings sections">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <NavLink
                key={id}
                to={`/settings/${id}`}
                className={() => `settings-nav-link${id === current.id ? " settings-nav-active" : ""}`}
                aria-current={id === current.id ? "page" : undefined}
              >
                <Icon size={18} /> {label}
              </NavLink>
            ))}
          </nav>

          <section className="settings-panel" aria-labelledby="settings-heading">
            <h2 id="settings-heading" className="settings-heading">{current.label}</h2>
            {loading ? (
              <p className="muted">Loading…</p>
            ) : error || !profile ? (
              <p className="form-error" role="alert">Couldn't load your settings: {error || "no profile found"}</p>
            ) : (
              <SectionContent id={current.id} />
            )}
          </section>
        </div>
      </main>
    </>
  );
}

function SectionContent({ id }: { id: SectionId }) {
  const { profile } = useProfile();
  if (!profile) return null;
  switch (id) {
    case "account":
      return <AccountSection profile={profile} />;
    case "taste":
      return <TasteSection profile={profile} />;
    case "region":
      return <RegionSection profile={profile} />;
    case "notifications":
      return <NotificationsSection profile={profile} />;
    case "privacy":
      return <PrivacySection />;
  }
}
