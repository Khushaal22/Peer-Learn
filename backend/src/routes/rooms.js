const express = require("express");
const { z } = require("zod");
const requireUser = require("../middleware/requireUser");

const router = express.Router();
const roomColumns = "id, owner_id, name, created_at";
const memberColumns = "room_id, user_id, joined_at";

const uuidSchema = z.uuid().transform((value) => value.toLowerCase());

const roomSchema = z.strictObject({
    name: z.string().trim().min(1).refine(
        (value) => !value.includes("\0") && [...value].length <= 80,
        "Use at most 80 characters and no null characters.",
    ),
});

const memberSchema = z.strictObject({
    user_id: uuidSchema,
});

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

function roomNotFound(response) {
    return response.status(404).json({ error: "Room not found." });
}

function ownerRequired(response) {
    return response.status(403).json({ error: "Room owner required." });
}

function readPage(request, response, next) {
    const result = pageSchema.safeParse(request.query);
    if (!result.success) return invalidInput(response, result.error);

    response.locals.page = result.data;
    next();
}

async function loadRoom(_request, response, next) {
    const { supabase, roomId } = response.locals;
    const { data, error } = await supabase
        .from("study_rooms")
        .select(roomColumns)
        .eq("id", roomId)
        .maybeSingle();

    if (error) {
        return response.status(500).json({ error: "Could not load room." });
    }

    if (!data) return roomNotFound(response);

    response.locals.room = data;
    next();
}

function requireOwner(_request, response, next) {
    const { room, userId } = response.locals;
    if (room.owner_id !== userId) return ownerRequired(response);
    next();
}

router.use(requireUser("Sign in to access study rooms."));

router.param("roomId", (_request, response, next, value) => {
    const result = uuidSchema.safeParse(value);
    if (!result.success) {
        return response.status(400).json({ error: "Invalid room ID." });
    }

    response.locals.roomId = result.data;
    next();
});

router.get("/", readPage, async (_request, response) => {
    const { supabase, page: { limit, offset } } = response.locals;
    const { data, error } = await supabase
        .from("study_rooms")
        .select(roomColumns)
        .order("created_at", { ascending: false })
        .order("id")
        .range(offset, offset + limit - 1);

    if (error) {
        return response.status(500).json({ error: "Could not load rooms." });
    }

    return response.json(data);
});

router.post("/", async (request, response) => {
    const result = roomSchema.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { supabase } = response.locals;
    const { data, error } = await supabase
        .rpc("create_study_room", { p_name: result.data.name })
        .select(roomColumns)
        .single();

    if (error?.code === "23514") {
        return response.status(400).json({ error: "Invalid room name." });
    }

    if (error) {
        return response.status(500).json({ error: "Could not create room." });
    }

    return response.status(201).json(data);
});

router.get("/:roomId", loadRoom, (_request, response) => {
    return response.json(response.locals.room);
});

router.delete("/:roomId", loadRoom, requireOwner, async (_request, response) => {
    const { supabase, roomId } = response.locals;
    const { data, error } = await supabase
        .from("study_rooms")
        .delete()
        .eq("id", roomId)
        .select("id")
        .maybeSingle();

    if (error) {
        return response.status(500).json({ error: "Could not delete room." });
    }

    if (!data) return roomNotFound(response);

    return response.status(204).end();
});

router.get("/:roomId/members", readPage, loadRoom, async (_request, response) => {
    const { supabase, roomId, page: { limit, offset } } = response.locals;
    const { data, error } = await supabase
        .from("study_room_members")
        .select(memberColumns)
        .eq("room_id", roomId)
        .order("joined_at")
        .order("user_id")
        .range(offset, offset + limit - 1);

    if (error) {
        return response.status(500).json({ error: "Could not load room members." });
    }

    return response.json(data);
});

