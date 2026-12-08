const express = require("express");
const { z } = require("zod");
const { createUserClient } = require("../config/supabase");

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

async function requireUser(request, response, next) {
  const match = request.get("Authorization")?.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return response.status(401).json({ error: "Sign in to access preferences." });
  }

  const token = match[1];
  const supabase = createUserClient(token);
  const { data, error } = await supabase.auth.getUser(token);

  if (error?.status >= 500 || (error && !error.status)) {
    return response.status(503).json({ error: "Authentication is unavailable." });
  }

  if (error || !data.user) {
    return response.status(401).json({ error: "Invalid or expired access token." });
  }

  response.locals.supabase = supabase;
  response.locals.userId = data.user.id;
  next();
}

router.use(requireUser);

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
    return response.status(500).json({ error: "Could not save preferences." });
  }

  return response.json(data);
});

module.exports = router;