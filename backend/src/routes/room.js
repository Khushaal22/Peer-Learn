const express = require("express");
const { z } = require("zod");
const requireUser = require("../middleware/requireUser");
const { createAnonClient } = require("../config/supabase");

const router = express.Router();
const taskColumns = "id, title, is_done, created_at";
const noteColumns = "id, task_id, body, created_at";
const sessionColumns = "id, task_id, task_title, focus_ms, finished_at";

function shortText(maxCharacters) {
    return z.string().trim().min(1).refine(
        (value) => !value.includes("\0") && [...value].length <= maxCharacters,
        `Use at most ${maxCharacters} characters and no null characters.`,
    );
}

const id = z.uuid().transform((value) => value.toLowerCase());
const unit = z.number().min(0).max(1);
const soundIds = ["rain", "thunder", "forest", "ocean", "cafe", "noise", "fire", "lofi"];

const settingsSchema = z.strictObject({
    night: z.boolean(),
    weather: z.enum(["clear", "rain", "snow"]),
    fairy: z.enum(["off", "on", "party"]),
    theme: z.enum(["lilac", "peach", "mint", "sky"]),
    labels: z.boolean(),
    calm: z.boolean(),
    volume: unit,
    station: z.number().int().min(0).max(3),
    current: id.nullable(),
    sounds: z.strictObject(Object.fromEntries(soundIds.map((sound) => [
        sound, z.strictObject({ volume: unit, enabled: z.boolean() }),
    ]))),
});

const taskSchema = z.strictObject({ id, title: shortText(160) });
const taskChangeSchema = z.strictObject({
    title: shortText(160).optional(),
    is_done: z.boolean().optional(),
}).refine((change) => Object.keys(change).length > 0, {
    path: ["title"], message: "Send a title or a done state.",
});
const noteSchema = z.strictObject({ id, task_id: id.nullable(), body: shortText(200) });
const sessionSchema = z.strictObject({
    id,
    task_id: id.nullable(),
    minutes: z.number().int().min(1).max(180),
    finished_at: z.iso.datetime({ offset: true }).optional(),
});
const presenceSchema = z.strictObject({ status: z.enum(["focus", "break"]).nullable() });

function invalidInput(response, error) {
    return response.status(400).json({
        error: "Invalid request.",
        fields: error.flatten().fieldErrors,
    });
}

function readId(name) {
    return (request, response, next) => {
        const parsed = id.safeParse(request.params[name]);
        if (!parsed.success) return response.status(400).json({ error: "Invalid ID." });
        response.locals[name] = parsed.data;
        next();
    };
}

// The head count is public: guests see it too. One query serves everyone for
// a few seconds, so a busy homepage cannot hammer the database.
let countCache = { at: 0, value: 0 };
router.get("/studying", async (_request, response) => {
    if (Date.now() - countCache.at > 5000) {
        const { data, error } = await createAnonClient().rpc("studying_count");
        if (error) return response.status(503).json({ error: "Could not count who is studying." });
        countCache = { at: Date.now(), value: data ?? 0 };
    }
    return response.set("Cache-Control", "no-store").json({ count: countCache.value, people: [] });
});

router.use(requireUser("Sign in to access your room."));

router.get("/", async (_request, response) => {
    const { supabase, userId } = response.locals;
    const [settings, tasks, notes, sessions] = await Promise.all([
        supabase.from("study_preferences").select("room").eq("user_id", userId).maybeSingle(),
        supabase.from("study_tasks").select(taskColumns)
            .order("created_at", { ascending: false }).order("id").limit(300),
        supabase.from("study_notes").select(noteColumns)
            .order("created_at").order("id").limit(500),
        supabase.from("study_sessions").select(sessionColumns).gt("focus_ms", 0)
            .order("finished_at", { ascending: false }).order("id").limit(1000),
    ]);

    if (settings.error || tasks.error || notes.error || sessions.error) {
        return response.status(500).json({ error: "Could not load your room." });
    }

    const saved = settingsSchema.safeParse(settings.data?.room);
    return response.set("Cache-Control", "no-store").json({
        settings: saved.success ? saved.data : null,
        tasks: tasks.data,
        notes: notes.data,
        sessions: sessions.data,
    });
});

