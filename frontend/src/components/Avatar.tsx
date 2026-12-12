import { useState } from "react";
import { useProfile } from "../lib/profile-context";
import { AVATAR_COLORS } from "../lib/avatar";

interface AvatarProps {
  size?: "sm" | "md" | "lg";
  /** Defaults to the signed-in user's profile. */
  name?: string;
  url?: string | null;
  color?: string;
}

/** Profile photo, or the user's initial on their chosen colour. */
export default function Avatar({ size = "md", name, url, color }: AvatarProps) {
  const { profile } = useProfile();
  const displayName = name ?? profile?.username ?? "";
  const photo = url !== undefined ? url : (profile?.avatarUrl ?? null);
  const background = color ?? profile?.avatarColor ?? AVATAR_COLORS[0].value;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const initial = Array.from(displayName.trim())[0]?.toUpperCase() ?? "?";

  if (photo && failedUrl !== photo) {
    return (
      <img
        className={`avatar avatar-${size}`}
        src={photo}
        alt={displayName ? `${displayName}'s profile photo` : "Profile photo"}
        onError={() => setFailedUrl(photo)}
      />
    );
  }
  return (
    <span className={`avatar avatar-${size}`} style={{ background }} role="img" aria-label={displayName || "Profile"}>
      {initial}
    </span>
  );
}
