import { useEffect, useRef, useState } from "react";
import { requestRoom } from "../lib/rooms.js";
import { supabase } from "../lib/supabase.js";

// Studying together: one 3D room that several people have open at once.
// The server holds the truth (the clock's deadline, the lighting, who is here);
// this hook keeps a copy, checks in so others can see us, and looks again
// whenever Realtime says the room changed.

export const reactions = { wave: "Hi!", nice: "Nice work", break: "Break?", back: "I'm back" };
export const roomHash = (id) => `#room/${id}`;
export const inviteLink = (code) => `${window.location.origin}${window.location.pathname}#join/${code}`;

// Accepts a whole invite link or just its code.
export function readInviteCode(text) {
  return /(?:^|[/#=\s])([a-f0-9]{20})\s*$/i.exec(String(text).trim())?.[1]?.toLowerCase() ?? null;
}

const HEARTBEAT = 25_000; // a seat lasts 75 seconds on the server
const POLL_WITHOUT_REALTIME = 4_000;

// The server takes 1 to 160 characters; anything else would fail the whole check-in.
function shownTask(task) {
  const text = typeof task === "string" ? [...task.replaceAll("\0", "").trim()].slice(0, 160).join("").trim() : "";
  return text || null;
}

function cleanState(answer, offset) {
  if (!answer || typeof answer !== "object" || !answer.room || !answer.plan) return null;
  const plan = answer.plan;
  const duration = Number.isInteger(plan.duration_minutes) ? plan.duration_minutes : 25;
  const mood = answer.mood && typeof answer.mood === "object" ? answer.mood : {};
  return {
    room: { id: String(answer.room.id), name: String(answer.room.name ?? "Room"), ownerId: answer.room.owner_id },
    members: Number.isInteger(answer.members) ? answer.members : 0,
    mood: {
      ...(typeof mood.night === "boolean" && { night: mood.night }),
      ...(["clear", "rain", "snow"].includes(mood.weather) && { weather: mood.weather }),
      ...(["off", "on", "party"].includes(mood.fairy) && { fairy: mood.fairy }),
      station: [0, 1, 2, 3].includes(mood.station) ? mood.station : null,
    },
    people: (Array.isArray(answer.people) ? answer.people : [])
      .filter((person) => person && typeof person.id === "string")
      .map((person) => ({
        id: person.id,
        name: typeof person.name === "string" && person.name.trim() ? person.name : "Study partner",
        you: person.you === true,
        host: person.host === true,
        status: person.status === "break" ? "break" : "here",
        task: typeof person.task === "string" && person.task.trim() ? person.task : null,
        reaction: reactions[person.reaction] ? person.reaction : null,
        reactionAt: Date.parse(person.reaction_at) || 0,
      })),
    plan: {
      revision: Number.isInteger(plan.revision) ? plan.revision : 0,
      minutes: duration,
      remainingMs: Number.isFinite(plan.remaining_ms) ? plan.remaining_ms : duration * 60_000,
      endsAt: Date.parse(plan.ends_at) || null,
      offset, // server clock minus this device's clock
    },
  };
}

export function useGroupRoom(session, roomId, { status, task }) {
  const [state, setState] = useState(null);
  const [phase, setPhase] = useState("off"); // off | loading | ready | offline | gone
  const uid = session?.user.id ?? null;
  const on = Boolean(uid && roomId);

  const live = useRef({});
  live.current = { session, status, task, state };
  const order = useRef({ sent: 0, taken: 0 });
  const control = useRef(null);

  useEffect(() => {
    setState(null);
    setPhase(on ? "loading" : "off");
    if (!on) return undefined;

    let stopped = false;
    let realtime = false;
    let pollTimer = 0;
    let nudgeTimer = 0;
    let reseatTimer = 0;
    let gone = false; // nothing left to leave
    const path = `/${roomId}`;

    // Answers can arrive out of order; only one newer than the last taken is kept.
    async function exchange(send) {
      const turn = ++order.current.sent;
      const before = Date.now();
      try {
        const answer = await send();
        if (stopped || !answer || turn < order.current.taken) return;
        const next = cleanState(answer, Date.parse(answer.plan?.server_time) - (before + Date.now()) / 2);
        if (!next) return;
        order.current.taken = turn;
        setState(next);
        setPhase("ready");
        // A "leave" from a page that was closing can land after this page sat down. Sit down again.
        if (!next.people.some((person) => person.you)) {
          window.clearTimeout(reseatTimer);
          reseatTimer = window.setTimeout(() => void checkin(), 500);
        }
      } catch (error) {
        if (stopped) return;
        // 404: the room is gone, or we were removed from it. Anything else may pass.
        if (error.status === 404) {
          gone = true;
          setPhase("gone");
        }
        else setPhase((current) => (current === "ready" || current === "offline" ? "offline" : "loading"));
      }
    }

    const look = () => exchange(() => requestRoom(live.current.session, `${path}/together`));
    const checkin = (extra) => exchange(() => requestRoom(live.current.session, `${path}/together`, {
      method: "POST",
      body: { status: live.current.status, task: shownTask(live.current.task), ...extra },
    }));

    function schedulePoll() {
      window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => {
        if (!realtime) void look();
        schedulePoll();
      }, POLL_WITHOUT_REALTIME);
    }
    function nudge() {
      window.clearTimeout(nudgeTimer);
      nudgeTimer = window.setTimeout(look, 120); // several changes close together need one look
    }

    void checkin();
    const beat = window.setInterval(checkin, HEARTBEAT);
    schedulePoll();

    const channel = supabase?.channel(`together-${roomId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "study_rooms", filter: `id=eq.${roomId}` }, nudge)
      .subscribe((channelStatus) => {
        realtime = channelStatus === "SUBSCRIBED";
        if (realtime) nudge();
      });

    const onVisible = () => {
      if (document.visibilityState === "visible") void checkin();
    };
    const leave = () => {
      const token = live.current.session?.access_token;
      if (!token || gone) return;
      fetch(`/api/rooms${path}/together`, {
        method: "POST",
        keepalive: true,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ leave: true }),
      }).catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("pagehide", leave);

    control.current = { look, checkin, path, forget: () => { gone = true; } };
    return () => {
      stopped = true;
      control.current = null;
      window.clearInterval(beat);
      window.clearTimeout(pollTimer);
      window.clearTimeout(nudgeTimer);
      window.clearTimeout(reseatTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("pagehide", leave);
      if (channel) void supabase.removeChannel(channel);
      leave();
    };
  }, [on, uid, roomId]);

  // What we show others changed: tell the room now rather than at the next heartbeat.
  const shown = useRef("");
  useEffect(() => {
    const key = `${roomId}|${status}|${task ?? ""}`;
    if (phase === "ready" && shown.current && shown.current !== key) void control.current?.checkin();
    shown.current = key;
  }, [phase, roomId, status, task]);

  const isOwner = Boolean(state && uid && state.room.ownerId === uid);

  // The host's clock commands. Each one names the version it changes, so two
  // hosts' tabs cannot both act on the same moment.
  async function send(command) {
    const current = live.current.state;
    if (!control.current || !current) return "The room is still loading.";
    try {
      const plan = await requestRoom(live.current.session, `${control.current.path}/plan`, {
        method: "PATCH", body: { ...command, revision: current.plan.revision },
      });
      // take the new clock at once; the full look that follows fills in the rest
      setState((previous) => previous && {
        ...previous,
        plan: {
          revision: plan.revision,
          minutes: plan.duration_minutes,
          remainingMs: plan.remaining_ms,
          endsAt: Date.parse(plan.ends_at) || null,
          offset: previous.plan.offset,
        },
      });
      live.current.state = { ...current, plan: { ...current.plan, revision: plan.revision } };
      void control.current?.look();
      return "";
    } catch (error) {
      void control.current?.look();
      return error.status === 403 ? "Only the host can run the clock." : error.message;
    }
  }

  async function setMood(patch) {
    if (!control.current) return;
    setState((previous) => previous && { ...previous, mood: { ...previous.mood, ...patch } }); // show it now
    try {
      await requestRoom(live.current.session, `${control.current.path}/mood`, { method: "PUT", body: patch });
    } catch {
      void control.current?.look(); // put back what the room really has
    }
  }

  return {
    on,
    phase,
    state,
    isOwner,
    send,
    setMood,
    react: (kind) => void control.current?.checkin({ reaction: kind }),
    forget: () => control.current?.forget(), // the room was just deleted or left for good
    invite: (fresh = false) => requestRoom(live.current.session, `/${roomId}/invite`, { method: fresh ? "POST" : "GET" })
      .then((answer) => answer.code),
  };
}

function clockText(ms) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// The shared countdown, read from the room's deadline. Nobody's browser counts it down.
export function useGroupClock(plan) {
  const [now, setNow] = useState(Date.now);
  const endsAt = plan?.endsAt ?? null;
  useEffect(() => {
    if (!endsAt) return undefined;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(tick);
  }, [endsAt]);

  if (!plan) return { known: false, clock: "--:--", running: false, paused: false, finished: false, endsAt: null, minutes: 25 };
  const fullMs = plan.minutes * 60_000;
  const ms = endsAt ? Math.max(0, endsAt - now - plan.offset) : plan.remainingMs;
  return {
    known: true,
    clock: clockText(ms),
    running: Boolean(endsAt) && ms > 0,
    paused: !endsAt && ms > 0 && ms < fullMs,
    finished: ms <= 0,
    endsAt,
    minutes: plan.minutes,
  };
}
