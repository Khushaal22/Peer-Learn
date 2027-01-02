import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "../lib/storage.js";
import { defaults as workspaceDefaults } from "../lib/workspace.js";
import { cleanRoom, loadLog, loadRoom, loadTasks, logKey, roomKey, soundsKey, tasksKey } from "./data.js";

// Where the room keeps things.
// Guests: this browser only. Signed in: the account, with a copy here so the
// room opens at once and keeps working offline. Changes made offline wait in
// an outbox and are sent when the connection returns; every request is safe to
// repeat, so a retry never doubles anything.

export const limits = { tasks: 300, notes: 500, title: 160, note: 200 };
const emptyData = { tasks: { items: [], notes: [], current: null }, log: [] };
const retryMs = 15_000;

function loadMix() {
  const saved = readStorage(soundsKey, {});
  const mix = {};
  for (const [id, fallback] of Object.entries(workspaceDefaults.sounds)) {
    const sound = saved && typeof saved === "object" ? saved[id] : null;
    const volume = Number(sound?.volume);
    mix[id] = {
      volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : fallback.volume,
      enabled: sound?.enabled === true,
    };
  }
  return mix;
}

function cleanTasks(saved) {
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const items = (Array.isArray(saved?.items) ? saved.items : [])
    .filter((task) => task && typeof task.id === "string" && text(task.title, limits.title).trim())
    .map((task) => ({ id: task.id, title: text(task.title, limits.title), done: task.done === true }));
  const ids = new Set(items.map((task) => task.id));
  const notes = (Array.isArray(saved?.notes) ? saved.notes : [])
    .filter((note) => note && typeof note.id === "string" && text(note.text, limits.note).trim())
    .map((note) => ({
      id: note.id, text: text(note.text, limits.note), taskId: ids.has(note.taskId) ? note.taskId : null,
    }));
  return { items, notes, current: ids.has(saved?.current) ? saved.current : null };
}

function cleanLog(saved) {
  return (Array.isArray(saved) ? saved : [])
    .filter((entry) => entry && Number.isFinite(entry.at) && Number.isFinite(entry.minutes) && entry.minutes > 0)
    .map((entry) => ({
      id: typeof entry.id === "string" ? entry.id : null,
      at: entry.at,
      minutes: Math.min(180, entry.minutes),
      task: typeof entry.task === "string" ? entry.task.slice(0, limits.title) : "",
    }))
    .sort((a, b) => b.at - a.at);
}

function loadLocal(uid) {
  if (!uid) return { tasks: cleanTasks(loadTasks()), log: cleanLog(loadLog()) };
  const cache = readStorage(`studyroom:${uid}:room:data`, null);
  return { tasks: cleanTasks(cache?.tasks), log: cleanLog(cache?.log) };
}

function saveLocal(uid, data) {
  if (uid) return writeStorage(`studyroom:${uid}:room:data`, data);
  const tasks = writeStorage(tasksKey, data.tasks);
  return writeStorage(logKey, data.log.slice(0, 400)) && tasks;
}

