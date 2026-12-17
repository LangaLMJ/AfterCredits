import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AuthProvider from "./components/AuthProvider";
import LogPanelProvider from "./components/LogPanelProvider";
import NotificationsProvider from "./components/NotificationsProvider";
import ProfileProvider from "./components/ProfileProvider";
import ToastProvider from "./components/ToastProvider";
import UserTitleStateProvider from "./components/UserTitleStateProvider";
import WatchlistProvider from "./components/WatchlistProvider";
import RequireAuth from "./components/RequireAuth";
import ScrollToTop from "./components/ScrollToTop";
import SetupNotice from "./components/SetupNotice";
import { isSupabaseConfigured } from "./lib/supabase";
import Dashboard from "./pages/Dashboard";
import Landing from "./pages/Landing";
import MyLog from "./pages/MyLog";
import Onboarding from "./pages/Onboarding";
import Register from "./pages/Register";
import SearchResults from "./pages/SearchResults";
import Settings from "./pages/Settings";
import Watchlist from "./pages/Watchlist";
import SignIn from "./pages/SignIn";
import TitlePage from "./pages/TitlePage";

export default function App() {
  if (!isSupabaseConfigured) return <SetupNotice />;

  return (
    <AuthProvider>
      <ProfileProvider>
      <ToastProvider>
      <WatchlistProvider>
      <UserTitleStateProvider>
      <LogPanelProvider>
      <NotificationsProvider>
      <BrowserRouter>
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/register" element={<Register />} />
          <Route path="/onboarding" element={<RequireAuth><Onboarding /></RequireAuth>} />
          <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
          <Route path="/log" element={<RequireAuth><MyLog /></RequireAuth>} />
          <Route path="/watchlist" element={<RequireAuth><Watchlist /></RequireAuth>} />
          <Route path="/search" element={<RequireAuth><SearchResults /></RequireAuth>} />
          <Route path="/title/:mediaType/:tmdbId" element={<RequireAuth><TitlePage /></RequireAuth>} />
          <Route path="/settings" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="/settings/:section" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      </NotificationsProvider>
      </LogPanelProvider>
      </UserTitleStateProvider>
      </WatchlistProvider>
      </ToastProvider>
      </ProfileProvider>
    </AuthProvider>
  );
}
