import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context";

/** Sends signed-out visitors to the sign-in page. */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <p className="container muted page-status">Loading…</p>;
  if (!session) return <Navigate to="/signin" replace />;
  return children;
}
