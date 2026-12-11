import type { ReactNode } from "react";
import Navbar from "./Navbar";
import PosterStack from "./PosterStack";

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

export default function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <>
      <Navbar variant="public" />
      <main className="auth container">
        <div className="auth-card">
          <h1 className="auth-title">{title}</h1>
          <p className="muted auth-subtitle">{subtitle}</p>
          {children}
          <p className="muted auth-footer">{footer}</p>
        </div>
        <div className="auth-art" aria-hidden="true">
          <PosterStack />
        </div>
      </main>
    </>
  );
}
