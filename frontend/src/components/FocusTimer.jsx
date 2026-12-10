import { useEffect, useRef, useState } from "react";
import { readStorage, writeStorage } from "../lib/storage.js";
import StudyPanel from "./StudyPanel.jsx";

const phases = {
  focus_minutes: "Focus",
  short_break_minutes: "Short break",
  long_break_minutes: "Long break",
};

const initialTimer = {
  phase: "focus_minutes",
  remainingMs: null,
  endsAt: null,
  study: null,
};

const maxDuration = 2_147_483_647;

function studyTotals(timer, now) {
  const study = timer.study;
  const elapsed = study?.segmentStartedAt != null && timer.endsAt != null
    ? Math.max(0, Math.min(now, timer.endsAt) - study.segmentStartedAt)
    : 0;
  const isFocus = timer.phase === "focus_minutes";

  return {
    focusMs: (study?.focusMs ?? 0) + (isFocus ? elapsed : 0),
    breakMs: (study?.breakMs ?? 0) + (isFocus ? 0 : elapsed),
  };
}

function settleStudy(timer, now) {
  if (!timer.study) return null;

  return {
    ...timer.study,
    ...studyTotals(timer, now),
    segmentStartedAt: null,
  };
}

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

export default function FocusTimer({ preferences, storageKey, session }) {
  const [timer, setTimer] = useState(() => readStorage(storageKey, initialTimer));
  const [now, setNow] = useState(Date.now);
  const [timerError, setTimerError] = useState("");
  const currentTimer = useRef(timer);
  const audioRef = useRef(null);
  const chimedDeadline = useRef(null);

  const { phase, endsAt, study } = timer;
  const pending = study?.pending;
  const phaseDuration = preferences[phase] * 60_000;
  const remainingMs = endsAt
    ? Math.max(0, endsAt - now)
    : timer.remainingMs ?? phaseDuration;
  const running = Boolean(endsAt && remainingMs > 0);
  const finished = remainingMs === 0;
  const { focusMs, breakMs } = studyTotals(timer, now);

  function commit(nextTimer, at) {
    const saved = writeStorage(storageKey, nextTimer);

    if (!saved && (nextTimer.study || currentTimer.current.study)) {
      throw new Error("This browser could not save your active study session.");
    }

    currentTimer.current = nextTimer;
    setTimer(nextTimer);
    setNow(at);
  }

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
      if (preferences.sound_enabled) playChime(audioRef.current);
    }
  }, [endsAt, finished, preferences.sound_enabled]);

  useEffect(() => () => {
    audioRef.current?.close().catch(() => { });
    audioRef.current = null;
  }, []);

  function runTimerAction(action) {
    const current = currentTimer.current;
    if (current.study?.pending) return;

    setTimerError("");

    try {
      action(current, Date.now());
    } catch (error) {
      setTimerError(error.message);
    }
  }

  function selectPhase(nextPhase) {
    runTimerAction((current, at) => {
      commit({
        phase: nextPhase,
        remainingMs: null,
        endsAt: null,
        study: settleStudy(current, at),
      }, at);
    });
  }

  function toggleTimer() {
    runTimerAction((current, at) => {
      const settled = settleStudy(current, at);

      if (current.endsAt > at) {
        commit({
          ...current,
          remainingMs: current.endsAt - at,
          endsAt: null,
          study: settled,
        }, at);
        return;
      }

      const fullDuration = preferences[current.phase] * 60_000;
      const duration = current.endsAt
        ? fullDuration
        : current.remainingMs ?? fullDuration;

      commit({
        ...current,
        remainingMs: null,
        endsAt: at + duration,
        study: settled && { ...settled, segmentStartedAt: at },
      }, at);

      if (preferences.sound_enabled && window.AudioContext) {
        audioRef.current ??= new window.AudioContext();
        audioRef.current.resume().catch(() => { });
      }
    });
  }

  function selectGoal(task) {
    const current = currentTimer.current;
    if (current.study) return;

    const at = Date.now();

    commit({
      ...current,
      study: {
        taskId: task.id,
        title: task.title,
        focusMs: 0,
        breakMs: 0,
        segmentStartedAt: current.endsAt > at ? at : null,
        pending: null,
      },
    }, at);
  }

  function prepareFinish(outcome, note) {
    const current = currentTimer.current;
    if (current.study?.pending) return current.study.pending;
    if (!current.study) throw new Error("Choose a focus goal first.");

    const at = Date.now();
    const settled = settleStudy(current, at);

    if (settled.focusMs + settled.breakMs === 0) {
      throw new Error("Start the timer to record some study activity.");
    }

    if (settled.focusMs > maxDuration || settled.breakMs > maxDuration) {
      throw new Error("This session exceeds the supported timer duration.");
    }

    const payload = {
      session_id: crypto.randomUUID(),
      task_id: settled.taskId,
      focus_ms: settled.focusMs,
      break_ms: settled.breakMs,
      outcome,
      resume_note: note || null,
    };

    commit({
      ...current,
      remainingMs: current.endsAt
        ? Math.max(0, current.endsAt - at)
        : current.remainingMs,
      endsAt: null,
      study: { ...settled, pending: payload },
    }, at);

    return payload;
  }

  function clearGoal({ resetTimer = false } = {}) {
    const next = resetTimer
      ? initialTimer
      : { ...currentTimer.current, study: null };

    commit(next, Date.now());
  }

  const seconds = Math.ceil(remainingMs / 1000);
  const minutesText = String(Math.floor(seconds / 60)).padStart(2, "0");
  const secondsText = String(seconds % 60).padStart(2, "0");
  const idleAction = timer.remainingMs === null ? "Start" : "Resume";
  const action = running ? "Pause" : finished ? "Start again" : idleAction;

  return (
    <div className="study-main">
      <section className="timer-card" aria-labelledby="solo-desk-title">
        <h1 id="solo-desk-title">Solo desk</h1>

        <div className="controls mode-switch" role="group" aria-label="Timer mode">
          {Object.entries(phases).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={phase === value}
              disabled={Boolean(pending)}
              onClick={() => selectPhase(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="countdown" role="timer">
          {minutesText}:{secondsText}
        </div>

        {finished && !pending && <p role="status">{phases[phase]} complete.</p>}
        {timerError && <p role="alert">{timerError}</p>}

        <div className="controls timer-actions">
          <button className="primary" type="button" onClick={toggleTimer}
            disabled={Boolean(pending)}>
            {action}
          </button>
          <button type="button" onClick={() => selectPhase(phase)}
            disabled={Boolean(pending)}>
            Reset
          </button>
        </div>
      </section>

      <StudyPanel
        session={session}
        goal={study}
        focusMs={focusMs}
        breakMs={breakMs}
        pending={pending}
        onSelectGoal={selectGoal}
        onPrepareFinish={prepareFinish}
        onClearGoal={clearGoal}
      />
    </div>
  );
}