router.put("/settings", async (request, response) => {
    const parsed = settingsSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase.from("study_preferences")
        .upsert({ room: parsed.data }, { onConflict: "user_id", defaultToNull: false })
        .select("room").single();

    if (error) return response.status(500).json({ error: "Could not save room settings." });
    return response.json(data.room);
});

router.post("/tasks", async (request, response) => {
    const parsed = taskSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase.from("study_tasks")
        .insert(parsed.data).select(taskColumns).single();

    if (error?.code === "23505") {
        // The same request arrived twice: answer with the task it made.
        const existing = await supabase.from("study_tasks").select(taskColumns)
            .eq("id", parsed.data.id).maybeSingle();
        if (existing.data) return response.json(existing.data);
        return response.status(409).json({ error: "That task ID is taken." });
    }
    if (error?.code === "23514") return response.status(400).json({ error: "Invalid task title." });
    if (error) return response.status(500).json({ error: "Could not create task." });
    return response.status(201).json(data);
});

router.patch("/tasks/:taskId", readId("taskId"), async (request, response) => {
    const parsed = taskChangeSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { supabase, taskId } = response.locals;
    const { data, error } = await supabase.from("study_tasks")
        .update(parsed.data).eq("id", taskId).select(taskColumns).maybeSingle();

    if (error?.code === "23514") return response.status(400).json({ error: "Invalid task title." });
    if (error) return response.status(500).json({ error: "Could not change task." });
    if (!data) return response.status(404).json({ error: "Task not found." });
    return response.json(data);
});

router.delete("/tasks/:taskId", readId("taskId"), async (_request, response) => {
    const { supabase, taskId } = response.locals;
    const { data, error } = await supabase.from("study_tasks")
        .delete().eq("id", taskId).select("id").maybeSingle();

    if (error) return response.status(500).json({ error: "Could not delete task." });
    if (!data) return response.status(404).json({ error: "Task not found." });
    return response.status(204).end();
});

router.post("/notes", async (request, response) => {
    const parsed = noteSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase.from("study_notes")
        .insert(parsed.data).select(noteColumns).single();

    if (error?.code === "23505") {
        const existing = await supabase.from("study_notes").select(noteColumns)
            .eq("id", parsed.data.id).maybeSingle();
        if (existing.data) return response.json(existing.data);
        return response.status(409).json({ error: "That note ID is taken." });
    }
    if (error?.code === "23503") return response.status(404).json({ error: "Task not found." });
    if (error?.code === "23514") return response.status(400).json({ error: "Invalid note." });
    if (error) return response.status(500).json({ error: "Could not save note." });
    return response.status(201).json(data);
});

router.delete("/notes/:noteId", readId("noteId"), async (_request, response) => {
    const { supabase, noteId } = response.locals;
    const { data, error } = await supabase.from("study_notes")
        .delete().eq("id", noteId).select("id").maybeSingle();

    if (error) return response.status(500).json({ error: "Could not delete note." });
    if (!data) return response.status(404).json({ error: "Note not found." });
    return response.status(204).end();
});

router.post("/sessions", async (request, response) => {
    const parsed = sessionSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { supabase } = response.locals;
    const session = parsed.data;
    const { data, error } = await supabase.rpc("log_focus_session", {
        p_session_id: session.id,
        p_task_id: session.task_id,
        p_focus_ms: session.minutes * 60000,
        p_finished_at: session.finished_at ?? null,
    }).select(sessionColumns).single();

    if (error?.code === "23514") return response.status(400).json({ error: "Invalid session." });
    if (error) return response.status(500).json({ error: "Could not save session." });
    return response.json(data);
});

async function studyingNow(_request, response) {
    const { data, error } = await response.locals.supabase.rpc("studying_now");
    if (error) return response.status(500).json({ error: "Could not load who is studying." });
    return response.set("Cache-Control", "no-store").json(data);
}

router.get("/presence", studyingNow);

router.post("/presence", async (request, response, next) => {
    const parsed = presenceSchema.safeParse(request.body);
    if (!parsed.success) return invalidInput(response, parsed.error);

    const { error } = await response.locals.supabase.rpc("publish_study_status", {
        p_status: parsed.data.status,
    });
    if (error) return response.status(500).json({ error: "Could not share your status." });
    countCache.at = 0;
    return next();
}, studyingNow);

module.exports = router;
