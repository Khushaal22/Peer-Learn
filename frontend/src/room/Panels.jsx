import { useEffect, useState } from "react";
import { sounds as soundNames } from "../lib/workspace.js";
import { minutesText, monthGrid, phases, stations, studyStats, themes, weathers } from "./data.js";
import { StudyTogether, ThisRoom } from "./Together.jsx";
import { limits } from "./useRoomData.js";

export const panelTitles = {
  menu: "Everything in the room",
  tasks: "Tasks",
  note: "Quick note",
  streak: "Streak",
  history: "Past sessions",
  progress: "Progress",
  sounds: "Sounds and music",
  "settings-timer": "Timer settings",
  "settings-sound": "Sound settings",
  "settings-room": "Room settings",
  studying: "Studying now",
  together: "Study together",
  group: "This room",
  about: "About this room",
  account: "Account",
};

const ambientIds = Object.keys(soundNames).filter((id) => id !== "lofi");

// Icons drawn to match the sun, moon and reset icons: 20px box, round ends.
const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" };

export function CloseIcon() {
  return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" {...line}><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>;
}

function PlayIcon({ on }) {
  return (
    <svg className="rm-swap" key={on ? "stop" : "play"} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      {on ? <rect x="3.5" y="3.5" width="7" height="7" rx="0.6" /> : <path d="M4.6 3.2v7.6L11 7Z" />}
    </svg>
  );
}

const savedWhere = {
  guest: "Saved in this browser. Sign in to keep them on your account.",
  loading: "Checking your account…",
  synced: "Saved to your account.",
  offline: "Your account cannot be reached. Changes are kept here and sent when it can.",
  signin: "Your sign-in ran out. Changes are kept here; sign in again to send them.",
};

function Saved({ sync, retry }) {
  return (
    <p className="rm-fine" role="status">
      {savedWhere[sync]}
      {sync === "offline" && <> <button type="button" className="rm-text-button" onClick={retry}>Try now</button></>}
      {sync === "signin" && <> <a href="#sign-in">Sign in</a></>}
    </p>
  );
}

function Tasks({ tasks, ops, sync, retry }) {
  const [title, setTitle] = useState("");
  const open = tasks.items.filter((task) => !task.done);
  const done = tasks.items.filter((task) => task.done);
  const loose = tasks.notes.filter((note) => !note.taskId || !tasks.items.some((task) => task.id === note.taskId));

  function add(event) {
    event.preventDefault();
    if (ops.addTask(title)) setTitle("");
  }
  const row = (task) => (
    <li key={task.id} className="rm-task" data-current={tasks.current === task.id}>
      <label className="rm-check">
        <input type="checkbox" checked={task.done} onChange={(event) => ops.setDone(task.id, event.target.checked)} />
        <span>{task.title}</span>
      </label>
      {!task.done && (
        <button
          type="button"
          className="rm-chip"
          aria-pressed={tasks.current === task.id}
          onClick={() => ops.setCurrent(tasks.current === task.id ? null : task.id)}
        >
          {tasks.current === task.id ? "Timing this" : "Time this"}
        </button>
      )}
      <button type="button" className="rm-icon" aria-label={`Delete ${task.title}`} onClick={() => ops.removeTask(task.id)}><CloseIcon /></button>
      {tasks.notes.filter((note) => note.taskId === task.id).map((note) => (
        <p key={note.id} className="rm-note">{note.text}</p>
      ))}
    </li>
  );

  return (
    <>
      <form className="rm-row" onSubmit={add}>
        <input
          className="rm-input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Read chapter 4"
          aria-label="New task"
          maxLength={limits.title}
        />
        <button className="rm-button" type="submit">Add</button>
      </form>
      {tasks.items.length === 0 && <p className="rm-empty">No tasks yet. Add what you are working on, then pick one to time.</p>}
      {open.length > 0 && <ul className="rm-list">{open.map(row)}</ul>}
      {done.length > 0 && (
        <>
          <h3 className="rm-sub">Done</h3>
          <ul className="rm-list rm-list-done">{done.map(row)}</ul>
        </>
      )}
      {loose.length > 0 && (
        <>
          <h3 className="rm-sub">Notes</h3>
          <ul className="rm-list">
            {loose.map((note) => (
              <li key={note.id} className="rm-task">
                <span className="rm-note">{note.text}</span>
                <button
                  type="button"
                  className="rm-icon"
                  aria-label="Delete note"
                  onClick={() => ops.removeNote(note.id)}
                ><CloseIcon /></button>
              </li>
            ))}
          </ul>
        </>
      )}
      <Saved sync={sync} retry={retry} />
    </>
  );
}

