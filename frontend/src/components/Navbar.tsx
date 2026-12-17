import { useEffect, useRef, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { Search } from "lucide-react";
import AvatarMenu from "./AvatarMenu";
import GlobalSearch from "./GlobalSearch";
import NotificationBell from "./NotificationBell";
import { useAuth } from "../lib/auth-context";
import { onOpenSearch } from "../lib/search-bar";

interface NavbarProps {
  variant: "public" | "app";
}

const APP_LINKS = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/log", label: "My log" },
  { to: "/watchlist", label: "Watchlist" },
];

export default function Navbar({ variant }: NavbarProps) {
  const { session } = useAuth();
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      onOpenSearch(() => {
        const input = searchRef.current?.querySelector("input");
        // On mobile the inline search is hidden; the overlay replaces it.
        if (input?.checkVisibility()) input.focus();
        else setMobileSearchOpen(true);
      }),
    [],
  );

  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <Link to={variant === "app" ? "/dashboard" : "/"} className="brand">
          After<span className="gradient-text">Credits</span>
        </Link>

        {variant === "app" ? (
          <>
            <nav className="nav-links" aria-label="Main">
              {APP_LINKS.map(({ to, label }) => (
                <NavLink key={to} to={to} className={({ isActive }) => `nav-link${isActive ? " nav-link-active" : ""}`}>
                  {label}
                </NavLink>
              ))}
            </nav>
            <div className="navbar-search" ref={searchRef}>
              <GlobalSearch />
            </div>
            <div className="navbar-links">
              <button
                type="button"
                className="icon-button navbar-search-toggle"
                aria-label="Search"
                onClick={() => setMobileSearchOpen(true)}
              >
                <Search size={20} />
              </button>
              <NotificationBell />
              <AvatarMenu />
            </div>
          </>
        ) : (
          <nav className="navbar-links">
            {session ? (
              <Link to="/dashboard" className="btn btn-primary">Go to dashboard</Link>
            ) : (
              <>
                <Link to="/signin" className="btn btn-ghost">Sign in</Link>
                <Link to="/register" className="btn btn-primary">Get started</Link>
              </>
            )}
          </nav>
        )}
      </div>

      {mobileSearchOpen && (
        <div className="search-overlay" role="dialog" aria-modal="true" aria-label="Search">
          <GlobalSearch variant="overlay" onClose={() => setMobileSearchOpen(false)} />
        </div>
      )}
    </header>
  );
}