async function request(token, path, { method = "GET", body, signal } = {}) {
  const response = await fetch(`/api/room${path}`, {
    method,
    // a request that never answers must not hold up everything queued behind it
    signal: signal ?? AbortSignal.timeout?.(20_000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = new Error(data?.error ?? `Room request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function send(token, op) {
  switch (op.k) {
    case "task+": return request(token, "/tasks", { method: "POST", body: { id: op.id, title: op.title } });
    case "task~": return request(token, `/tasks/${op.id}`, { method: "PATCH", body: op.change });
    case "task-": return request(token, `/tasks/${op.id}`, { method: "DELETE" });
    case "note+": return request(token, "/notes", { method: "POST", body: { id: op.id, task_id: op.taskId, body: op.text } });
    case "note-": return request(token, `/notes/${op.id}`, { method: "DELETE" });
    case "session": return request(token, "/sessions", {
      method: "POST",
      body: { id: op.id, task_id: op.taskId, minutes: op.minutes, finished_at: new Date(op.at).toISOString() },
    });
    case "settings": return request(token, "/settings", { method: "PUT", body: op.settings });
    default: return null; // an op this version does not know: let it go
  }
}

// A request the server will never accept. Retrying cannot help, so it is dropped.
const hopeless = (status) => [400, 404, 409, 413, 422].includes(status);

export function useRoomData(session, say) {
  const uid = session?.user.id ?? null;
  const [room, setRoomState] = useState(loadRoom);
  const [mix, setMixState] = useState(loadMix);
  const [data, setDataState] = useState(() => loadLocal(uid));
  const [sync, setSync] = useState(uid ? "loading" : "guest"); // guest | loading | synced | offline | signin
  const live = useRef({ uid, room, mix, data, token: session?.access_token });
  live.current.token = session?.access_token;
  const flushing = useRef(null);
  const retry = useRef(0);
  const settingsTimer = useRef(0);
  const tell = useRef(say);
  tell.current = say;

  // The outbox is written down so it survives a reload. If the browser refuses
  // to store it (full, or private mode), the changes wait in memory instead.
  const unwritten = useRef([]);
  const outboxKey = (id) => `studyroom:${id}:room:outbox`;
  const storedOps = (id) => {
    const ops = readStorage(outboxKey(id), []);
    return Array.isArray(ops) ? ops.filter((op) => op && typeof op.k === "string") : [];
  };
  const readOutbox = (id) => {
    const stored = storedOps(id);
    const seen = new Set(stored.map((op) => op.n));
    return [...stored, ...unwritten.current.filter((op) => op.u === id && !seen.has(op.n))];
  };
  const dropOp = (id, n) => {
    unwritten.current = unwritten.current.filter((op) => op.n !== n);
    const stored = storedOps(id);
    if (stored.some((op) => op.n === n)) writeStorage(outboxKey(id), stored.filter((op) => op.n !== n));
  };

  function setData(next) {
    live.current.data = next;
    saveLocal(live.current.uid, next);
    setDataState(next);
  }

  function queue(...ops) {
    const id = live.current.uid;
    if (!id) return;
    const fresh = ops.map((op) => ({ ...op, n: crypto.randomUUID() }));
    // Only the newest settings matter; everything else keeps its order.
    const older = (op) => !(op.k === "settings" && fresh.some((next) => next.k === "settings"));
    unwritten.current = unwritten.current.filter(older);
    if (!writeStorage(outboxKey(id), [...storedOps(id).filter(older), ...fresh].slice(-2000))) {
      unwritten.current = [...unwritten.current, ...fresh.map((op) => ({ ...op, u: id }))].slice(-2000);
    }
    void flush();
  }

  function settingsPayload() {
    const { room: r, mix: m, data: d } = live.current;
    const current = d.tasks.current;
    return {
      night: r.night, weather: r.weather, fairy: r.fairy, theme: r.theme, labels: r.labels, calm: r.calm,
      volume: r.volume, station: r.station,
      current: /^[0-9a-f-]{36}$/i.test(current ?? "") ? current : null,
      sounds: m,
    };
  }

  // Sliders fire many changes a second; the account only needs where they stop.
  function queueSettings() {
    if (!live.current.uid) return;
    window.clearTimeout(settingsTimer.current);
    settingsTimer.current = window.setTimeout(() => queue({ k: "settings", settings: settingsPayload() }), 700);
  }

  function applyServer(id, server) {
    const tasks = cleanTasks({
      items: server.tasks.map((task) => ({ id: task.id, title: task.title, done: task.is_done })),
      notes: server.notes.map((note) => ({ id: note.id, text: note.body, taskId: note.task_id })),
      current: server.settings?.current ?? live.current.data.tasks.current,
    });
    const log = cleanLog(server.sessions.map((row) => ({
      id: row.id,
      at: Date.parse(row.finished_at),
      minutes: Math.max(1, Math.round(row.focus_ms / 60000)),
      task: row.task_title === "Focus session" && !row.task_id ? "" : row.task_title,
    })));
    if (live.current.uid !== id) return;
    setData({ tasks, log });

    if (server.settings) {
      const { sounds, current: _current, ...rest } = server.settings;
      const nextRoom = cleanRoom(rest);
      live.current.room = nextRoom;
      live.current.mix = sounds;
      writeStorage(roomKey, nextRoom);
      writeStorage(soundsKey, sounds);
      setRoomState(nextRoom);
      setMixState(sounds);
    } else {
      queueSettings(); // first visit on this account: keep how the room looks now
    }
  }

  function flush() {
    if (!live.current.uid) return Promise.resolve();
    flushing.current ??= (async () => {
      // Yield once. With nothing to send, the rest would otherwise finish before the
      // line above stores this promise, and a finished run would look busy for good.
      await null;
      const id = live.current.uid;
      if (!id) { // signed out while this waited its turn
        flushing.current = null;
        return;
      }
      window.clearTimeout(retry.current);
      try {
        let refetch = live.current.loaded !== id;
        for (;;) {
          for (let op; (op = readOutbox(id)[0]);) {
            if (live.current.uid !== id) return;
            try {
              await send(live.current.token, op);
            } catch (error) {
              if (!hopeless(error.status)) throw error;
              refetch = true; // the account disagrees with this browser: take its word
            }
            dropOp(id, op.n);
          }
          if (!refetch) break;
          const server = await request(live.current.token, "/");
          if (live.current.uid !== id) return;
          if (readOutbox(id).length) continue; // something changed while loading: send it, then look again
          applyServer(id, server);
          live.current.loaded = id;
          refetch = false;
        }
        setSync("synced");
      } catch (error) {
        if (live.current.uid !== id) return;
        const expired = error.status === 401 || error.status === 403;
        setSync(expired ? "signin" : "offline");
        if (!expired) retry.current = window.setTimeout(() => void flush(), retryMs);
      } finally {
        flushing.current = null;
        // The account changed while this ran: start over for the new one.
        if (live.current.uid && live.current.uid !== id) void flush();
      }
    })();
    return flushing.current;
  }

  // Switching between guest and an account, or between accounts.
  useEffect(() => {
    live.current.uid = uid;
    live.current.loaded = null;
    window.clearTimeout(retry.current);
    const local = loadLocal(uid);

    if (!uid) {
      live.current.data = local;
      setDataState(local);
      setSync("guest");
      return undefined;
    }

    // Work done as a guest moves into the account the first time it signs in here.
    const guest = loadLocal(null);
    const moved = guest.tasks.items.length + guest.tasks.notes.length + guest.log.length;
    if (moved) {
      const isId = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value ?? "");
      const tasks = guest.tasks.items.filter((task) => isId(task.id));
      const taskIds = new Set(tasks.map((task) => task.id));
      const notes = guest.tasks.notes.filter((note) => isId(note.id));
      const sessions = guest.log.map((entry) => ({ ...entry, id: isId(entry.id) ? entry.id : crypto.randomUUID() }));
      const ops = [
        // oldest first, so the account lists them in the order they were written
        ...[...tasks].reverse().map((task) => ({ k: "task+", id: task.id, title: task.title })),
        ...tasks.filter((task) => task.done).map((task) => ({ k: "task~", id: task.id, change: { is_done: true } })),
        ...notes.map((note) => ({
          k: "note+", id: note.id, taskId: taskIds.has(note.taskId) ? note.taskId : null, text: note.text,
        })),
        ...sessions.map((entry) => ({
          k: "session", id: entry.id, taskId: tasks.find((task) => task.title === entry.task)?.id ?? null, minutes: Math.max(1, Math.round(entry.minutes)), at: entry.at,
        })),
      ].map((op) => ({ ...op, n: crypto.randomUUID() }));
      // The outbox is written before the guest copy is cleared: a crash in between repeats, never loses.
      if (writeStorage(outboxKey(uid), [...storedOps(uid), ...ops].slice(-2000))) {
        local.tasks = cleanTasks({
          items: [...tasks, ...local.tasks.items],
          notes: [...local.tasks.notes, ...notes],
          current: local.tasks.current ?? guest.tasks.current,
        });
        local.log = cleanLog([...sessions, ...local.log]);
        saveLocal(uid, local);
        saveLocal(null, emptyData);
        tell.current?.("Your guest tasks and sessions moved to your account");
      }
    }

    live.current.data = local;
    setDataState(local);
    setSync("loading");
    void flush();

    const wake = () => {
      if (document.visibilityState === "visible" && live.current.uid === uid) void flush();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      window.clearTimeout(retry.current);
      window.clearTimeout(settingsTimer.current);
    };
  }, [uid]);

  // A fresh token after an expired one: try again.
  useEffect(() => {
    if (uid && live.current.token && sync === "signin") void flush();
  }, [session?.access_token]);

  // Another tab of this browser changed something.
  useEffect(() => {
    function mirror(event) {
      if (event.key === roomKey) {
        live.current.room = loadRoom();
        setRoomState(live.current.room);
      } else if (event.key === soundsKey) {
        live.current.mix = loadMix();
        setMixState(live.current.mix);
      } else if (event.key === null || event.key === tasksKey || event.key === logKey
        || event.key === `studyroom:${live.current.uid}:room:data`) {
        live.current.data = loadLocal(live.current.uid);
        setDataState(live.current.data);
      }
    }
    window.addEventListener("storage", mirror);
    return () => window.removeEventListener("storage", mirror);
  }, []);

  function setRoom(change) {
    const next = cleanRoom({ ...live.current.room, ...change });
    live.current.room = next;
    writeStorage(roomKey, next);
    setRoomState(next);
    queueSettings();
  }

  function setMix(next) {
    live.current.mix = next;
    writeStorage(soundsKey, next);
    setMixState(next);
    queueSettings();
  }

  const tasksNow = () => live.current.data.tasks;
  const setTasks = (tasks) => setData({ ...live.current.data, tasks });

  const ops = {
    addTask(title) {
      const text = title.trim().slice(0, limits.title);
      const tasks = tasksNow();
      if (!text) return false;
      if (tasks.items.length >= limits.tasks) {
        tell.current?.("That is a lot of tasks. Delete some before adding more.");
        return false;
      }
      const id = crypto.randomUUID();
      const current = tasks.current ?? id;
      setTasks({ ...tasks, items: [{ id, title: text, done: false }, ...tasks.items], current });
      queue({ k: "task+", id, title: text });
      if (current !== tasks.current) queueSettings();
      return true;
    },
    setDone(id, done) {
      const tasks = tasksNow();
      if (!tasks.items.some((task) => task.id === id)) return;
      const current = done && tasks.current === id ? null : tasks.current;
      setTasks({ ...tasks, items: tasks.items.map((task) => (task.id === id ? { ...task, done } : task)), current });
      queue({ k: "task~", id, change: { is_done: done } });
      if (current !== tasks.current) queueSettings();
    },
    removeTask(id) {
      const tasks = tasksNow();
      if (!tasks.items.some((task) => task.id === id)) return;
      setTasks({
        items: tasks.items.filter((task) => task.id !== id),
        notes: tasks.notes.filter((note) => note.taskId !== id),
        current: tasks.current === id ? null : tasks.current,
      });
      queue({ k: "task-", id });
      if (tasks.current === id) queueSettings();
    },
    setCurrent(id) {
      const tasks = tasksNow();
      setTasks({ ...tasks, current: id });
      queueSettings();
    },
    addNote(text, taskId) {
      const body = text.trim().slice(0, limits.note);
      const tasks = tasksNow();
      if (!body) return false;
      if (tasks.notes.length >= limits.notes) {
        tell.current?.("The notebook is full. Delete some notes first.");
        return false;
      }
      const id = crypto.randomUUID();
      const owner = tasks.items.some((task) => task.id === taskId) ? taskId : null;
      setTasks({ ...tasks, notes: [...tasks.notes, { id, text: body, taskId: owner }] });
      queue({ k: "note+", id, taskId: owner, text: body });
      return true;
    },
    removeNote(id) {
      const tasks = tasksNow();
      if (!tasks.notes.some((note) => note.id === id)) return;
      setTasks({ ...tasks, notes: tasks.notes.filter((note) => note.id !== id) });
      queue({ k: "note-", id });
    },
  };

  function addSession({ at, minutes, taskId, task }) {
    const whole = Math.min(180, Math.max(1, Math.round(minutes)));
    const id = crypto.randomUUID();
    const log = cleanLog([{ id, at, minutes: whole, task: task ?? "" }, ...live.current.data.log]);
    setData({ ...live.current.data, log });
    queue({ k: "session", id, taskId: taskId ?? null, minutes: whole, at });
  }

  return {
    room, setRoom, mix, setMix, tasks: data.tasks, log: data.log, ops, addSession,
    sync, retrySync: () => void flush(),
  };
}

// Who is studying right now. Guests get the head count; an account also shares
// its own status and sees the names of people from its group rooms.
export function useStudying(session, status) {
  const [studying, setStudying] = useState({ count: 0, people: [], known: false });
  const token = useRef(session?.access_token);
  token.current = session?.access_token;
  const uid = session?.user.id ?? null;

  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();

    async function beat() {
      try {
        const answer = uid
          ? await request(token.current, "/presence", { method: "POST", body: { status }, signal: controller.signal })
          : await request(null, "/studying", { signal: controller.signal });
        if (!stopped && answer && Number.isFinite(answer.count)) {
          setStudying({
            count: Math.max(0, answer.count),
            people: Array.isArray(answer.people) ? answer.people : [],
            known: true,
          });
        }
      } catch {
        if (!stopped) setStudying((current) => ({ ...current, known: false }));
      }
    }

    void beat();
    const interval = window.setInterval(beat, uid ? 45_000 : 60_000);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [uid, status]);

  // Leaving the page: stop showing as studying straight away.
  useEffect(() => {
    if (!uid) return undefined;
    const leave = () => {
      fetch("/api/room/presence", {
        method: "POST",
        keepalive: true,
        headers: { Authorization: `Bearer ${token.current}`, "Content-Type": "application/json" },
        body: JSON.stringify({ status: null }),
      }).catch(() => {});
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [uid]);

  return studying;
}
