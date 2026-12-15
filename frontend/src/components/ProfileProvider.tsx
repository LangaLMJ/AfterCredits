import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../lib/auth-context";
import { errorMessage, getProfile, saveTasteReset, updateProfile, type Profile, type ProfileUpdate } from "../lib/db";
import { ProfileContext } from "../lib/profile-context";

interface Loaded {
  userId: string;
  profile: Profile | null;
  error: string;
}

/** Loads the signed-in user's profile once and shares it (navbar, avatar menu, settings). */
export default function ProfileProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getProfile()
      .then((profile) => !cancelled && setLoaded({ userId, profile, error: "" }))
      .catch((err) => !cancelled && setLoaded({ userId, profile: null, error: errorMessage(err) }));
    return () => {
      cancelled = true;
    };
  }, [userId, version]);

  const update = useCallback(async (changes: ProfileUpdate) => {
    await updateProfile(changes);
    setLoaded((prev) => (prev?.profile ? { ...prev, profile: { ...prev.profile, ...changes } } : prev));
  }, []);

  const setTasteReset = useCallback(async (at: string | null) => {
    const tasteResetAt = await saveTasteReset(at);
    setLoaded((prev) => (prev?.profile ? { ...prev, profile: { ...prev.profile, tasteResetAt } } : prev));
  }, []);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  // Ignore a profile that belongs to a previous session.
  const current = loaded && loaded.userId === userId ? loaded : null;

  return (
    <ProfileContext.Provider
      value={{
        profile: current?.profile ?? null,
        loading: Boolean(userId) && !current,
        error: current?.error ?? "",
        update,
        setTasteReset,
        reload,
      }}
    >
      {children}
    </ProfileContext.Provider>
  );
}
