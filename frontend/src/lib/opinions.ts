import { Heart, Meh, ThumbsDown, ThumbsUp, type LucideIcon } from "lucide-react";
import type { Opinion } from "../mock/titles";

export const OPINION_LABEL: Record<Opinion, string> = {
  disliked: "Not for me",
  neutral: "It's OK",
  liked: "Liked",
  loved: "Loved",
};

export const OPINION_ICON: Record<Opinion, LucideIcon> = {
  disliked: ThumbsDown,
  neutral: Meh,
  liked: ThumbsUp,
  loved: Heart,
};
