import { currentUserId } from "./db";
import { supabase } from "./supabase";

export async function getWatchlistIds(): Promise<string[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("watchlist")
    .select("title_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .returns<{ title_id: string }[]>();
  if (error) throw error;
  return data.map((row) => row.title_id);
}

export async function addToWatchlist(titleId: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase.from("watchlist").insert({ user_id: userId, title_id: titleId });
  if (error && error.code !== "23505") throw error; // already there is fine
}

export async function removeFromWatchlist(titleId: string): Promise<void> {
  const userId = await currentUserId();
  const { error } = await supabase.from("watchlist").delete().eq("user_id", userId).eq("title_id", titleId);
  if (error) throw error;
}
