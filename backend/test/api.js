// Run from backend with the local CLI's service role key on stdin.
// Only the fixture creation and cleanup use administrative privileges.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { once } = require("node:events");
const { createClient } = require("@supabase/supabase-js");
const app = require("../src/server");
const url = process.env.SUPABASE_URL;
assert.equal(url, "http://127.0.0.1:54321");
const admin = createClient(url, readFileSync(0, "utf8").trim(), {
    auth: { persistSession: false, autoRefreshToken: false },
});
const ids = [];
const clients = [];
const credentials = [];

async function account() {
    const email = `study-${crypto.randomUUID()}@example.com`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    ids.push(data.user.id);
    credentials.push({ id: data.user.id, email, password });
    const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
    const login = await client.auth.signInWithPassword({ email, password });
    clients.push(client);
    if (login.error) throw login.error;
    return login.data.session;
}

async function verify() {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api`;
    let checked = 0;
    async function api(session, path, status = 200, method = "GET", body) {
        const response = await fetch(base + path, {
            method, body: JSON.stringify(body),
            headers: { "Content-Type": "application/json",
                ...(session && { Authorization: "Bearer " + session.access_token }) },
        });
        const result = response.status === 204 ? null : await response.json();
        assert.equal(response.status, status, `${method} ${path} returned ${response.status}: ${result?.error}`);
        checked++;
        return result;
    }

    try {
        await api(null, "/health");
        await api(null, "/rooms", 401);
        const owner = await account();
        const member = await account();
        if (process.argv.includes("--browser")) {
            await require("./browser")(new URL(base).origin, credentials);
            return;
        }
        const prefs = await api(owner, "/preferences");
        await api(owner, "/preferences", 200, "PUT", prefs);
        await api(owner, "/preferences/workspace");
        await api(owner, "/preferences/workspace", 400, "PUT", {});
        const { defaults } = await import("../../frontend/src/lib/workspace.js");
        await api(owner, "/preferences/workspace", 200, "PUT", defaults);
        assert.deepEqual(await api(owner, "/preferences/workspace"), defaults);
        assert.deepEqual(await api(member, "/preferences/workspace"), {});
        const room = await api(owner, "/rooms", 201, "POST", { name: "Physics" });
        const path = "/rooms/" + room.id;
        const plan = path + "/plan";
        const edit = (body, status = 200) => api(owner, plan, status, "PATCH", body);
        await api(null, plan, 401);
        await api(member, plan, 404);
        await api(member, path, 404);
        assert.equal((await api(owner, path)).name, room.name);
        await api(owner, "/rooms?limit=0", 400);
        await api(owner, path + "/members", 201, "POST", { user_id: member.user.id });
        assert.equal((await api(member, path + "/members")).length, 2);
        await api(member, path + "/presence", 204, "POST");
        assert.equal((await api(owner, path + "/presence"))[0].user_id, member.user.id);
        await api(member, plan, 403, "PATCH", { action: "start", revision: 0 });
        await api(member, path, 403, "DELETE");
        await edit({ action: "reset", revision: 0, minutes: 0 }, 400);
        await edit({ action: "reset", revision: 0, minutes: 10 });
        const memberClient = clients[1];
        await memberClient.realtime.setAuth(member.access_token);
        const channel = memberClient.channel("room-" + room.id);
        const update = Promise.withResolvers();
        const subscribed = Promise.withResolvers();
        channel.on("postgres_changes", {
            event: "UPDATE", schema: "public", table: "study_rooms", filter: "id=eq." + room.id,
        }, event => {
            console.log("Received room change", event.new.revision, event.errors);
            if (event.new.revision === 2) update.resolve(event.new);
        }).subscribe((status, error) => {
            console.log("Realtime", status, error?.message ?? "");
            if (status === "SUBSCRIBED") subscribed.resolve();
        });
        const timeout = new Promise((_, reject) => {
            setTimeout(() => reject(new Error("Realtime timed out")), 30000).unref();
        });
        await Promise.race([subscribed.promise, timeout]);
        const started = await edit({ action: "start", revision: 1 });
        console.log("HTTP start revision", started.revision);
        const pushed = await Promise.race([update.promise, timeout]);
        assert.equal(Date.parse(pushed.ends_at), Date.parse(started.ends_at));
        console.log("Realtime deadline matched across accounts");
        await memberClient.removeChannel(channel);
        assert.equal((await api(member, plan)).ends_at, started.ends_at);
        await edit({ action: "pause", revision: 1 }, 409);
        const paused = await edit({ action: "pause", revision: 2 });
        assert.ok(paused.remaining_ms < 600000 && paused.remaining_ms > 0 && !paused.ends_at);
        const resumed = await edit({ action: "start", revision: 3 });
        assert.ok(Math.abs(Date.parse(resumed.ends_at) - Date.parse(resumed.server_time) - paused.remaining_ms) <= 1);
        const reset = await edit({ action: "reset", minutes: 10, revision: 4 });
        assert.equal(reset.remaining_ms, 600000);
        const schedule = { action: "schedule", revision: 5, days: [1, 3], time: "14:30", zone: "Asia/Kolkata" };
        await edit({ ...schedule, zone: "Bad/Zone" }, 400);
        await edit({ ...schedule, days: [9] }, 400);
        const saved = await edit(schedule);
        assert.ok([1, 3].includes(new Date(saved.next_at).getUTCDay()));
        assert.equal(new Date(saved.next_at).getUTCHours(), 9);
        assert.equal((await api(member, plan)).next_at, saved.next_at);
        assert.equal((await edit({ ...schedule, revision: 6, days: [] })).next_at, null);
        await edit({ action: "rename", revision: 7, name: "Exam prep" });
        const desk = { action: "desk", revision: 8, scene: "city", ambience: "rain", widgets: ["quote", "goals"] };
        await api(member, plan, 403, "PATCH", desk);
        await edit({ ...desk, scene: "custom:private" }, 400);
        await edit({ ...desk, widgets: ["unknown"] }, 400);
        await edit(desk);
        await edit(desk, 409);
        const shared = await api(member, plan);
        assert.deepEqual(shared.open_widgets, desk.widgets);
        assert.equal(shared.scene, desk.scene);
        assert.equal(shared.ambience, desk.ambience);
        assert.equal(shared.duration_minutes, 10);
        assert.equal((await api(member, "/rooms"))[0].name, "Exam prep");
        await api(owner, path + "/members/" + member.user.id, 204, "DELETE");
        await api(member, plan, 404);
        await api(owner, path + "/members", 201, "POST", { user_id: member.user.id });
        await api(member, path + "/members/" + member.user.id, 204, "DELETE");
        await api(member, path + "/presence", 404, "POST");
        await api(owner, path, 204, "DELETE");
        await api(owner, plan, 404);

        const task = await api(owner, "/tasks", 201, "POST", { title: "Waves", subject: "Physics" });
        await api(owner, "/tasks", 400, "POST", { title: "Test", subject: " " });
        await api(member, "/tasks/" + task.id, 404, "PATCH", { title: "Other" });
        const payload = { session_id: crypto.randomUUID(), task_id: task.id, focus_ms: 120000,
            break_ms: 500, outcome: "carry_forward" };
        const session = await api(owner, "/sessions/finish", 200, "POST", payload);
        await api(owner, "/tasks/" + task.id, 200, "PATCH", { title: "New", subject: "Math" });
        await api(owner, "/sessions/finish", 200, "POST", payload);
        assert.equal((await api(owner, "/sessions"))[0].subject, "Physics");
        assert.equal((await api(owner, "/tasks"))[0].subject, "Math");
        const monday = new Date(session.finished_at);
        monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
        const weekly = "/sessions/subjects?monday=" + monday.toISOString().slice(0, 10) + "&zone=UTC";
        await api(null, weekly, 401);
        await api(owner, weekly.replace("UTC", "Bad"), 400);
        await api(owner, "/sessions/subjects?monday=2026-12-15&zone=UTC", 400);
        assert.deepEqual(await api(member, weekly), []);
        assert.deepEqual(await api(owner, weekly), [
            { subject: "Physics", focus_ms: 120000, break_ms: 500, sessions: 1, completed: 0 },
        ]);
        console.log(checked, "HTTP checks passed");
    } finally {
        server.close();
        for (const client of clients) {
            await client.removeAllChannels();
            await client.realtime.disconnect();
        }
        for (const id of ids) {
            const { error } = await admin.auth.admin.deleteUser(id);
            if (error) throw error;
        }
        console.log(ids.length, "temporary accounts removed");
    }
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });
