import { useCallback, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogOut, Settings, Sparkles, User } from "lucide-react";
import Avatar from "./Avatar";
import { useAuth } from "../lib/auth-context";
import { useClickOutside, useEscape } from "../lib/hooks";
import { useProfile } from "../lib/profile-context";
import { supabase } from "../lib/supabase";

export default function AvatarMenu() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { profile } = useProfile();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useClickOutside(rootRef, close, open);
  useEscape(close, open);

  async function signOut() {
    close();
    await supabase.auth.signOut();
    navigate("/");
  }

  const items = [
    { to: "/settings/account", label: "Profile", icon: User },
    { to: "/settings/taste", label: "My taste", icon: Sparkles },
    { to: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className="avatar-menu" ref={rootRef}>
      <button
        type="button"
        className="avatar-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar size="sm" />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-header">
            <Avatar size="md" />
            <div className="menu-identity">
              <strong>{profile?.username ?? "Your account"}</strong>
              <span className="muted">{session?.user.email}</span>
            </div>
          </div>
          {items.map(({ to, label, icon: Icon }) => (
            <Link key={label} to={to} role="menuitem" className="menu-item" onClick={close}>
              <Icon size={17} /> {label}
            </Link>
          ))}
          <div className="menu-divider" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={signOut}>
            <LogOut size={17} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
