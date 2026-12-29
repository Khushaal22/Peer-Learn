// Break-it checks for studying together in the 3D room. Run from backend with the local CLI's
// service role key on stdin, like api.js: node test/together.js < key.txt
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
    const email = `together-${crypto.randomUUID()}@example.com`;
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
        const [ana, ben, cat] = await Promise.all([account("Ana <b>Bold</b>"), account("   "), account("Cat")]);
        const id = (session) => JSON.parse(Buffer.from(session.access_token.split(".")[1], "base64url")).sub;
        const pulse = async (roomId) => (await admin.from("study_rooms").select("pulse").eq("id", roomId).single()).data.pulse;

        const room = await api(ana, "/rooms", 201, "POST", { name: "Exam week" });
        const path = `/rooms/${room.id}`;

        // ----- the door -----
        await api(null, "/rooms/join", 401, "POST", { code: "a".repeat(20) });
        for (const part of ["/invite", "/together"]) await api(null, path + part, 401);
        await api(null, path + "/together", 401, "POST", {});
        await api(null, path + "/mood", 401, "PUT", { night: true });
        await api(ana, "/rooms/not-a-uuid/together", 400);

        // ----- invite links -----
        const { code } = await api(ana, path + "/invite");
        assert.match(code, /^[a-f0-9]{20}$/);
        assert.equal((await api(ana, path + "/invite")).code, code, "asking again gives the same link");
        await api(ben, path + "/invite", 404); // not a member: the room does not exist for them
        for (const bad of [undefined, {}, { code: 7 }, { code: "" }, { code: "a".repeat(19) }, { code: "a".repeat(21) },
            { code: "g".repeat(20) }, { code: "' or 1=1 --".padEnd(20, "a") }, { code, room: room.id }, { code: [code] }]) {
            await api(ben, "/rooms/join", 400, "POST", bad);
        }
        await api(ben, "/rooms/join", 404, "POST", { code: "0".repeat(20) });
        assert.deepEqual(await api(ben, "/rooms/join", 200, "POST", { code: ` ${code.toUpperCase()} ` }), { room_id: room.id });
        assert.deepEqual(await api(ben, "/rooms/join", 200, "POST", { code }), { room_id: room.id }, "joining twice is fine");
        assert.equal((await api(ana, path + "/members")).length, 2);
        await api(ben, path + "/invite", 403); // members cannot read or replace the link
        await api(ben, path + "/invite", 403, "POST");

        // ----- who is here -----
        await api(cat, path + "/together", 404);
        await api(cat, path + "/together", 404, "POST", {});
        await api(cat, path + "/mood", 404, "PUT", { night: true });
        let state = await api(ana, path + "/together");
        assert.deepEqual(state.room, { id: room.id, name: "Exam week", owner_id: id(ana) });
        assert.deepEqual(state.people, [], "nobody has sat down yet");
        assert.equal(state.members, 2);
        assert.deepEqual(state.mood, {});
        assert.deepEqual(Object.keys(state.plan).sort(), ["duration_minutes", "ends_at", "remaining_ms", "revision", "server_time"]);
        assert.ok(!JSON.stringify(state).includes(code), "the invite code is not in the room state");

        state = await api(ana, path + "/together", 200, "POST", {});
        assert.equal(state.people.length, 1);
        assert.deepEqual({ ...state.people[0], reaction_at: null }, {
            id: id(ana), name: "Ana <b>Bold</b>", you: true, host: true, status: "here", task: null, reaction: null, reaction_at: null,
        });
        state = await api(ben, path + "/together", 200, "POST", { status: "break", task: "  Read <b>4</b>'; drop table x; --  " });
        assert.equal(state.people.length, 2);
        const benSeat = state.people.find((person) => person.you);
        assert.equal(benSeat.name, "Study partner", "a blank name gets a stand-in");
        assert.equal(benSeat.task, "Read <b>4</b>'; drop table x; --", "a task is kept as plain text");
        assert.equal(benSeat.status, "break");
        assert.equal(benSeat.host, false);
        assert.ok(!state.people.find((person) => !person.you).you);

        for (const bad of [{ status: "asleep" }, { status: null }, { task: "" }, { task: "   " }, { task: "x".repeat(161) },
            { task: 5 }, { task: "a\0b" }, { reaction: "boo" }, { reaction: null }, { leave: "yes" }, { user_id: id(ana) }, []]) {
            await api(ben, path + "/together", 400, "POST", bad);
        }
        assert.equal((await api(ben, path + "/together", 200, "POST", { task: "é".repeat(160) })).people.find((p) => p.you).task.length, 160);

        // a plain "still here" wakes nobody; a change does
        await api(ben, path + "/together", 200, "POST", { status: "here", task: "Essay" });
        const before = await pulse(room.id);
        await api(ben, path + "/together", 200, "POST", { status: "here", task: "Essay" });
        await api(ben, path + "/together", 200, "POST", { status: "here", task: " Essay " });
        assert.equal(await pulse(room.id), before, "heartbeats do not pulse");
        await api(ben, path + "/together", 200, "POST", { status: "here", task: null });
        assert.equal(await pulse(room.id), before + 1, "a change pulses once");
        checked += 2;

        // ----- reactions -----
        state = await api(ben, path + "/together", 200, "POST", { reaction: "wave" });
        assert.equal(state.people.find((p) => p.you).reaction, "wave");
        assert.ok(Date.parse(state.people.find((p) => p.you).reaction_at) > Date.now() - 10_000);
        state = await api(ben, path + "/together", 200, "POST", { reaction: "nice" });
        assert.equal(state.people.find((p) => p.you).reaction, "wave", "a second reaction inside two seconds is dropped");
        assert.equal((await api(ana, path + "/together")).people.find((p) => !p.you).reaction, "wave", "others see it");
        await Promise.all(Array.from({ length: 12 }, () => api(ben, path + "/together", 200, "POST", { reaction: "back" })));

        // ----- shared lighting and radio -----
        assert.deepEqual(await api(ana, path + "/mood", 200, "PUT", { night: true, station: 2 }), { night: true, station: 2 });
        assert.deepEqual(await api(ben, path + "/mood", 200, "PUT", { weather: "rain", fairy: "party" }),
            { night: true, station: 2, weather: "rain", fairy: "party" });
        assert.equal((await api(ben, path + "/mood", 200, "PUT", { station: null })).station, null);
        for (const bad of [undefined, {}, { weather: "fog" }, { fairy: "disco" }, { station: 4 }, { station: -1 }, { station: 1.5 },
            { station: "1" }, { night: "yes" }, { night: null }, { theme: "mint" }, { night: true, volume: 1 }, [true]]) {
            await api(ana, path + "/mood", 400, "PUT", bad);
        }
        assert.deepEqual((await api(ana, path + "/together")).mood, { night: true, station: null, weather: "rain", fairy: "party" });
        // the flat group page still reads its own backdrop, untouched by the mood
        assert.equal((await api(ana, path + "/plan")).scene, null);

        // ----- one clock, run by the host -----
        await api(ben, path + "/plan", 403, "PATCH", { action: "start", revision: state.plan.revision });
        const started = await api(ana, path + "/plan", 200, "PATCH", { action: "start", revision: state.plan.revision });
        state = await api(ben, path + "/together");
        assert.equal(state.plan.ends_at, started.ends_at, "members see the host's deadline");
        assert.equal(state.plan.revision, started.revision);

        // ----- leaving, timing out, being removed -----
        await api(ben, path + "/together", 204, "POST", { leave: true });
        await api(ben, path + "/together", 204, "POST", { leave: true });
        assert.deepEqual((await api(ana, path + "/together")).people.map((p) => p.id), [id(ana)]);
        await api(ben, path + "/together", 200, "POST", {});
        const stale = await admin.from("study_room_seats").update({ seen_at: new Date(Date.now() - 80_000).toISOString() })
            .eq("room_id", room.id).eq("user_id", id(ben)).select();
        assert.equal(stale.data?.length, 1, "the test can age a seat");
        assert.deepEqual((await api(ana, path + "/together")).people.map((p) => p.id), [id(ana)], "a silent seat empties after 75 seconds");
        const quiet = await pulse(room.id);
        await api(ben, path + "/together", 200, "POST", {});
        assert.equal(await pulse(room.id), quiet + 1, "coming back pulses");
        checked += 2;

        // a new link retires the old one
        const fresh = (await api(ana, path + "/invite", 200, "POST")).code;
        assert.notEqual(fresh, code);
        await api(cat, "/rooms/join", 404, "POST", { code });
        await api(cat, "/rooms/join", 200, "POST", { code: fresh });
        assert.equal((await api(cat, path + "/together", 200, "POST", { task: "Maths" })).people.length, 3);
        const beforeRemoval = await pulse(room.id);
        await api(ana, `${path}/members/${id(cat)}`, 204, "DELETE");
        assert.equal(await pulse(room.id), beforeRemoval + 1, "removing a member tells the room");
        checked++;
        await api(cat, path + "/together", 404);
        await api(cat, path + "/together", 404, "POST", {});
        assert.ok(!(await api(ana, path + "/together")).people.some((p) => p.id === id(cat)), "a removed member's seat goes with them");

        // ----- twelve fit, and a crowd at the door cannot squeeze in a thirteenth -----
        const crowd = await Promise.all(Array.from({ length: 11 }, (_, index) => account(`Guest ${index}`)));
        const answers = await Promise.all(crowd.map((session) => raw("/rooms/join", {
            method: "POST", body: JSON.stringify({ code: fresh }),
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token } })));
        assert.equal(answers.filter((answer) => answer.status === 200).length, 10);
        assert.equal(answers.filter((answer) => answer.status === 409).length, 1);
        assert.equal((await api(ana, path + "/together")).members, 12);
        checked += 3;

        // ----- the room goes, and everything with it -----
        await api(ana, path, 204, "DELETE");
        await api(ana, path + "/together", 404);
        await api(ben, path + "/together", 404, "POST", {});
        await api(cat, "/rooms/join", 404, "POST", { code: fresh });
        for (const table of ["study_room_seats", "study_room_invites"]) {
            assert.equal((await admin.from(table).select("room_id").eq("room_id", room.id)).data.length, 0, `${table} is cleared`);
            checked++;
        }

        console.log(checked, "together checks passed");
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
