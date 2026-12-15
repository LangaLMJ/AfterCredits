import { createContext, useContext } from "react";
import type { Profile, ProfileUpdate } from "./db";

export interface ProfileState {
  profile: Profile | null;
  loading: boolean;
  error: string;
  /** Saves to Supabase, then updates the shared profile everywhere. */
  update: (update: ProfileUpdate) => Promise<void>;
  /** Sets when learned taste was last reset: "now", or an earlier value to undo. */
  setTasteReset: (at: string | null) => Promise<void>;
  reload: () => void;
}

export const ProfileContext = createContext<ProfileState>({
  profile: null,
  loading: false,
  error: "",
  update: async () => {},
  setTasteReset: async () => {},
  reload: () => {},
});

export function useProfile(): ProfileState {
  return useContext(ProfileContext);
}