function Note({ tasks, ops, done }) {
  const [text, setText] = useState("");
  const current = tasks.items.find((task) => task.id === tasks.current && !task.done);

  function save(event) {
    event.preventDefault();
    if (!ops.addNote(text, current?.id ?? null)) return;
    setText("");
    done(current ? `Note added to “${current.title}”` : "Note saved in the notebook");
  }

  return (
    <form onSubmit={save}>
      <p className="rm-lead">
        {current ? <>Adds a note to <strong>{current.title}</strong>, the task you are timing.</> : "No task is being timed, so the note is kept in the notebook."}
      </p>
      <div className="rm-row">
        <input className="rm-input" value={text} onChange={(event) => setText(event.target.value)} aria-label="Note" placeholder="Stuck on question 3" maxLength={limits.note} />
        <button className="rm-button" type="submit">Save</button>
      </div>
    </form>
  );
}

function Streak({ log }) {
  const stats = studyStats(log);
  const month = monthGrid(stats.days);
  return (
    <>
      <p className="rm-big">{stats.streak} <span>{stats.streak === 1 ? "day" : "days"} in a row</span></p>
      <dl className="rm-stats">
        <div><dt>Today</dt><dd>{minutesText(stats.todayMinutes)}</dd></div>
        <div><dt>Last 7 days</dt><dd>{minutesText(stats.weekMinutes)}</dd></div>
        <div><dt>Sessions</dt><dd>{stats.sessions}</dd></div>
      </dl>
      <h3 className="rm-sub">{month.title}</h3>
      <ol className="rm-month" aria-label={`Days studied in ${month.title}`}>
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <li key={`h${i}`} className="rm-month-head" aria-hidden="true">{d}</li>)}
        {month.cells.map((cell, i) => cell
          ? <li key={i} data-studied={cell.studied} data-today={cell.today} aria-label={`${cell.day}${cell.studied ? ", studied" : ""}`}>{cell.day}</li>
          : <li key={i} aria-hidden="true" />)}
      </ol>
      {stats.sessions === 0 && <p className="rm-empty">Finish one focus session and today fills in.</p>}
    </>
  );
}