router.post("/:roomId/members", loadRoom, requireOwner, async (request, response) => {
    const result = memberSchema.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { supabase, roomId, room } = response.locals;
    const { user_id } = result.data;

    if (user_id === room.owner_id) {
        return response.status(409).json({ error: "That account is already a member." });
    }

    const { data, error } = await supabase
        .from("study_room_members")
        .insert({ room_id: roomId, user_id })
        .select(memberColumns)
        .single();

    if (error?.code === "23503") {
        return response.status(404).json({ error: "Account not found." });
    }

    if (error?.code === "23505") {
        return response.status(409).json({ error: "That account is already a member." });
    }

    if (error?.code === "42501") return roomNotFound(response);

    if (error) {
        return response.status(500).json({ error: "Could not add room member." });
    }

    return response.status(201).json(data);
});

router.delete("/:roomId/members/:userId", loadRoom, async (request, response) => {
    const target = uuidSchema.safeParse(request.params.userId);
    if (!target.success) {
        return response.status(400).json({ error: "Invalid account ID." });
    }

    const { supabase, roomId, room, userId } = response.locals;

    if (target.data !== userId && room.owner_id !== userId) {
        return ownerRequired(response);
    }

    if (target.data === room.owner_id) {
        return response.status(409).json({ error: "The owner cannot leave the room." });
    }

    const { data, error } = await supabase
        .from("study_room_members")
        .delete()
        .eq("room_id", roomId)
        .eq("user_id", target.data)
        .select("user_id")
        .maybeSingle();

    if (error) {
        return response.status(500).json({ error: "Could not remove room member." });
    }

    if (!data) {
        return response.status(404).json({ error: "Room member not found." });
    }

    return response.status(204).end();
});

router.get("/:roomId/presence", readPage, loadRoom, async (_request, response) => {
    const { supabase, roomId, page: { limit, offset } } = response.locals;
    const { data, error } = await supabase
        .rpc("list_study_room_presence", { p_room_id: roomId })
        .order("user_id")
        .range(offset, offset + limit - 1);

    if (error) {
        return response.status(500).json({ error: "Could not load room presence." });
    }

    return response.json(data);
});

router.post("/:roomId/presence", async (_request, response) => {
    const { supabase, roomId } = response.locals;
    const { error } = await supabase.rpc("publish_study_room_presence", {
        p_room_id: roomId,
    });

    if (error?.code === "42501") return roomNotFound(response);

    if (error) {
        return response.status(500).json({ error: "Could not publish room presence." });
    }

    return response.status(204).end();
});

const revision = z.number().int().nonnegative();
const command = z.discriminatedUnion("action", [
    z.strictObject({
        action: z.literal("desk"), revision,
        scene: z.enum(["mountains", "anime", "city", "cozy", "rainy", "library", "nature"]).nullable(),
        ambience: z.enum(["rain", "thunder", "forest", "ocean", "cafe", "noise", "fire", "lofi"]).nullable(),
        widgets: z.array(z.enum(["timer", "goals", "stats", "quote"])).max(4)
            .refine(items => new Set(items).size === items.length),
    }),
    z.strictObject({ action: z.literal("start"), revision }),
    z.strictObject({ action: z.literal("pause"), revision }),
    z.strictObject({ action: z.literal("reset"), revision, minutes: z.number().int().min(1).max(180) }),
    roomSchema.extend({ action: z.literal("rename"), revision }),
    z.strictObject({
        action: z.literal("schedule"), revision,
        days: z.array(z.number().int().min(1).max(7)).max(7)
            .refine(days => new Set(days).size === days.length),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        zone: z.string().min(1).max(100),
    }),
]);

async function roomPlan(request, response) {
    const { supabase, roomId } = response.locals;
    const params = { p_room: roomId };
    if (request.method === "PATCH") {
        const parsed = command.safeParse(request.body);
        if (!parsed.success) return invalidInput(response, parsed.error);
        for (const [key, value] of Object.entries(parsed.data)) params[`p_${key}`] = value;
    }
    const configuring = params.p_action === "desk";
    if (configuring) delete params.p_action;
    const { data, error } = await supabase.rpc(configuring ? "configure_room_desk" : "room_plan", params);
    if (error?.code === "P0002") return roomNotFound(response);
    if (error?.code === "42501") return ownerRequired(response);
    if (error?.code === "23514") return response.status(400).json({ error: "Invalid room settings." });
    if (error?.code === "P0001") {
        return response.status(409).json({ error: "The timer or room changed. Check the latest state and retry." });
    }
    if (error) return response.status(500).json({ error: "Could not sync room." });
    return response.set("Cache-Control", "no-store").json(data);
}

