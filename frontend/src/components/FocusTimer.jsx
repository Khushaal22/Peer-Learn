import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "../lib/storage.js";

const phases = {
  focus_minutes: "Focus",
  short_break_minutes: "Short break",
  long_break_minutes: "Long break",
};

const initialTimer = {
  phase: "focus_minutes",
  remainingMs: null,
  endsAt: null,
};

function playChime(audio) {
  if (audio?.state !== "running") return;

  const tone = audio.createOscillator();
  const volume = audio.createGain();

  tone.frequency.value = 660;
  volume.gain.value = 0.08;
  tone.connect(volume);
  volume.connect(audio.destination);

  tone.start();
  tone.stop(audio.currentTime + 0.2);
}

export default function FocusTimer({ preferences, storageKey }) {
  const [timer, setTimer] = useState(() =>
    readStorage(storageKey, initialTimer),
  );
  const [now, setNow] = useState(Date.now);
  const audioRef = useRef(null);
  const chimedDeadline = useRef(null);

  const { phase, endsAt } = timer;
  const phaseDuration = preferences[phase] * 60_000;
  const remainingMs = endsAt
    ? Math.max(0, endsAt - now)
    : timer.remainingMs ?? phaseDuration;
  const running = Boolean(endsAt && remainingMs > 0);
  const finished = remainingMs === 0;

  useEffect(() => {
    writeStorage(storageKey, timer);
  }, [storageKey, timer]);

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

  useEffect(() => {
    if (endsAt && finished && chimedDeadline.current !== endsAt) {
      chimedDeadline.current = endsAt;

      if (preferences.sound_enabled) {
        playChime(audioRef.current);
      }
    }
  }, [endsAt, finished, preferences.sound_enabled]);

  useEffect(() => {
    return () => {
      audioRef.current?.close().catch(() => {});
      audioRef.current = null;
    };
  }, []);

  function selectPhase(nextPhase) {
    setTimer({ phase: nextPhase, remainingMs: null, endsAt: null });
  }

  function toggleTimer() {
    const clickedAt = Date.now();
    setNow(clickedAt);

    if (endsAt && endsAt > clickedAt) {
      setTimer({ phase, remainingMs: endsAt - clickedAt, endsAt: null });
      return;
    }

    if (preferences.sound_enabled && window.AudioContext) {
      audioRef.current ??= new window.AudioContext();
      audioRef.current.resume().catch(() => {});
    }

    const duration = endsAt ? phaseDuration : remainingMs;
    setTimer({ phase, remainingMs: null, endsAt: clickedAt + duration });
  }

  const seconds = Math.ceil(remainingMs / 1000);
  const minutesText = String(Math.floor(seconds / 60)).padStart(2, "0");
  const secondsText = String(seconds % 60).padStart(2, "0");
  const idleAction = timer.remainingMs === null ? "Start" : "Resume";
  const action = running ? "Pause" : finished ? "Start again" : idleAction;

  return (
    <section className="timer-card" aria-labelledby="solo-desk-title">
      <h1 id="solo-desk-title">Solo desk</h1>

      <div className="controls mode-switch" role="group" aria-label="Timer mode">
        {Object.entries(phases).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={phase === value}
            onClick={() => selectPhase(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="countdown" role="timer">
        {minutesText}:{secondsText}
      </div>

      {finished && <p role="status">{phases[phase]} complete.</p>}

      <div className="controls timer-actions">
        <button type="button" className="primary" onClick={toggleTimer}>
          {action}
        </button>
        <button type="button" onClick={() => selectPhase(phase)}>
          Reset
        </button>
      </div>
    </section>
  );
}