function History({ log, selected, select }) {
  const recent = log.slice(0, 6);
  if (!recent.length) return <p className="rm-empty">The six books are your six latest focus sessions. Finish one and the first book fills in.</p>;
  return (
    <ol className="rm-list">
      {recent.map((entry, index) => (
        <li key={entry.id ?? entry.at}>
          <button type="button" className="rm-session" aria-pressed={selected === index} onClick={() => select(selected === index ? null : index)}>
            <span className="rm-spine" data-book={index + 1} aria-hidden="true" />
            <span>
              <strong>{entry.task || "Focus session"}</strong>
              <small>{minutesText(entry.minutes)} · {new Date(entry.at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</small>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Progress({ log }) {
  const stats = studyStats(log);
  const grown = Math.min(stats.sessions, 12);
  return (
    <>
      <p className="rm-big">{stats.sessions} <span>{stats.sessions === 1 ? "session" : "sessions"} finished</span></p>
      <p className="rm-lead">Both plants grow a little with each finished focus session, up to twelve.</p>
      <div className="rm-leaves" role="img" aria-label={`Plant growth: ${grown} of 12 leaves`}>
        {Array.from({ length: 12 }, (_, index) => <span key={index} data-on={index < grown} />)}
      </div>
      <p className="rm-lead">{minutesText(stats.totalMinutes)} of focus in total.</p>
    </>
  );
}

function Sounds({ room, setRoom, mix, setMix, audio, playing, play, stop }) {
  function setSound(id, change) {
    const nextMix = { ...mix, [id]: { ...mix[id], ...change } };
    setMix(nextMix);
    if (Object.values(nextMix).some((sound) => sound.enabled)) void audio.play();
    else void audio.pause();
  }
  return (
    <>
      <label className="rm-slider">
        <span>Volume</span>
        <input type="range" min="0" max="1" step="0.01" value={room.volume} onChange={(event) => setRoom({ volume: Number(event.target.value) })} />
      </label>

      <h3 className="rm-sub">Lofi radio</h3>
      <ul className="rm-list">
        {stations.map((station, index) => {
          const on = playing && room.station === index;
          return (
            <li key={station.id}>
              <button type="button" className="rm-session" aria-pressed={on} onClick={() => (on ? stop() : play(index))}>
                <span className="rm-play" aria-hidden="true"><PlayIcon on={on} /></span>
                <span><strong>{station.name}</strong><small>{station.note}</small></span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="rm-fine">Plays from YouTube, which loads only after you choose a station.</p>

      <h3 className="rm-sub">Background sounds</h3>
      {audio.error && <p role="alert">{audio.error}</p>}
      <ul className="rm-list">
        {ambientIds.map((id) => (
          <li key={id} className="rm-sound">
            <label className="rm-check">
              <input type="checkbox" checked={mix[id].enabled} onChange={(event) => setSound(id, { enabled: event.target.checked })} />
              <span>{soundNames[id]}</span>
            </label>
            <input
              type="range" min="0" max="1" step="0.01" value={mix[id].volume} disabled={!mix[id].enabled}
              aria-label={`${soundNames[id]} volume`}
              onChange={(event) => setSound(id, { volume: Number(event.target.value) })}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

function TimerSettings({ preferences, save }) {
  const [draft, setDraft] = useState(preferences);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saved = JSON.stringify(preferences);

  // Lengths that arrive from the account replace the fields; a save keeps its message.
  useEffect(() => setDraft(preferences), [saved]);
  const fields = [["focus_minutes", "Focus", 180], ["short_break_minutes", "Short break", 60], ["long_break_minutes", "Long break", 60]];

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("Saving…");
    try {
      setMessage(await save({ ...preferences, ...draft }));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="rm-fields">
        {fields.map(([name, label, max]) => (
          <label key={name}>
            {label}
            <span className="rm-unit">
              <input
                className="rm-input" type="number" required min="1" max={max} step="1" value={draft[name]}
                onChange={(event) => setDraft({ ...draft, [name]: event.target.value === "" ? "" : Number(event.target.value) })}
              />
              min
            </span>
          </label>
        ))}
      </div>
      <button className="rm-button" type="submit" disabled={busy}>Save lengths</button>
      {message && <p className="rm-fine" role="status">{message}</p>}
      <p className="rm-fine">A countdown that is already running keeps its length.</p>
    </form>
  );
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="rm-toggle-row">
      <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function Studying({ studying, session, tone, open }) {
  const { count, people, known } = studying;
  const you = tone === "focus";
  const others = Math.max(0, count - (you ? 1 : 0));
  const statusWord = { focus: "Focusing", break: "On a break" };
  return (
    <>
      {known ? (
        <p className="rm-big">
          {count} <span>{count === 1 ? "person is" : "people are"} focusing right now</span>
        </p>
      ) : (
        <p className="rm-lead">The head count is not available right now.</p>
      )}
      {known && (
        <p className="rm-lead">
          {you && others === 0 && "That one is you. Keep going."}
          {you && others > 0 && `You and ${others} ${others === 1 ? "other" : "others"}.`}
          {!you && count === 0 && "Start the clock and be the first."}
          {!you && count > 0 && "Start the clock to join them."}
        </p>
      )}

      {session ? (
        <>
          <h3 className="rm-sub">From your group rooms</h3>
          {people.length ? (
            <ul className="rm-list">
              {people.map((person, index) => (
                <li key={index} className="rm-person">
                  <span className="rm-dot" data-status={person.status} aria-hidden="true" />
                  <strong>{person.name}</strong>
                  <small>{statusWord[person.status] ?? "Studying"}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rm-empty">Nobody from your group rooms has a clock running.</p>
          )}
          <div className="rm-row rm-row-gap">
            <button className="rm-button rm-button-quiet" type="button" onClick={() => open("together")}>Study together</button>
          </div>
          <p className="rm-fine">People you share a group room with see your name here while your clock runs. Everyone else only adds to the count.</p>
        </>
      ) : (
        <p className="rm-fine">Guests are not counted. Sign in to be counted and to see friends from your group rooms.</p>
      )}
    </>
  );
}

function Menu({ act, group, open }) {
  const groups = [
    ["Timer", group.on
      ? [...(group.isOwner ? [["Clock", "Start or pause for everyone"], ["ClockButton", "Change the length"]] : []), ["Mug", group.onBreak ? "Back from the break" : "Take a break"], ["Chair", "Sit at the desk"], ["WindowBlind", "Focus mode"]]
      : [["Clock", "Start or pause"], ["ClockButton", "Change mode"], ["Mug", "Take a break"], ["Chair", "Sit at the desk"], ["WindowBlind", "Focus mode"]]],
    ["Together", group.on ? [["panel:group", "This room and who is here"], ["panel:together", "Other rooms"]] : [["panel:together", "Study together"]]],
    ["Mood", [["Lamp", "Day and night"], ["Radio", "Sounds and music"], ["RadioKnobTune", "Next station"], ["Window", "Change the weather"], ["FairyLights", "Fairy lights"], ["Poster", "Room colours"]]],
    ["Your work", [["Notebook", "Tasks"], ["PencilCup", "Quick note"], ["Calendar", "Streak"], ["Shelf", "Past sessions"], ["Plant", "Progress"]]],
    ["Room", [["CabinetDrawer3", "Timer settings"], ["CabinetDrawer2", "Sound settings"], ["CabinetDrawer1", "Room settings"], ["CatBed", "Studying now"], ["Signpost", "Account"], ["FloorBooks", "About this room"], ["Rug", "Whole room view"], ["Tree", "Shake the tree"]]],
  ];
  return groups.map(([title, items]) => (
    <section key={title}>
      <h3 className="rm-sub">{title}</h3>
      <ul className="rm-menu">
        {items.map(([name, text]) => (
          <li key={name}><button type="button" onClick={() => (name.startsWith("panel:") ? open(name.slice(6)) : act(name))}>{text}</button></li>
        ))}
      </ul>
    </section>
  ));
}

export default function Panel({ panel, ctx }) {
  const { room, setRoom, preferences, savePreferences, session, accountName, signingOut, onSignOut, toast } = ctx;
  switch (panel) {
    case "menu": return <Menu act={ctx.act} group={ctx.group} open={ctx.openPanel} />;
    case "together": return <StudyTogether session={session} group={ctx.group} />;
    case "group": return <ThisRoom group={ctx.group} session={session} toast={toast} />;
    case "tasks": return <Tasks tasks={ctx.tasks} ops={ctx.ops} sync={ctx.sync} retry={ctx.retrySync} />;
    case "note": return <Note tasks={ctx.tasks} ops={ctx.ops} done={toast} />;
    case "streak": return <Streak log={ctx.log} />;
    case "history": return <History log={ctx.log} selected={ctx.book} select={ctx.setBook} />;
    case "progress": return <Progress log={ctx.log} />;
    case "sounds": return <Sounds room={room} setRoom={setRoom} mix={ctx.mix} setMix={ctx.setMix} audio={ctx.audio} playing={ctx.playing} play={ctx.play} stop={ctx.stop} />;
    case "settings-timer": return <TimerSettings preferences={preferences} save={savePreferences} />;
    case "settings-sound":
      return (
        <>
          <Toggle label="Chime when a countdown ends" checked={preferences.sound_enabled} onChange={(value) => void savePreferences({ ...preferences, sound_enabled: value })} />
          <label className="rm-slider">
            <span>Volume</span>
            <input type="range" min="0" max="1" step="0.01" value={room.volume} onChange={(event) => setRoom({ volume: Number(event.target.value) })} />
          </label>
          <p className="rm-fine">Volume covers the radio and the background sounds. The radio in the room has the stations.</p>
        </>
      );
    case "settings-room":
      return (
        <>
          <Toggle label="Name labels" hint="Show what each object is when the pointer is over it" checked={room.labels} onChange={(value) => setRoom({ labels: value })} />
          <Toggle label="Less motion" hint="No bouncing, no falling rain or snow, and the camera jumps instead of gliding" checked={room.calm} onChange={(value) => setRoom({ calm: value })} />
          <p className="rm-fine">Now: {themes[room.theme].name} colours, {weathers[room.weather].toLowerCase()}. Click the poster or the window to change them.</p>
        </>
      );
    case "studying": return <Studying studying={ctx.studying} session={session} tone={ctx.tone} open={ctx.openPanel} />;
    case "about":
      return (
        <>
          <p className="rm-lead">Everything in this room does something. Drag to look around, scroll or pinch to zoom, and click things.</p>
          <ul className="rm-about">
            <li><strong>Clock</strong> starts and pauses the timer. The button on top changes between {Object.values(phases).join(", ").toLowerCase()}.</li>
            <li><strong>Lamp</strong> switches day and night. <strong>Window</strong> changes the weather.</li>
            <li><strong>Radio</strong> has lofi stations and background sounds.</li>
            <li><strong>Notebook</strong> holds your tasks. <strong>Calendar</strong> shows your streak.</li>
            <li><strong>Blind</strong> pulls down for focus mode. <strong>Rug</strong> brings back the whole room.</li>
          </ul>
          <p className="rm-fine">
            {session
              ? "Your tasks, streak and settings are saved to your account."
              : "Your tasks, streak and settings are saved in this browser. Sign in to keep them on your account."}
          </p>
        </>
      );
    case "account":
      return session ? (
        <>
          <p className="rm-big rm-big-name">{accountName || session.user.email}</p>
          {accountName && <p className="rm-lead">{session.user.email}</p>}
          <Saved sync={ctx.sync} retry={ctx.retrySync} />
          <div className="rm-row">
            <a className="rm-button" href="#solo-room">Open Solo Room</a>
            <button className="rm-button rm-button-quiet" type="button" onClick={onSignOut} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
          </div>
        </>
      ) : (
        <>
          <p className="rm-lead">
            You are studying as a guest. Sign in and the tasks and sessions in this browser move to your account.
          </p>
          <div className="rm-row">
            <a className="rm-button" href="#sign-in">Sign in</a>
            <a className="rm-button rm-button-quiet" href="#sign-up">Create account</a>
          </div>
        </>
      );
    default: return null;
  }
}
