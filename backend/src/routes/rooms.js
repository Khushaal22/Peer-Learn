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

module.exports = router;
