import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "../lib/storage.js";
import { settleStudy } from "../lib/timer.js";
import { phaseOrder } from "./data.js";

const initialTimer = { phase: "focus_minutes", remainingMs: null, endsAt: null, study: null, drafts: {} };
const doneKey = "studyroom:room:lastDone";

// The saved timer is shared with the timer page and may be old or damaged.
function loadTimer(storageKey) {
  const saved = readStorage(storageKey, {});
  const from = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const time = (value) => (Number.isFinite(value) && value >= 0 ? value : null);
  return {
    ...initialTimer,
    ...from,
    phase: phaseOrder.includes(from.phase) ? from.phase : "focus_minutes",
    remainingMs: time(from.remainingMs),
    endsAt: time(from.endsAt),
    planMs: time(from.planMs),
    study: from.study && typeof from.study === "object" ? from.study : null,
    drafts: from.drafts && typeof from.drafts === "object" ? from.drafts : {},
  };
}

export function chime(audio) {
  if (audio?.state !== "running") return;
  for (const [index, pitch] of [660, 880].entries()) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.value = 0.08;
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.start(audio.currentTime + index * 0.22);
    tone.stop(audio.currentTime + index * 0.22 + 0.2);
  }
}

// The room's timer. It reads and writes the same saved timer as the timer page,
// so a countdown started in one shows in the other.
export function useRoomTimer({ storageKey, preferences, onFocusDone }) {
  const [timer, setTimer] = useState(() => loadTimer(storageKey));
  const [now, setNow] = useState(Date.now);
  const current = useRef(timer);
  const audio = useRef(null);
  const done = useRef(onFocusDone);
  done.current = onFocusDone;

  useEffect(() => {
    const reload = () => {
      current.current = loadTimer(storageKey);
      setTimer(current.current);
      setNow(Date.now());
    };
    reload();
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, [storageKey]);

  const { phase, endsAt } = timer;
  const fullMs = preferences[phase] * 60_000;
  // A paused time longer than the mode allows comes from changed settings: show the full length.
  const remainingMs = endsAt ? Math.max(0, endsAt - now) : Math.min(timer.remainingMs ?? fullMs, fullMs);
  const running = Boolean(endsAt && remainingMs > 0);
  const finished = Boolean(endsAt) && remainingMs === 0;

  useEffect(() => {
    if (!running) return;
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, [running]);

  // Runs once per finished countdown, even across reloads.
  useEffect(() => {
    if (!finished || readStorage(doneKey, 0) === endsAt) return;
    writeStorage(doneKey, endsAt);
    if (preferences.sound_enabled) chime(audio.current);
    // The length this countdown was started with, not whatever the setting says now.
    const minutes = Math.round((timer.planMs ?? fullMs) / 60_000);
    if (phase === "focus_minutes" && minutes >= 1) done.current?.({ at: endsAt, minutes });
  }, [finished, endsAt, phase, preferences.sound_enabled, timer.planMs, fullMs]);

  useEffect(() => () => {
    audio.current?.close().catch(() => {});
    audio.current = null;
  }, []);

  function commit(next) {
    if (current.current.study?.pending) return; // the timer page is saving a session
    writeStorage(storageKey, next);
    current.current = next;
    setTimer(next);
    setNow(Date.now());
  }

  function start(from, at, duration, planMs) {
    const settled = settleStudy(from, at);
    commit({
      ...from, remainingMs: null, endsAt: at + duration, planMs,
      study: settled && { ...settled, segmentStartedAt: at },
    });
    if (preferences.sound_enabled && window.AudioContext) {
      audio.current ??= new window.AudioContext();
      audio.current.resume().catch(() => {});
    }
  }

  function toggle() {
    const from = current.current;
    const at = Date.now();
    if (from.endsAt > at) {
      commit({ ...from, remainingMs: from.endsAt - at, endsAt: null, study: settleStudy(from, at) });
      return;
    }
    const full = preferences[from.phase] * 60_000;
    const resuming = !from.endsAt && from.remainingMs != null && from.remainingMs <= full;
    // A resumed countdown keeps the length it began with; a fresh one takes the current setting.
    start(from, at, resuming ? from.remainingMs : full, resuming ? from.planMs ?? full : full);
  }

  function selectPhase(nextPhase, { begin = false } = {}) {
    const from = current.current;
    const at = Date.now();
    const reset = { ...from, phase: nextPhase, remainingMs: null, endsAt: null, planMs: null, study: settleStudy(from, at) };
    if (begin) start(reset, at, preferences[nextPhase] * 60_000, preferences[nextPhase] * 60_000);
    else commit(reset);
  }

  const seconds = Math.ceil(remainingMs / 1000);
  return {
    phase,
    running,
    finished,
    paused: !running && !finished && timer.remainingMs != null,
    clock: `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`,
    progress: fullMs ? 1 - remainingMs / fullMs : 0,
    toggle,
    selectPhase,
    reset: () => selectPhase(current.current.phase),
    cyclePhase: () => selectPhase(phaseOrder[(phaseOrder.indexOf(current.current.phase) + 1) % phaseOrder.length]),
    startBreak: () => selectPhase("short_break_minutes", { begin: true }),
  };
}
