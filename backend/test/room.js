// Break-it checks for the room API. Run from backend with the local CLI's
// service role key on stdin, like api.js: node test/room.js < key.txt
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

async function account(name) {
    const email = `room-${crypto.randomUUID()}@example.com`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { display_name: name },
    });
    if (error) throw error;
    ids.push(data.user.id);
    const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
    const login = await client.auth.signInWithPassword({ email, password });
    if (login.error) throw login.error;
    return login.data.session;
}

const settings = {
    night: true, weather: "rain", fairy: "party", theme: "mint", labels: false, calm: true,
    volume: 0.4, station: 2, current: null,
    sounds: Object.fromEntries(["rain", "thunder", "forest", "ocean", "cafe", "noise", "fire", "lofi"]
        .map((id) => [id, { volume: 0.45, enabled: id === "rain" }])),
};

async function verify() {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api`;
    let checked = 0;

    async function raw(path, init) {
        const response = await fetch(base + path, init);
        const text = await response.text();
        let body = null;
        try { body = text ? JSON.parse(text) : null; } catch { body = { notJson: text.slice(0, 80) }; }
        return { status: response.status, body, headers: response.headers };
    }
    async function api(session, path, status = 200, method = "GET", body) {
        const result = await raw(path, {
            method, body: body === undefined ? undefined : JSON.stringify(body),
            headers: { "Content-Type": "application/json",
                ...(session && { Authorization: "Bearer " + session.access_token }) },
        });
        assert.equal(result.status, status,
            `${method} ${path} returned ${result.status}: ${JSON.stringify(result.body)}`);
        assert.ok(!result.body?.notJson, `${method} ${path} did not answer in JSON`);
        checked++;
        return result.body;
    }

    try {
        const ana = await account("Ana <b>Bold</b>");
        const ben = await account("   ");
        const uuid = () => crypto.randomUUID();

        // ----- the door: no token, bad token, wrong shapes -----
        for (const path of ["/room", "/room/presence"]) await api(null, path, 401);
        await api(null, "/room/tasks", 401, "POST", { id: uuid(), title: "x" });
        await api({ access_token: "not-a-token" }, "/room", 401);
        await api({ access_token: ana.access_token + "x" }, "/room", 401);
        await api(null, "/nothing-here", 404);
        await api(ana, "/room/nothing", 404);
        let result = await raw("/room/tasks", { method: "POST", body: "{not json",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + ana.access_token } });
        assert.equal(result.status, 400); checked++;
        result = await raw("/room/tasks", { method: "POST",
            body: JSON.stringify({ id: uuid(), title: "a".repeat(200000) }),
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + ana.access_token } });
        assert.equal(result.status, 413, "an oversized body must be refused, not crash"); checked++;
        result = await raw("/room/tasks", { method: "POST", body: "title=x",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Bearer " + ana.access_token } });
        assert.equal(result.status, 400); checked++;
        result = await raw("/health");
        assert.equal(result.headers.get("x-powered-by"), null); checked++;

        // ----- an empty room -----
        const empty = await api(ana, "/room");
        assert.deepEqual(empty, { settings: null, tasks: [], notes: [], sessions: [] });

        // ----- settings -----
        await api(ana, "/room/settings", 400, "PUT", {});
        await api(ana, "/room/settings", 400, "PUT", { ...settings, volume: 1.5 });
        await api(ana, "/room/settings", 400, "PUT", { ...settings, weather: "hail" });
        await api(ana, "/room/settings", 400, "PUT", { ...settings, extra: "<script>" });
        await api(ana, "/room/settings", 400, "PUT", { ...settings, station: 99 });
        await api(ana, "/room/settings", 400, "PUT", { ...settings, current: "nope" });
        await api(ana, "/room/settings", 400, "PUT", [settings]);
        await api(ana, "/room/settings", 400, "PUT", { ...settings, volume: null });
        assert.deepEqual(await api(ana, "/room/settings", 200, "PUT", settings), settings);
        assert.deepEqual((await api(ana, "/room")).settings, settings);
        assert.equal((await api(ben, "/room")).settings, null, "settings are private");
        // the timer preferences live in the same row and must survive
        const prefs = await api(ana, "/preferences");
        assert.equal(prefs.focus_minutes, 25);

        // ----- tasks -----
        const task = { id: uuid(), title: "  Read chapter 4  " };
        const made = await api(ana, "/room/tasks", 201, "POST", task);
        assert.equal(made.title, "Read chapter 4");
        assert.equal((await api(ana, "/room/tasks", 200, "POST", task)).id, task.id, "a retry is not a second task");
        assert.equal((await api(ana, "/room")).tasks.length, 1);
        await api(ben, "/room/tasks", 409, "POST", task); // someone else's ID is not handed over
        assert.equal((await api(ben, "/room")).tasks.length, 0);
        for (const bad of [
            {}, { id: task.id }, { title: "No id" }, { id: "1", title: "x" }, { id: uuid(), title: "" },
            { id: uuid(), title: "   " }, { id: uuid(), title: "x".repeat(161) }, { id: uuid(), title: "a\0b" },
            { id: uuid(), title: 7 }, { id: uuid(), title: ["x"] }, { id: uuid(), title: "x", user_id: ben.user.id },
            { id: uuid(), title: "x", is_done: true }, null, "text", [],
        ]) await api(ana, "/room/tasks", 400, "POST", bad);
        const nasty = `<img src=x onerror=alert(1)>'; drop table study_tasks; -- 🙂 ${"é".repeat(60)}`;
        const odd = await api(ana, "/room/tasks", 201, "POST", { id: uuid(), title: nasty });
        assert.equal(odd.title, nasty, "titles are stored as text, untouched");
        await api(ana, "/room/tasks", 201, "POST", { id: uuid(), title: "🙂".repeat(160) });

        await api(ana, `/room/tasks/${task.id}`, 400, "PATCH", {});
        await api(ana, `/room/tasks/${task.id}`, 400, "PATCH", { is_done: "yes" });
        await api(ana, `/room/tasks/${task.id}`, 400, "PATCH", { user_id: ben.user.id });
        await api(ana, `/room/tasks/${task.id}`, 400, "PATCH", { id: uuid() });
        await api(ana, "/room/tasks/not-a-uuid", 400, "PATCH", { is_done: true });
        await api(ana, `/room/tasks/${uuid()}`, 404, "PATCH", { is_done: true });
        await api(ben, `/room/tasks/${task.id}`, 404, "PATCH", { is_done: true });
        await api(ben, `/room/tasks/${task.id}`, 404, "DELETE");
        assert.equal((await api(ana, `/room/tasks/${task.id}`, 200, "PATCH", { is_done: true })).is_done, true);
        assert.equal((await api(ana, `/room/tasks/${task.id}`, 200, "PATCH", { is_done: false })).is_done, false);
        assert.equal((await api(ana, `/room/tasks/${task.id}`, 200, "PATCH", { title: "Chapter 5" })).title, "Chapter 5");
        // the older study API still sees the same task
        assert.ok((await api(ana, "/tasks")).some((row) => row.id === task.id && row.title === "Chapter 5"));

        // ----- notes -----
        const note = { id: uuid(), task_id: task.id, body: "Stuck on question 3" };
        await api(ana, "/room/notes", 201, "POST", note);
        await api(ana, "/room/notes", 200, "POST", note);
        const loose = { id: uuid(), task_id: null, body: "Buy a ruler" };
        await api(ana, "/room/notes", 201, "POST", loose);
        await api(ana, "/room/notes", 404, "POST", { id: uuid(), task_id: uuid(), body: "No such task" });
        await api(ben, "/room/notes", 404, "POST", { id: uuid(), task_id: task.id, body: "On Ana's task" });
        await api(ben, "/room/notes", 409, "POST", { ...loose });
        for (const bad of [{}, { id: uuid(), body: "x" }, { id: uuid(), task_id: null, body: " " },
            { id: uuid(), task_id: null, body: "x".repeat(201) }, { id: uuid(), task_id: "x", body: "x" }]) {
            await api(ana, "/room/notes", 400, "POST", bad);
        }
        assert.equal((await api(ana, "/room")).notes.length, 2);
        assert.equal((await api(ben, "/room")).notes.length, 0);
        await api(ben, `/room/notes/${note.id}`, 404, "DELETE");
        await api(ana, `/room/notes/${loose.id}`, 204, "DELETE");
        await api(ana, `/room/notes/${loose.id}`, 404, "DELETE");
        await api(ana, "/room/notes/7", 400, "DELETE");

        // ----- focus sessions -----
        const first = { id: uuid(), task_id: task.id, minutes: 25 };
        const saved = await api(ana, "/room/sessions", 200, "POST", first);
        assert.equal(saved.task_title, "Chapter 5");
        assert.equal(saved.focus_ms, 1500000);
        await api(ana, "/room/sessions", 200, "POST", { ...first, minutes: 99 });
        assert.equal((await api(ana, "/room")).sessions.length, 1, "a retry is not a second session");
        assert.equal((await api(ana, "/room")).sessions[0].focus_ms, 1500000);
        const bare = await api(ana, "/room/sessions", 200, "POST", { id: uuid(), task_id: null, minutes: 1 });
        assert.equal(bare.task_title, "Focus session");
        const gone = await api(ana, "/room/sessions", 200, "POST", { id: uuid(), task_id: uuid(), minutes: 5 });
        assert.equal(gone.task_id, null, "a deleted task does not cost the session");
        const future = await api(ana, "/room/sessions", 200, "POST", {
            id: uuid(), task_id: null, minutes: 5, finished_at: "2999-01-01T00:00:00Z" });
        assert.ok(Date.parse(future.finished_at) <= Date.now() + 5000, "no sessions from the future");
        const past = await api(ana, "/room/sessions", 200, "POST", {
            id: uuid(), task_id: null, minutes: 5, finished_at: "2026-12-01T10:00:00+05:30" });
        assert.equal(Date.parse(past.finished_at), Date.parse("2026-12-01T04:30:00Z"));
        for (const bad of [{}, { id: uuid(), task_id: null, minutes: 0 }, { id: uuid(), task_id: null, minutes: 181 },
            { id: uuid(), task_id: null, minutes: 2.5 }, { id: uuid(), task_id: null, minutes: "25" },
            { id: uuid(), task_id: null, minutes: -5 }, { id: uuid(), task_id: null, minutes: 1e99 },
            { id: uuid(), task_id: null, minutes: 5, finished_at: "yesterday" },
            { id: uuid(), task_id: null, minutes: 5, focus_ms: 1 }]) {
            await api(ana, "/room/sessions", 400, "POST", bad);
        }
        const benSession = await api(ben, "/room/sessions", 200, "POST", { id: uuid(), task_id: task.id, minutes: 10 });
        assert.equal(benSession.task_id, null, "Ben cannot attach a session to Ana's task");
        assert.equal(benSession.task_title, "Focus session");
        assert.equal((await api(ben, "/room")).sessions.length, 1);
        // the same ID under another account is a separate session
        await api(ben, "/room/sessions", 200, "POST", { ...first });
        assert.equal((await api(ana, "/room")).sessions.find((row) => row.id === first.id).focus_ms, 1500000);
        // the older finish flow still works, and both kinds are in the history
        const finished = await api(ana, "/sessions/finish", 200, "POST", {
            session_id: uuid(), task_id: task.id, focus_ms: 60000, break_ms: 0, outcome: "done" });
        assert.equal(finished.outcome, "done");
        assert.equal((await api(ana, "/sessions")).length, 6);

        // ----- deleting a task keeps its history and drops its notes -----
        await api(ana, `/room/tasks/${task.id}`, 204, "DELETE");
        await api(ana, `/room/tasks/${task.id}`, 404, "DELETE");
        const after = await api(ana, "/room");
        assert.equal(after.notes.length, 0);
        const kept = after.sessions.find((row) => row.id === first.id);
        assert.equal(kept.task_id, null);
        assert.equal(kept.task_title, "Chapter 5");
        assert.equal(after.sessions.length, 6);

        // ----- studying now -----
        assert.deepEqual(await api(null, "/room/studying"), { count: 0, people: [] });
        await api(ana, "/room/presence", 400, "POST", {});
        await api(ana, "/room/presence", 400, "POST", { status: "sleeping" });
        await api(ana, "/room/presence", 400, "POST", { status: "focus", name: "Fake" });
        assert.deepEqual(await api(ana, "/room/presence", 200, "POST", { status: "focus" }), { count: 1, people: [] });
        assert.deepEqual(await api(ana, "/room/presence", 200, "POST", { status: "focus" }), { count: 1, people: [] });
        assert.equal((await api(null, "/room/studying")).count, 1);
        assert.deepEqual(await api(ben, "/room/presence"), { count: 1, people: [] }, "strangers get a count, not a name");
        // once they share a group room, they see each other by name
        const room = await api(ana, "/rooms", 201, "POST", { name: "Physics" });
        await api(ana, `/rooms/${room.id}/members`, 201, "POST", { user_id: ben.user.id });
        assert.deepEqual((await api(ben, "/room/presence")).people, [{ name: "Ana <b>Bold</b>", status: "focus" }]);
        assert.deepEqual((await api(ana, "/room/presence", 200, "POST", { status: "break" })),
            { count: 0, people: [] });
        assert.deepEqual((await api(ben, "/room/presence", 200, "POST", { status: "focus" })).people,
            [{ name: "Ana <b>Bold</b>", status: "break" }]);
        assert.deepEqual((await api(ana, "/room/presence")).people, [{ name: "Study partner", status: "focus" }],
            "a blank name gets a stand-in");
        await api(ben, "/room/presence", 200, "POST", { status: null });
        await api(ana, "/room/presence", 200, "POST", { status: null });
        assert.deepEqual(await api(ana, "/room/presence"), { count: 0, people: [] });
        await api(ana, `/rooms/${room.id}`, 204, "DELETE");

        // ----- many at once -----
        const burst = await Promise.all(Array.from({ length: 25 }, (_, index) =>
            api(ana, "/room/tasks", 201, "POST", { id: uuid(), title: `Burst ${index}` })));
        assert.equal(new Set(burst.map((row) => row.id)).size, 25);
        const same = { id: uuid(), title: "Raced" };
        const raced = await Promise.all(Array.from({ length: 8 }, () => raw("/room/tasks", {
            method: "POST", body: JSON.stringify(same),
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + ana.access_token } })));
        assert.ok(raced.every((answer) => [200, 201].includes(answer.status)), "racing retries all succeed");
        assert.equal((await api(ana, "/room")).tasks.filter((row) => row.title === "Raced").length, 1);
        const sessionId = uuid();
        await Promise.all(Array.from({ length: 8 }, () =>
            api(ana, "/room/sessions", 200, "POST", { id: sessionId, task_id: null, minutes: 3 })));
        assert.equal((await api(ana, "/room")).sessions.filter((row) => row.id === sessionId).length, 1);

        console.log(checked, "room checks passed");
    } finally {
        server.close();
        for (const id of ids) {
            const { error } = await admin.auth.admin.deleteUser(id);
            if (error) throw error;
        }
        console.log(ids.length, "temporary accounts removed");
    }
}

verify().catch((error) => { console.error(error.message); process.exitCode = 1; });
