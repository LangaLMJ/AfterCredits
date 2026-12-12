import { currentUserId } from "./db";
import { supabase } from "./supabase";

const BUCKET = "avatars";
const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const OUTPUT_SIZE = 256;

export const ACCEPT_ATTR = ACCEPTED_TYPES.join(",");

/** Preset colours for the initial-letter avatar (no blues). */
export const AVATAR_COLORS = [
  { name: "Coral", value: "#ff7a59" },
  { name: "Rose", value: "#f43f5e" },
  { name: "Pink", value: "#ec4899" },
  { name: "Purple", value: "#a855f7" },
  { name: "Orange", value: "#f97316" },
  { name: "Amber", value: "#d97706" },
  { name: "Green", value: "#16a34a" },
  { name: "Stone", value: "#78716c" },
];

/** Returns an error message, or null if the file is fine. */
export function validateAvatarFile(file: File): string | null {
  if (!ACCEPTED_TYPES.includes(file.type)) return "Please choose a JPG, PNG or WebP image.";
  if (file.size > MAX_BYTES) return "That image is over 2 MB. Please choose a smaller one.";
  return null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't read that image."));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
}

/** Centre-crops the image to a square and resizes it to 256×256. */
export async function cropToSquare(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;

    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser can't resize images.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

    // Some browsers (older Safari) can't encode WebP and silently return PNG; use JPEG there instead.
    let blob = await canvasToBlob(canvas, "image/webp");
    if (!blob || blob.type !== "image/webp") blob = await canvasToBlob(canvas, "image/jpeg");
    if (!blob) throw new Error("Couldn't process that image.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function avatarPath(): Promise<string> {
  return `${await currentUserId()}/avatar.webp`;
}

/** Uploads (overwriting) the user's avatar and returns a cache-busted public URL. */
export async function uploadAvatar(blob: Blob): Promise<string> {
  const path = await avatarPath();
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { upsert: true, contentType: blob.type, cacheControl: "3600" });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return `${data.publicUrl}?v=${Date.now()}`;
}

export async function deleteAvatarFile(): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove([await avatarPath()]);
  if (error) throw error;
}
