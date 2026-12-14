const express = require("express");
const { z } = require("zod");
const requireUser = require("../middleware/requireUser");

const router = express.Router();
const columns =
  "focus_minutes, short_break_minutes, long_break_minutes, theme, sound_enabled";

const defaults = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  theme: "system",
  sound_enabled: true,
};

const preferencesSchema = z.strictObject({
  focus_minutes: z.number().int().min(1).max(180),
  short_break_minutes: z.number().int().min(1).max(60),
  long_break_minutes: z.number().int().min(1).max(60),
  theme: z.enum(["system", "light", "dark"]),
  sound_enabled: z.boolean(),
});

const unit = z.number().min(0).max(1);
const soundIds = ["rain", "thunder", "forest", "ocean", "cafe", "noise", "fire", "lofi"];
const widget = z.strictObject({
  state: z.enum(["open", "minimized", "closed"]),
  x: unit,
  y: unit,
});
const workspaceSchema = z.strictObject({
  background: z.union([
    z.enum(["mountains", "anime", "cozy", "rainy", "nature", "city", "library", "minimal"]),
    z.string().regex(/^custom:[a-f\d-]{36}\/[a-f\d-]{36}\.(jpg|png|webp|mp4|webm)$/),
  ]),
  brightness: z.number().min(0.4).max(1.4),
  overlay: unit.max(0.75),
  blur: z.number().min(0).max(16),
  opacity: unit.min(0.8),
  reducedMotion: z.boolean(),
  quote: z.number().int().min(0).max(4),
  master: unit,
  muted: z.boolean(),
  sounds: z.strictObject(Object.fromEntries(soundIds.map((id) => [
    id, z.strictObject({ volume: unit, enabled: z.boolean() }),
  ]))),
  widgets: z.strictObject({ timer: widget, goals: widget, stats: widget, quote: widget }),
});

router.use(requireUser("Sign in to access preferences."));

router.get("/workspace", async (_request, response) => {
  const { supabase, userId } = response.locals;
  const { data, error } = await supabase.from("study_preferences")
    .select("workspace").eq("user_id", userId).maybeSingle();

  if (error) return response.status(500).json({ error: "Could not load workspace preferences." });
  const saved = workspaceSchema.safeParse(data?.workspace);
  return response.json(saved.success ? saved.data : {});
});

router.put("/workspace", async (request, response) => {
  const { supabase, userId } = response.locals;
  const saved = workspaceSchema.safeParse(request.body);
  if (!saved.success || (saved.data.background.startsWith("custom:")
      && !saved.data.background.startsWith(`custom:${userId}/`))) {
    return response.status(400).json({ error: "Invalid workspace preferences." });
  }

  const { data, error } = await supabase.from("study_preferences")
    .upsert({ workspace: saved.data }, { onConflict: "user_id", defaultToNull: false })
    .select("workspace").single();

  if (error) return response.status(500).json({ error: "Could not save workspace preferences." });
  return response.json(data.workspace);
});

router.get("/", async (_request, response) => {
  const { supabase, userId } = response.locals;
  const { data, error } = await supabase
    .from("study_preferences")
    .select(columns)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return response.status(500).json({ error: "Could not load preferences." });
  }

  return response.json(data ?? defaults);
});

router.put("/", async (request, response) => {
  const result = preferencesSchema.safeParse(request.body);
  if (!result.success) {
    return response.status(400).json({
      error: "Invalid preferences.",
      fields: result.error.flatten().fieldErrors,
    });
  }

  const { supabase, userId } = response.locals;
  const { data, error } = await supabase
    .from("study_preferences")
    .upsert(result.data, { onConflict: "user_id", defaultToNull: false })
    .select(columns)
    .eq("user_id", userId)
    .single();

  if (error) {
    return response.status(500).json({ error: "Could save preferences.".replace("Could save", "Could not save") });
  }

  return response.json(data);
});

module.exports = router;
