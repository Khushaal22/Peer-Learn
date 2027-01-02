import { useEffect, useRef, useState } from "react";
import { Mark } from "./SiteChrome.jsx";
import { useAmbient } from "../lib/ambient.js";
import { defaultPreferences, requestPreferences } from "../lib/preferences.js";
import { readStorage, writeStorage } from "../lib/storage.js";
import Panel, { CloseIcon, panelTitles } from "../room/Panels.jsx";
import { fairyModes, next, phases, stations, themes, weathers } from "../room/data.js";
import { startScene } from "../room/scene.js";
import { reactions, useGroupClock, useGroupRoom } from "../room/useGroupRoom.js";
import { useRoomData, useStudying } from "../room/useRoomData.js";
import { chime, useRoomTimer } from "../room/useRoomTimer.js";

const statusText = { focus: "Focusing", break: "On a break", paused: "Paused", idle: "Not studying" };
const drawerPanels = { CabinetDrawer3: "settings-timer", CabinetDrawer2: "settings-sound", CabinetDrawer1: "settings-room" };
const youtube = "https://www.youtube-nocookie.com";
const sharedLengths = [25, 45, 60, 90, 15]; // what the host's clock button steps through
const MATES_DRAWN = 6; // signposts that fit on the island's rim
const nobody = [];

// Timer lengths come from saved settings, which may be old, edited or broken.
function cleanPreferences(saved) {
  const preferences = { ...defaultPreferences };
  const from = saved && typeof saved === "object" ? saved : {};
  for (const [key, max] of [["focus_minutes", 180], ["short_break_minutes", 60], ["long_break_minutes", 60]]) {
    if (Number.isInteger(from[key]) && from[key] >= 1 && from[key] <= max) preferences[key] = from[key];
  }
  if (["system", "light", "dark"].includes(from.theme)) preferences.theme = from.theme;
  if (typeof from.sound_enabled === "boolean") preferences.sound_enabled = from.sound_enabled;
  return preferences;
}

