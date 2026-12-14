const express = require("express");
const { z } = require("zod");
const requireUser = require("../middleware/requireUser");

const router = express.Router();
const taskColumns = "id, title, subject, is_done, resume_note, created_at";
const sessionColumns =
    "id, task_id, task_title, subject, focus_ms, break_ms, outcome, resume_note, finished_at";

function shortText(maxCharacters) {
    return z.string().trim().min(1).refine(
        (value) => !value.includes("\0") && [...value].length <= maxCharacters,
        `Use at most ${maxCharacters} characters and no null characters.`,
    );
}

const taskSchema = z.strictObject({
    title: shortText(160),
    subject: shortText(60).nullable().optional(),
});

const durationSchema = z.number().int().min(0).max(2_147_483_647);

const finishSchema = z.strictObject({
    session_id: z.uuid(),
    task_id: z.uuid(),
    focus_ms: durationSchema,
    break_ms: durationSchema,
    outcome: z.enum(["done", "carry_forward"]),
    resume_note: shortText(500).nullable().optional(),
}).refine(
    ({ focus_ms, break_ms }) => focus_ms > 0 || break_ms > 0,
    { path: ["focus_ms"], message: "Record some focus or break time." },
).refine(
    ({ outcome, resume_note }) => outcome === "carry_forward" || resume_note == null,
    { path: ["resume_note"], message: "A resume note requires Carry forward." },
);

const queryInteger = z.string().regex(/^\d+$/).transform(Number);
const pageSchema = z.strictObject({
    limit: queryInteger.pipe(z.number().int().min(1).max(100))
        .optional().default(50),
    offset: queryInteger.pipe(z.number().int().min(0).max(2_147_483_547))
        .optional().default(0),
});

function invalidInput(response, error) {
    return response.status(400).json({
        error: "Invalid request.",
        fields: error.flatten().fieldErrors,
    });
}

router.use(["/tasks", "/sessions"], requireUser("Sign in to access study data."));

router.get("/tasks", async (request, response) => {
    const page = pageSchema.safeParse(request.query);
    if (!page.success) return invalidInput(response, page.error);

    const { limit, offset } = page.data;
    const { supabase } = response.locals;
    const { data, error } = await supabase
        .from("study_tasks")
        .select(taskColumns)
        .order("is_done")
        .order("created_at", { ascending: false })
        .order("id")
        .range(offset, offset + limit - 1);

    if (error) {
        return response.status(500).json({ error: "Could not load tasks." });
    }

    return response.json(data);
});

router.post("/tasks", async (request, response) => {
    const result = taskSchema.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase
        .from("study_tasks")
        .insert(result.data)
        .select(taskColumns)
        .single();

    if (error) {
        return response.status(500).json({ error: "Could not create task." });
    }

    return response.status(201).json(data);
});

router.patch("/tasks/:taskId", async (request, response) => {
    const taskId = z.uuid().safeParse(request.params.taskId);
    if (!taskId.success) {
        return response.status(400).json({ error: "Invalid task ID." });
    }

    const result = taskSchema.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase
        .from("study_tasks")
        .update(result.data)
        .eq("id", taskId.data)
        .select(taskColumns)
        .maybeSingle();

    if (error) {
        return response.status(500).json({ error: "Could not rename task." });
    }

    if (!data) {
        return response.status(404).json({ error: "Task not found." });
    }

    return response.json(data);
});

router.get("/sessions", async (request, response) => {
    const page = pageSchema.safeParse(request.query);
    if (!page.success) return invalidInput(response, page.error);

    const { limit, offset } = page.data;
    const { supabase } = response.locals;
    const { data, error } = await supabase
        .from("study_sessions")
        .select(sessionColumns)
        .order("finished_at", { ascending: false })
        .order("id")
        .range(offset, offset + limit - 1);

    if (error) {
        return response.status(500).json({ error: "Could not load study history." });
    }

    return response.json(data);
});

router.post("/sessions/finish", async (request, response) => {
    const result = finishSchema.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const session = result.data;
    const { supabase } = response.locals;
    const { data, error } = await supabase
        .rpc("finish_study_session", {
            p_session_id: session.session_id,
            p_task_id: session.task_id,
            p_focus_ms: session.focus_ms,
            p_break_ms: session.break_ms,
            p_outcome: session.outcome,
            p_resume_note: session.resume_note ?? null,
        })
        .select(sessionColumns)
        .single();

    if (error?.code === "23503") {
        return response.status(404).json({ error: "Task not found." });
    }

    if (error?.code === "P0002") {
        return response.status(409).json({ error: "Task is already done." });
    }

    if (error?.code === "23514") {
        return response.status(400).json({ error: "Invalid session details." });
    }

    if (error) {
        return response.status(500).json({ error: "Could not finish session." });
    }

    return response.json(data);
});

const weekSchema = z.strictObject({
    monday: z.iso.date(),
    zone: z.string().min(1).max(100),
});

router.get("/sessions/subjects", async (request, response) => {
    const result = weekSchema.safeParse(request.query);
    if (!result.success) return invalidInput(response, result.error);
    const { monday, zone } = result.data;
    const { data, error } = await response.locals.supabase.rpc("subject_progress", {
        p_monday: monday, p_zone: zone,
    });
    if (error?.code === "23514" || error?.code?.startsWith("22")) {
        return response.status(400).json({ error: "Choose a Monday and a valid time zone." });
    }
    if (error) return response.status(500).json({ error: "Could not load weekly progress." });
    return response.json(data);
});

module.exports = router;