router.get("/:roomId/plan", roomPlan);
router.patch("/:roomId/plan", roomPlan);

// ----- studying together in the 3D room -----
const inviteCode = z.strictObject({
    code: z.string().trim().toLowerCase().regex(/^[a-f0-9]{20}$/),
});

const checkin = z.strictObject({
    status: z.enum(["here", "break"]).optional().default("here"),
    task: z.string().trim().min(1).refine(
        (value) => !value.includes("\0") && [...value].length <= 160,
        "Use at most 160 characters and no null characters.",
    ).nullable().optional().default(null),
    reaction: z.enum(["wave", "nice", "break", "back"]).optional(),
    leave: z.boolean().optional().default(false),
});

const mood = z.strictObject({
    night: z.boolean().optional(),
    weather: z.enum(["clear", "rain", "snow"]).optional(),
    fairy: z.enum(["off", "on", "party"]).optional(),
    station: z.number().int().min(0).max(3).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0, "Send at least one setting.");

router.post("/join", async (request, response) => {
    const result = inviteCode.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { data, error } = await response.locals.supabase.rpc("join_study_room", { p_code: result.data.code });
    if (error?.code === "P0002") return response.status(404).json({ error: "That invite link does not work any more." });
    if (error?.code === "P0003") return response.status(409).json({ error: "That room is full." });
    if (error) return response.status(500).json({ error: "Could not join the room." });
    return response.json({ room_id: data });
});

async function roomInvite(request, response) {
    const { supabase, roomId } = response.locals;
    const { data, error } = await supabase.rpc("room_invite", {
        p_room: roomId, p_rotate: request.method === "POST",
    });
    if (error?.code === "P0002") return roomNotFound(response);
    if (error?.code === "42501") return ownerRequired(response);
    if (error) return response.status(500).json({ error: "Could not load the invite link." });
    return response.set("Cache-Control", "no-store").json({ code: data });
}

router.get("/:roomId/invite", roomInvite);
router.post("/:roomId/invite", roomInvite); // a new link; the old one stops working

async function sendTogether(response) {
    const { supabase, roomId } = response.locals;
    const [together, plan] = await Promise.all([
        supabase.rpc("room_together", { p_room: roomId }),
        supabase.rpc("room_plan", { p_room: roomId }),
    ]);
    if (plan.error?.code === "P0002" || (!together.error && !together.data)) return roomNotFound(response);
    if (together.error || plan.error) return response.status(500).json({ error: "Could not sync room." });
    const { revision, duration_minutes, remaining_ms, ends_at, server_time } = plan.data;
    return response.set("Cache-Control", "no-store").json({
        ...together.data,
        plan: { revision, duration_minutes, remaining_ms, ends_at, server_time },
    });
}

router.get("/:roomId/together", (_request, response) => sendTogether(response));

router.post("/:roomId/together", async (request, response) => {
    const result = checkin.safeParse(request.body ?? {});
    if (!result.success) return invalidInput(response, result.error);

    const { supabase, roomId } = response.locals;
    const { status, task, reaction, leave } = result.data;
    const { error } = await supabase.rpc("room_checkin", {
        p_room: roomId, p_status: status, p_task: task, p_reaction: reaction ?? null, p_leave: leave,
    });
    if (error?.code === "42501") return roomNotFound(response);
    if (error?.code === "23514") return response.status(400).json({ error: "Invalid status." });
    if (error) return response.status(500).json({ error: "Could not sync room." });
    if (leave) return response.status(204).end();
    return sendTogether(response);
});

router.put("/:roomId/mood", async (request, response) => {
    const result = mood.safeParse(request.body);
    if (!result.success) return invalidInput(response, result.error);

    const { supabase, roomId } = response.locals;
    const { data, error } = await supabase.rpc("set_room_mood", { p_room: roomId, p_mood: result.data });
    if (error?.code === "P0002") return roomNotFound(response);
    if (error?.code === "23514") return response.status(400).json({ error: "Invalid room settings." });
    if (error) return response.status(500).json({ error: "Could not sync room." });
    return response.json(data);
});

module.exports = router;
