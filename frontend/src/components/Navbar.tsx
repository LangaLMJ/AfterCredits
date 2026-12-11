import { Link } from "react-router-dom";

interface NavbarProps {
  variant: "public" | "app";
}

export default function Navbar({ variant }: NavbarProps) {
  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <Link to="/" className="brand">
          After<span className="gradient-text">Credits</span>
        </Link>
        <nav className="navbar-links">
          {variant === "public" ? (
            <>
              <Link to="/signin" className="btn btn-ghost">Sign in</Link>
              <Link to="/register" className="btn btn-primary">Get started</Link>
            </>
          ) : (
            <>
              <Link to="/dashboard" className="btn btn-ghost">Dashboard</Link>
              <Link to="/" className="btn btn-ghost">Sign out</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
