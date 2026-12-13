import { supabase } from "./supabase";

/** One-time dashboard prompts the user has answered. */
export type PromptKind = "finish";

export async function getDismissedPrompts(prompt: PromptKind): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("dismissed_prompts")
    .select("title_id")
    .eq("prompt", prompt)
    .returns<{ title_id: string }[]>();
  if (error) throw error;
  return new Set(data.map((r) => r.title_id));
}

/** Dismisses a prompt for good (once per show). */
export async function dismissPrompt(titleId: string, prompt: PromptKind): Promise<void> {
  const { error } = await supabase
    .from("dismissed_prompts")
    .upsert({ title_id: titleId, prompt }, { onConflict: "user_id,title_id,prompt", ignoreDuplicates: true });
  if (error) throw error;
}
