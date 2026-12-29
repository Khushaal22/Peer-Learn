import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "./storage.js";

export const sounds = {
  rain: "Rain", thunder: "Thunderstorm", forest: "Forest", ocean: "Ocean waves",
  cafe: "Café", noise: "White noise", fire: "Fireplace", lofi: "Lo-fi",
};

// Built-in background scenes, keyed by the file name in /public/scenes.
export const catalog = {
  mountains: "Mountain Sunset",
  anime: "Mount Fuji at Dusk",
  city: "Anime Study Vibe",
  cozy: "Forest Workspace",
  rainy: "Lakeside Study",
  library: "Kashi",
  nature: "Twilight Drive",
};

// Order the homepage and guest room show the built-in scenes in.
export const sceneList = ["cozy", "rainy", "mountains", "anime", "city", "library", "nature"]
  .filter((id) => catalog[id])
  .map((id) => ({ id, name: catalog[id] }));

// The guest room opens on the scene last picked on the homepage or in the room.
export const guestSceneKey = "studyroom:guest:scene";

export const defaults = {
  background: "mountains", brightness: 1, overlay: 0.22, blur: 0, opacity: 0.86,
  reducedMotion: false, quote: 0, master: 0.65, muted: false,
  sounds: Object.fromEntries(Object.keys(sounds).map((id) => [
    id, { volume: 0.45, enabled: false },
  ])),
  widgets: {
    timer: { state: "open", x: 0, y: 0 },
    goals: { state: "closed", x: 0.47, y: 0 },
    stats: { state: "closed", x: 0.99, y: 0.5 },
    quote: { state: "open", x: 1, y: 1 },
  },
};

async function request(session, signal, body) {
  const timeout = AbortSignal.timeout(10_000);
  const reply = await fetch("/api/preferences/workspace", {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    keepalive: Boolean(body),
    method: body ? "PUT" : "GET",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await reply.json().catch(() => null);
  if (!reply.ok || !data) {
    throw new Error(data?.error ?? "Workspace preferences could not be synchronized.");
  }
  return data;
}

function mergeSettings(base, patch) {
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    next[key] = value && typeof value === "object"
      ? mergeSettings(base[key] ?? {}, value)
      : value;
  }
  return next;
}

function changedSettings(before, after) {
  const patch = {};
  for (const [key, value] of Object.entries(after)) {
    if (before[key] === value) continue;
    if (value && typeof value === "object") {
      const children = changedSettings(before[key] ?? {}, value);
      if (Object.keys(children).length) patch[key] = children;
    } else {
      patch[key] = value;
    }
  }
  return patch;
}

export function useWorkspace(session) {
  const storageKey = `studyroom:${session.user.id}:workspace`;
  const [cached] = useState(() => readStorage(storageKey, {}));
  const [value, setValue] = useState(() =>
    mergeSettings(mergeSettings(defaults, cached.saved ?? {}), cached.pending ?? {}),
  );
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const serverValue = useRef(cached.saved ?? {});
  const pending = useRef(cached.pending ?? {});
  const loaded = useRef(false);
  const latest = useRef(value);
  const active = useRef(false);
  const saving = useRef(false);
  const currentSession = useRef(session);
  currentSession.current = session;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    active.current = true;
    request(currentSession.current, signal)
      .then((saved) => {
        if (signal.aborted) return;
        serverValue.current = mergeSettings(defaults, saved);
        loaded.current = true;
        latest.current = mergeSettings(serverValue.current, pending.current);
        setValue(latest.current);
        writeStorage(storageKey, { saved: serverValue.current, pending: pending.current });
        setError("");
        void flush();
      })
      .catch((failure) => {
        if (!signal.aborted) setError(failure.message);
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [attempt, storageKey]);

  async function flush() {
    if (saving.current || !active.current || !loaded.current) return;
    saving.current = true;

    try {
      while (active.current && Object.keys(pending.current).length) {
        const batch = pending.current;
        const next = mergeSettings(serverValue.current, batch);
        serverValue.current = await request(currentSession.current, undefined, next);
        if (!active.current) return;
        if (pending.current === batch) pending.current = {};
        writeStorage(storageKey, { saved: serverValue.current, pending: pending.current });
      }
      if (active.current) setError("");
    } catch (failure) {
      if (active.current) setError(failure.message);
    } finally {
      saving.current = false;
    }
  }

  function update(change) {
    const previous = latest.current;
    const patch = changedSettings(previous, change(previous));
    if (!Object.keys(patch).length) return;
    const next = mergeSettings(previous, patch);
    pending.current = mergeSettings(pending.current, patch);
    latest.current = next;
    writeStorage(storageKey, { saved: serverValue.current, pending: pending.current });
    setValue(next);
    void flush();
  }

  return {
    value, error, update,
    retry: () => {
      if (loaded.current) void flush();
      else setAttempt((current) => current + 1);
    },
  };
}
