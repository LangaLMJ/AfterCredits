import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context";
import { supabase } from "../lib/supabase";

interface NavbarProps {
  variant: "public" | "app";
}

export default function Navbar({ variant }: NavbarProps) {
  const navigate = useNavigate();
  const { session } = useAuth();

  async function signOut() {
    await supabase.auth.signOut();
    navigate("/");
  }

  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <Link to="/" className="brand">
          After<span className="gradient-text">Credits</span>
        </Link>
        <nav className="navbar-links">
          {variant === "public" && !session ? (
            <>
              <Link to="/signin" className="btn btn-ghost">Sign in</Link>
              <Link to="/register" className="btn btn-primary">Get started</Link>
            </>
          ) : variant === "public" ? (
            <Link to="/dashboard" className="btn btn-primary">Go to dashboard</Link>
          ) : (
            <>
              <Link to="/dashboard" className="btn btn-ghost">Dashboard</Link>
              <button type="button" className="btn btn-ghost" onClick={signOut}>Sign out</button>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