export default function Room({ session, ready, groupId = null, accountName, signingOut, onSignOut }) {
  const frame = useRef(null);
  const canvas = useRef(null);
  const label = useRef(null);
  const scene = useRef(null);
  const player = useRef(null);
  const panelRef = useRef(null);
  const [status, setStatus] = useState("loading"); // loading | ready | error

  const store = useRoomData(session, say);
  const { room: ownRoom, setRoom: setOwnRoom, mix, setMix, tasks, log, ops, sync } = store;
  const [panel, setPanel] = useState(null);
  const [book, setBook] = useState(null); // which of the six latest sessions is pulled out
  const [seated, setSeated] = useState(false);
  const [focus, setFocus] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState(null);

  const latest = useRef({});

  // ----- timer lengths and chime -----
  const userId = session?.user.id;
  const preferencesKey = userId ? `studyroom:${userId}:room-preferences` : "studyroom:guest:preferences";
  const [preferences, setPreferences] = useState(() => cleanPreferences(readStorage(preferencesKey, {})));

  useEffect(() => {
    setPreferences(cleanPreferences(readStorage(preferencesKey, {})));
    if (!session) return;
    const controller = new AbortController();
    // Lengths changed while the account was out of reach go up first, instead of being overwritten.
    const unsent = readStorage(`${preferencesKey}:unsent`, false) === true;
    requestPreferences(session, unsent ? cleanPreferences(readStorage(preferencesKey, {})) : null, controller.signal)
      .then((saved) => {
        if (unsent) writeStorage(`${preferencesKey}:unsent`, false);
        const next = cleanPreferences(saved);
        writeStorage(preferencesKey, next);
        setPreferences(next);
      })
      .catch(() => {}); // offline: keep what this browser has
    return () => controller.abort();
  }, [preferencesKey]);

  async function savePreferences(wanted) {
    const nextPreferences = cleanPreferences(wanted);
    setPreferences(nextPreferences);
    writeStorage(preferencesKey, nextPreferences);
    if (!session) return "Saved in this browser.";
    try {
      await requestPreferences(session, nextPreferences);
      writeStorage(`${preferencesKey}:unsent`, false);
      return "Saved to your account.";
    } catch {
      writeStorage(`${preferencesKey}:unsent`, true);
      return "Saved in this browser only. Your account could not be reached.";
    }
  }

  // ----- timer -----
  const currentTask = tasks.items.find((task) => task.id === tasks.current && !task.done);
  const personal = useRoomTimer({
    storageKey: userId ? `studyroom:${userId}:timer` : "studyroom:guest:timer",
    preferences,
    onFocusDone: (entry) => {
      const task = latest.current.currentTask;
      store.addSession({ ...entry, taskId: task?.id ?? null, task: task?.title ?? "" });
      say("Focus session done. Time for a break.");
    },
  });

  // ----- studying together: one room, one clock, several people -----
  const inGroup = Boolean(groupId && session);
  const [onBreak, setOnBreak] = useState(false);
  const shareKey = `studyroom:${userId ?? "guest"}:share-task`;
  const [shareTask, setShareTask] = useState(() => readStorage(shareKey, false) === true);
  const group = useGroupRoom(inGroup ? session : null, groupId, {
    status: onBreak ? "break" : "here",
    task: shareTask && currentTask ? currentTask.title : null,
  });
  const shared = useGroupClock(group.state?.plan);
  const people = (inGroup && group.state?.people) || nobody;
  const host = people.find((person) => person.host);

  async function asHost(run) {
    if (!group.isOwner) return say(`Only ${host && !host.you ? host.name : "the host"} can run the clock.`);
    const problem = await run();
    if (problem) say(problem);
  }
  const together = {
    phase: "focus_minutes",
    clock: shared.clock,
    running: shared.running,
    paused: shared.paused,
    finished: shared.finished,
    toggle: () => asHost(async () => {
      if (shared.running) return group.send({ action: "pause" });
      if (shared.finished) {
        const problem = await group.send({ action: "reset", minutes: shared.minutes });
        if (problem) return problem;
      }
      return group.send({ action: "start" });
    }),
    cyclePhase: () => asHost(() => group.send({ action: "reset", minutes: next(sharedLengths, shared.minutes) })),
    reset: () => asHost(() => group.send({ action: "reset", minutes: shared.minutes })),
    startBreak: () => setOnBreak((away) => !away),
  };
  const timer = inGroup ? together : personal;
  const modeLabel = inGroup ? `${shared.minutes} min` : phases[timer.phase];

  // What everyone in the room sees the same replaces this browser's own choice while here.
  const mood = inGroup ? group.state?.mood : null;
  const room = mood ? { ...ownRoom, ...mood, station: mood.station ?? ownRoom.station } : ownRoom;
  function setRoom(patch) {
    if (!inGroup) return setOwnRoom(patch);
    const { night, weather, fairy, station, ...own } = patch;
    const forAll = Object.fromEntries(Object.entries({ night, weather, fairy, station }).filter(([, value]) => value !== undefined));
    if (Object.keys(forAll).length) group.setMood(forAll);
    if (Object.keys(own).length) setOwnRoom(own);
  }

  useEffect(() => {
    setOnBreak(false);
    if (inGroup && personal.running) personal.toggle(); // one clock at a time: your own waits here
  }, [groupId, inGroup]);
  useEffect(() => {
    setShareTask(readStorage(shareKey, false) === true);
  }, [shareKey]);
  useEffect(() => {
    if (group.phase !== "gone") return;
    say("That room is not open to you any more.");
    window.location.hash = "#home";
  }, [group.phase]);

  // Time spent focusing while the shared clock ran. When it reaches zero, that goes in your own log.
  const focused = useRef(0);
  const bell = useRef(null);
  const counting = inGroup && shared.running && !onBreak;
  useEffect(() => {
    if (!counting) return undefined;
    const since = Date.now();
    return () => {
      focused.current += Date.now() - since;
    };
  }, [counting, groupId]);
  useEffect(() => {
    if (!inGroup || !shared.known) return;
    if (!shared.finished) {
      if (!shared.running && !shared.paused) focused.current = 0; // the host set the clock back
      return;
    }
    const minutes = Math.min(shared.minutes, Math.round(focused.current / 60_000));
    focused.current = 0;
    const doneKey = `studyroom:${userId}:together-done`;
    const round = `${groupId}:${shared.endsAt}`;
    if (minutes < 1 || readStorage(doneKey, "") === round) return; // arrived after it ended, or another tab logged it
    writeStorage(doneKey, round);
    if (preferences.sound_enabled) chime(bell.current);
    const task = latest.current.currentTask;
    store.addSession({ at: Date.now(), minutes, taskId: task?.id ?? null, task: task?.title ?? "" });
    say(`Session done. ${minutes} min added to your log.`);
  }, [inGroup, shared.known, shared.finished, shared.running, shared.paused, shared.endsAt]);
  useEffect(() => {
    if (!inGroup || !preferences.sound_enabled || !window.AudioContext) return undefined;
    // the chime needs a context that a tap has woken
    const wake = () => {
      bell.current ??= new window.AudioContext();
      bell.current.resume().catch(() => {});
    };
    window.addEventListener("pointerdown", wake);
    return () => window.removeEventListener("pointerdown", wake);
  }, [inGroup, preferences.sound_enabled]);
  useEffect(() => () => {
    bell.current?.close().catch(() => {});
  }, []);

  // Comings, goings and reactions are said out loud once, since the camera may be looking elsewhere.
  const known = useRef(null);
  useEffect(() => {
    if (!inGroup || group.phase !== "ready") {
      if (!inGroup) known.current = null;
      return;
    }
    const before = known.current;
    const now = new Map(people.map((person) => [person.id, person]));
    known.current = now;
    if (!before) return;
    for (const person of people) {
      if (person.you) continue;
      const old = before.get(person.id);
      if (!old) say(`${person.name} sat down`);
      else if (person.reaction && person.reactionAt !== old.reactionAt) say(`${person.name}: ${reactions[person.reaction]}`);
    }
    for (const old of before.values()) if (!old.you && !now.has(old.id)) say(`${old.name} left`);
  }, [inGroup, group.phase, people]);

  const tone = inGroup && onBreak ? "break"
    : timer.running ? (timer.phase === "focus_minutes" ? "focus" : "break") : timer.paused ? "paused" : "idle";
  const toneText = (which) => (inGroup && which === "idle" ? "Here" : statusText[which]);
  const mates = people.filter((person) => !person.you).map((person) => {
    const theirs = person.status === "break" ? "break" : shared.running ? "focus" : shared.paused ? "paused" : "idle";
    return {
      id: person.id, name: person.name, host: person.host, tone: theirs, status: toneText(theirs), task: person.task,
      said: person.reaction ? { text: reactions[person.reaction], at: person.reactionAt } : null,
    };
  });
  const me = people.find((person) => person.you);
  const name = session ? accountName || session.user.email?.split("@")[0] || "You" : "Guest";
  const studying = useStudying(ready ? session : null, tone === "focus" || tone === "break" ? tone : null);

  // ----- sound -----
  const anySound = Object.values(mix).some((sound) => sound.enabled);
  const audio = useAmbient({ muted: false, master: room.volume, sounds: mix });

  function play(index) {
    if (!latest.current.playing || index !== latest.current.room.station) playerLoaded.current = false;
    setRoom({ station: index });
    setPlaying(true);
  }
  function stop() {
    playerLoaded.current = false;
    setPlaying(false);
  }
  const playerLoaded = useRef(false); // before its page loads, the frame cannot take messages
  function tellPlayer(func, args = []) {
    if (!playerLoaded.current) return;
    player.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), youtube);
  }
  useEffect(() => {
    if (playing) tellPlayer("setVolume", [Math.round(room.volume * 100)]);
  }, [room.volume, playing]);
  useEffect(() => {
    playerLoaded.current = false; // someone else changed the station: a new player is loading
  }, [room.station]);

  const toastText = useRef("");
  function say(text) {
    toastText.current = text; // kept after the toast hides, so it fades out with its words
    setToast({ text, id: Date.now() });
  }
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timeout);
  }, [toast]);

  // ----- what each object does -----
  function act(objectName) {
    const now = latest.current;
    if (objectName.startsWith("Mate:")) return openPanel("group");
    if (drawerPanels[objectName]) return openPanel(drawerPanels[objectName]);
    if (/^Book\d$/.test(objectName)) {
      setBook(Number(objectName.slice(4)) - 1);
      return openPanel("history");
    }
    switch (objectName) {
      case "Clock":
        timer.toggle();
        if (inGroup) return group.isOwner ? say(now.timer.running ? "Clock paused for everyone" : "Clock started for everyone") : undefined;
        return say(now.timer.running ? "Timer paused" : `${phases[now.timer.phase]} started`);
      case "ClockButton":
        timer.cyclePhase();
        if (inGroup) return group.isOwner ? say(`${next(sharedLengths, shared.minutes)} minutes`) : undefined;
        return say(phases[next(Object.keys(phases), now.timer.phase)]);
      case "Mug":
        timer.startBreak();
        if (inGroup) return say(now.onBreak ? "Back at the desk" : "On a break. The room can see.");
        return say("Break started");
      case "Chair":
        return setSeated(!now.seated);
      case "WindowBlind":
        if (!now.focus) setPanel(null); // focus mode clears the desk
        return setFocus(!now.focus);
      case "Lamp":
        return setRoom({ night: !now.room.night });
      case "Radio":
        return openPanel("sounds");
      case "RadioKnobVolume":
        return setRoom({ volume: now.room.volume > 0 ? 0 : 0.6 });
      case "RadioKnobTune": {
        const index = now.playing ? (now.room.station + 1) % stations.length : now.room.station;
        play(index);
        return say(`${stations[index].name} radio`);
      }
      case "Window": {
        const weather = next(Object.keys(weathers), now.room.weather);
        setRoom({ weather });
        // rain brings its sound with it, and takes it away again
        if (weather === "rain" || now.room.weather === "rain") {
          const nextMix = { ...now.mix, rain: { ...now.mix.rain, enabled: weather === "rain" } };
          setMix(nextMix);
          if (Object.values(nextMix).some((sound) => sound.enabled)) void audio.play();
          else void audio.pause();
        }
        return say(weathers[weather]);
      }
      case "FairyLights": {
        const fairy = next(Object.keys(fairyModes), now.room.fairy);
        setRoom({ fairy });
        return say(fairyModes[fairy]);
      }
      case "Poster": {
        const theme = next(Object.keys(themes), now.room.theme);
        setRoom({ theme });
        return say(`${themes[theme].name} colours`);
      }
      case "Notebook": return openPanel("tasks");
      case "PencilCup": return openPanel("note");
      case "Calendar": return openPanel("streak");
      case "Shelf": return openPanel("history");
      case "Plant":
      case "FloorPlant": return openPanel("progress");
      case "CatBed": return openPanel("studying");
      case "FloorBooks": return openPanel("about");
      case "Signpost": return openPanel("account");
      case "Rug":
        setPanel(null);
        setFocus(false);
        setSeated(false);
        return scene.current?.view("full");
      case "Tree":
        scene.current?.rustle();
        return say("The leaves rustle");
      default:
    }
  }

  function openPanel(id) {
    setPanel((current) => (current === id && id !== "history" ? null : id));
  }

  Object.assign(latest.current, { room, timer, mix, playing, seated, focus, currentTask, onBreak, panelOpen: Boolean(panel) });
  const actRef = useRef(act);
  actRef.current = act;

  // ----- the 3D scene -----
  useEffect(() => {
    const api = startScene({
      canvas: canvas.current,
      frame: frame.current,
      label: label.current,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      onAct: (objectName) => actRef.current(objectName),
      onVolume: (volume) => setRoom({ volume }),
      onReady: () => setStatus("ready"),
      onError: () => setStatus("error"),
    });
    if (!api) return;
    api.setNight(latest.current.room.night, true);
    scene.current = api;
    return () => {
      scene.current = null;
      api.dispose();
    };
  }, []);

  const live = status === "ready";
  useEffect(() => { scene.current?.setNight(room.night); }, [live, room.night]);
  useEffect(() => { scene.current?.setTint(themes[room.theme].tint); }, [live, room.theme]);
  useEffect(() => { scene.current?.setWeather(room.weather); }, [live, room.weather]);
  useEffect(() => { scene.current?.setFairy(room.fairy); }, [live, room.fairy]);
  useEffect(() => { scene.current?.setLabels(room.labels); }, [live, room.labels]);
  useEffect(() => { scene.current?.setCalm(room.calm); }, [live, room.calm]);
  useEffect(() => { scene.current?.setVolume(room.volume); }, [live, room.volume]);
  useEffect(() => { scene.current?.setStation(room.station); }, [live, room.station]);
  useEffect(() => { scene.current?.setGrowth(log.length); }, [live, log.length]);
  const myTask = inGroup && shareTask && currentTask ? currentTask.title : null;
  useEffect(() => { scene.current?.setSign({ name, tone, status: toneText(tone), task: myTask }); }, [live, name, tone, inGroup, myTask]);
  useEffect(() => { scene.current?.setClock({ time: timer.clock, mode: modeLabel }); }, [live, timer.clock, modeLabel]);
  const matesKey = JSON.stringify(mates.slice(0, MATES_DRAWN));
  useEffect(() => { scene.current?.setPeople(JSON.parse(matesKey)); }, [live, matesKey]);
  const mySaid = me?.reaction ? `${me.reactionAt}|${reactions[me.reaction]}` : "";
  useEffect(() => {
    scene.current?.sayOwn(mySaid ? { at: Number(mySaid.split("|")[0]), text: mySaid.slice(mySaid.indexOf("|") + 1) } : null);
  }, [live, mySaid]);
  useEffect(() => {
    scene.current?.setOpenOne("CabinetDrawer", Object.keys(drawerPanels).find((key) => drawerPanels[key] === panel));
    scene.current?.setOpenOne("Book", panel === "history" && book != null ? `Book${book + 1}` : null);
  }, [live, panel, book]);
  useEffect(() => { scene.current?.setOpen("WindowBlind", focus); }, [live, focus]);

  const close = focus || seated;
  const wasClose = useRef(false);
  useEffect(() => {
    if (close !== wasClose.current) scene.current?.view(close ? "desk" : "full");
    wasClose.current = close;
  }, [live, close]);

  // focus mode fills the screen where the browser allows it
  useEffect(() => {
    if (focus) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }, [focus]);
  useEffect(() => {
    const left = () => {
      if (!document.fullscreenElement) setFocus(false);
    };
    document.addEventListener("fullscreenchange", left);
    return () => document.removeEventListener("fullscreenchange", left);
  }, []);

  useEffect(() => {
    function onKey(event) {
      if (event.key !== "Escape") return;
      if (latest.current.panelOpen) setPanel(null);
      else if (latest.current.focus) setFocus(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (panel) panelRef.current?.focus();
  }, [panel]);

  const action = inGroup && !group.isOwner ? (onBreak ? "I'm back" : "Take a break")
    : timer.running ? "Pause" : timer.finished ? "Start again" : timer.paused ? "Resume" : "Start";
  const press = inGroup && !group.isOwner ? () => act("Mug") : () => timer.toggle();
  const groupLine = !inGroup ? ""
    : group.phase === "loading" ? "Joining the room…"
    : group.phase === "offline" ? "Reconnecting to the room…"
    : !group.isOwner ? `${host && !host.you ? host.name : "The host"} runs the clock`
    : onBreak ? "You are on a break" : "";
  const station = stations[room.station];
  const context = {
    act, room, setRoom, tasks, ops, log, book, setBook, mix, setMix, audio, playing, play, stop,
    preferences, savePreferences, session, accountName, signingOut, onSignOut, toast: say,
    sync, retrySync: store.retrySync, studying, tone, openPanel: (id) => setPanel(id),
    group: {
      on: inGroup, id: groupId, phase: group.phase, name: group.state?.room.name ?? "", members: group.state?.members ?? 0,
      isOwner: group.isOwner, me, mates, drawn: MATES_DRAWN, react: group.react, invite: group.invite, forget: group.forget,
      onBreak, toggleBreak: () => act("Mug"),
      shareTask, currentTask,
      setShareTask(value) {
        setShareTask(value);
        writeStorage(shareKey, value);
      },
      listening: playing, stationOn: mood?.station != null, listen: () => setPlaying(true),
      close: () => setPanel(null),
    },
  };

  return (
    <main className="rm" data-night={room.night} data-status={status} data-theme={room.theme} data-weather={room.weather} data-focus={focus}>
      <div className="rm-sky" aria-hidden="true" />
      <h1 className="rm-sr">StudyRoom</h1>

      <div className="rm-stage" ref={frame}>
        <canvas
          ref={canvas}
          className="rm-canvas"
          role="img"
          aria-label={`A small study room on an island. The clock reads ${timer.clock}. A signpost reads: ${name}, ${toneText(tone)}.${mates.length ? ` ${mates.length} more ${mates.length === 1 ? "signpost stands" : "signposts stand"} on the island: ${mates.map((mate) => `${mate.name}, ${mate.status}`).join("; ")}.` : ""} Use the Menu button for everything in the room.`}
        />
      </div>
      <span className="rm-label" ref={label} data-show="false" aria-hidden="true" />

      <header className="rm-bar">
        <a className="rm-brand" href="#home">
          <Mark />
          StudyRoom
        </a>
        <span className="rm-spacer" />
        {inGroup ? (
          <button className="rm-link rm-here" type="button" aria-expanded={panel === "group"} onClick={() => openPanel("group")}>
            <span>{group.state?.room.name ?? "Shared room"}</span>
            {group.phase === "ready" && <b>{people.length}</b>}
          </button>
        ) : (
          <button className="rm-link rm-wide" type="button" aria-expanded={panel === "together"} onClick={() => openPanel("together")}>Study together</button>
        )}
        <button className="rm-link" type="button" aria-expanded={panel === "menu"} onClick={() => openPanel("menu")}>Menu</button>
        <button
          className="rm-toggle"
          type="button"
          onClick={() => setRoom({ night: !room.night })}
          aria-pressed={room.night}
          aria-label="Night lighting"
          title={room.night ? "Switch to day" : "Switch to night"}
        >
          <svg className="rm-swap" key={room.night ? "moon" : "sun"} width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            {room.night ? (
              <path d="M16.5 11.6A7 7 0 0 1 8.4 3.5a7 7 0 1 0 8.1 8.1Z" strokeLinejoin="round" />
            ) : (
              <>
                <circle cx="10" cy="10" r="3.4" />
                <path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" />
              </>
            )}
          </svg>
        </button>
        {!session && ready && <a className="rm-link" href="#sign-in">Sign in</a>}
      </header>

      {focus && <button className="rm-link rm-exit" type="button" onClick={() => setFocus(false)}>Leave focus mode</button>}

      {status === "loading" && <p className="rm-status" role="status">Opening the room…</p>}
      {status === "error" && <p className="rm-status" role="alert">The room could not be drawn on this device. The timer below still works.</p>}

      {panel && (
        <aside className="rm-panel" aria-labelledby="rm-panel-title">
          <header>
            <h2 id="rm-panel-title" ref={panelRef} tabIndex={-1}>{panelTitles[panel]}</h2>
            <button className="rm-icon" type="button" aria-label="Close" onClick={() => setPanel(null)}><CloseIcon /></button>
          </header>
          <div className="rm-panel-body">
            <Panel panel={panel} ctx={context} />
          </div>
        </aside>
      )}

      {playing && (
        <div className="rm-player">
          <iframe
            ref={player}
            key={station.id}
            title={`${station.name} on YouTube`}
            src={`${youtube}/embed/${station.id}?autoplay=1&enablejsapi=1&playsinline=1&rel=0`}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => {
              playerLoaded.current = true;
              tellPlayer("setVolume", [Math.round(room.volume * 100)]);
            }}
          />
          <p>
            <strong>{station.name}</strong>
            <button className="rm-chip" type="button" onClick={stop}>Stop</button>
          </p>
        </div>
      )}

      <footer className="rm-foot">
        {status === "ready" && !close && (
          <p className="rm-hint">
            <span className="rm-hint-fine">Drag to look around. Scroll to zoom. Click anything.</span>
            <span className="rm-hint-touch">Drag to look around. Pinch to zoom. Tap anything.</span>
          </p>
        )}
        <div className="rm-timer" data-tone={tone}>
          {inGroup && !group.isOwner
            ? <span className="rm-mode" data-fixed="true">{modeLabel}</span>
            : <button className="rm-mode" type="button" onClick={() => act("ClockButton")} title={inGroup ? "Change the length for everyone" : "Change mode"}>{modeLabel}</button>}
          <span className="rm-time" role="timer" aria-label={`${modeLabel}, ${timer.clock} left`}>{timer.clock.split(":")[0]}<i>:</i>{timer.clock.split(":")[1]}</span>
          <button className="rm-go" type="button" onClick={press}><span className="rm-swap" key={action}>{action}</span></button>
          {(!inGroup || group.isOwner) && (
            <button className="rm-reset" type="button" onClick={() => timer.reset()} aria-label="Reset timer" title="Reset">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 10a6 6 0 1 0 2-4.5M4 3.5v3.2h3.2" />
              </svg>
            </button>
          )}
        </div>
        {groupLine && !focus && <p className="rm-current" role="status">{groupLine}</p>}
        {currentTask && !focus && !groupLine && <p className="rm-current">Timing: {currentTask.title}</p>}
      </footer>

      <p className="rm-toast" role="status" data-show={Boolean(toast)}>{toast?.text ?? toastText.current}</p>
      {inGroup && mood?.station != null && !playing && !focus && (
        <button className="rm-link rm-listen" type="button" onClick={() => setPlaying(true)}>Listen to the radio</button>
      )}
      {anySound && !audio.playing && <button className="rm-link rm-resume" type="button" onClick={() => void audio.play()}>Turn sounds back on</button>}
    </main>
  );
}
