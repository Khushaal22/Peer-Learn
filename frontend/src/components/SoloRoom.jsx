import { useEffect, useRef, useState } from "react";
import FocusTimer from "./FocusTimer.jsx";
import PreferencesForm from "./PreferencesForm.jsx";
import { AudioSettings, BackgroundSettings, Range, WorkspaceBackground } from "./WorkspaceMedia.jsx";
import { FloatingWidget, WorkspaceHistory, WorkspaceStats } from "./WorkspaceWidgets.jsx";
import { defaultPreferences, requestPreferences } from "../lib/preferences.js";
import { useWorkspace } from "../lib/workspace.js";
import { useAmbient } from "../lib/ambient.js";
import "../app.css";
import "../solo.css";

const quotes = [
  "Give this moment one thing to hold.",
  "A small start is still a start.",
  "Leave yourself a clear place to begin again.",
  "Let the next page be enough for now.",
  "Progress can be quiet.",
];

const pages = [
  ["solo", "◉", "Solo Study"], ["goals", "✓", "Study Goals"],
  ["history", "◷", "Study History"], ["stats", "▥", "Study Statistics"],
  ["settings", "⚙", "Settings"], ["profile", "◎", "User Profile"],
];

const toolbar = [
  ["background", "▧", "Backgrounds"],
  ["audio", "♫", "Ambient sounds"],
  ["quote", "❞", "Motivational quote"],
  ["stats", "▥", "Study statistics"],
  ["settings", "⚙", "Workspace settings"],
];

const drawerTitles = {
  background: "Backgrounds", audio: "Ambient sounds", settings: "Workspace settings",
};

function Sidebar({ page, navigate, accountName, signingOut, onSignOut }) {
  return (
    <nav id="solo-navigation" className="ws-sidebar" aria-label="Solo Room navigation">
      <a className="ws-brand" href="#home" aria-label="StudyRoom dashboard" title="StudyRoom">
        <span className="sr-brand-mark" aria-hidden="true"><span /><span /></span>
      </a>
      <a href="#home" title="Dashboard"><i aria-hidden="true">⌂</i>Dashboard</a>
      {pages.map(([id, icon, label]) => (
        <button key={id} type="button" aria-current={page === id ? "page" : undefined}
          onClick={() => navigate(id)} title={label}><i aria-hidden="true">{icon}</i>{label}</button>
      ))}
      <span className="ws-sidebar-spacer" />
      <button type="button" disabled={signingOut} onClick={onSignOut} title={`Sign out ${accountName}`}>
        <i aria-hidden="true">↪</i>{signingOut ? "Signing out…" : "Sign Out"}
      </button>
    </nav>
  );
}

function WorkspaceSettings({ preferences, savePreferences, preferenceError, loading, reload, value, update, clean, setClean }) {
  return (
    <div className="ws-form">
      {loading && <p role="status">Loading timer settings…</p>}
      {preferenceError && <p role="alert">{preferenceError} <button type="button" onClick={reload}>Retry</button></p>}
      {!loading && !preferenceError && (
        <PreferencesForm preferences={preferences} onSave={savePreferences} />
      )}
      <fieldset className="ws-form">
        <legend>Appearance</legend>
        <Range label="Widget opacity" min={0.8} value={value.opacity}
          onChange={(opacity) => update(() => ({ opacity }))} />
        <label className="ws-check">
          <input type="checkbox" checked={value.reducedMotion}
            onChange={(event) => update(() => ({ reducedMotion: event.target.checked }))} />
          Reduce motion
        </label>
        <button type="button" aria-pressed={clean} onClick={() => setClean(!clean)}>
          {clean ? "Show workspace controls" : "Enter distraction-free mode"}
        </button>
      </fieldset>
    </div>
  );
}

export default function SoloRoom({ session, accountName, signingOut, signOutError, onSignOut }) {
  const [page, setPage] = useState("solo");
  const [drawer, setDrawer] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [clean, setClean] = useState(false);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [notice, setNotice] = useState("");
  const [clock, setClock] = useState("25:00");
  const [study, setStudy] = useState({ tasks: [], sessions: [], loading: true });
  const [preferences, setPreferences] = useState(defaultPreferences);
  const [preferenceError, setPreferenceError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const latestToken = useRef(session);
  const stage = useRef(null);
  const heading = useRef(null);
  const workspace = useWorkspace(session);
  const { value, update } = workspace;
  const audio = useAmbient(value);
  latestToken.current = session;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const updateFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    requestPreferences(latestToken.current, undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setPreferences(data);
        setPreferenceError("");
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPreferenceError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  async function savePreferences(next) {
    setPreferences(await requestPreferences(latestToken.current, next));
  }

  function navigate(id) {
    setPage(id);
    setDrawer("");
    setSidebar(false);
  }

  function changeWidget(id, patch) {
    update((latest) => ({ widgets: { ...latest.widgets, [id]: { ...latest.widgets[id], ...patch } } }));
  }

  function toggleWidget(id) {
    const wasVisible = page === "solo" && value.widgets[id].state === "open";
    navigate("solo");
    changeWidget(id, { state: wasVisible ? "closed" : "open" });
  }

  function toggleToolbar(id) {
    if (id === "quote" || id === "stats") return toggleWidget(id);
    setDrawer((current) => current === id ? "" : id);
  }

  async function toggleFullscreen() {
    setNotice("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.current.requestFullscreen();
    } catch {
      setNotice("Fullscreen is unavailable in this browser.");
    }
  }

  function settings() {
    return <WorkspaceSettings preferences={preferences} savePreferences={savePreferences}
      preferenceError={preferenceError} loading={loading} value={value} update={update}
      clean={clean} setClean={(next) => { setClean(next); navigate("solo"); }}
      reload={() => setAttempt((current) => current + 1)} />;
  }

  function widget(id, label, children, options = {}) {
    return <FloatingWidget id={id} label={label} position={value.widgets[id] ?? { state: "open", x: 0, y: 0 }}
      onMove={(position) => changeWidget(id, position)}
      onState={(state) => {
        changeWidget(id, { state });
        if (state === "closed") stage.current.querySelector(`[aria-controls="widget-${id}"]`)?.focus();
      }}
      {...options}>{children}</FloatingWidget>;
  }

  const complete = study.tasks.filter((task) => task.is_done).length;
  const showingSolo = page === "solo";
  const name = accountName || session.user.email || "Your account";

  return (
    <div className={`desk ws ${clean ? "ws-clean" : ""} ${sidebar ? "ws-sidebar-open" : ""}`} data-theme={preferences.theme}
      data-motion={value.reducedMotion ? "reduced" : "system"} ref={stage}
      style={{ "--widget-opacity": value.opacity }}>
      <WorkspaceBackground value={value} onError={setNotice} />
      {!clean && <Sidebar page={page} accountName={name} navigate={navigate}
        signingOut={signingOut} onSignOut={onSignOut} />}
      <main className="ws-main">
        <h1 className="ws-sr-only" ref={heading} tabIndex={-1}>Solo Room</h1>
        <header className="ws-top">
          <div className="ws-controls" aria-label="Study widgets">
            {!clean && <button className="ws-menu" type="button" aria-controls="solo-navigation"
              aria-expanded={sidebar} onClick={() => setSidebar(!sidebar)}>Menu</button>}
            <button type="button" title="Personal timer" aria-controls="widget-timer"
              aria-pressed={showingSolo && value.widgets.timer.state === "open"}
              onClick={() => toggleWidget("timer")}>◷ Timer <b>{clock}</b></button>
            <button type="button" title="Session goals" aria-controls="widget-goals"
              aria-pressed={showingSolo && value.widgets.goals.state === "open"}
              onClick={() => toggleWidget("goals")}>
              ✓ Goals <b>{study.tasks.length - complete} open · {complete} done</b>
            </button>
          </div>
          {clean ? (
            <button type="button" onClick={() => setClean(false)}>Show controls</button>
          ) : (
            <div className="ws-controls ws-toolbar" aria-label="Workspace customization">
              {toolbar.map(([id, icon, label]) => (
                <button key={id} type="button" title={label} aria-label={label}
                  aria-controls={value.widgets[id] ? `widget-${id}` : undefined}
                  aria-pressed={value.widgets[id] ? showingSolo && value.widgets[id].state === "open" : drawer === id}
                  onClick={() => toggleToolbar(id)}>{icon}</button>
              ))}
              <button type="button" title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                aria-pressed={fullscreen} onClick={toggleFullscreen}>⛶</button>
            </div>
          )}
        </header>
        {(notice || signOutError || workspace.error) && (
          <div className="ws-notice" role="alert">
            {signOutError || (workspace.error
              ? "Workspace sync is unavailable. Changes are saved in this browser until you retry."
              : notice)}
            {workspace.error && <button type="button" onClick={workspace.retry}>Retry sync</button>}
            {notice && <button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}>×</button>}
          </div>
        )}
        <div className="ws-stage">
          {loading ? <p className="ws-notice" role="status">Preparing your study timer…</p> : (
            <FocusTimer preferences={preferences} session={session} storageKey={`studyroom:${session.user.id}:timer`}
              onClock={setClock} onStudy={setStudy} onSettings={() => clean
                ? setClean(false) : setDrawer("settings")}
              renderTimer={(content) => widget("timer", "Personal timer", content, { hidden: !showingSolo })}
              renderGoals={(content) => widget("goals", "Session goals", content, {
                detail: page === "goals", hidden: !showingSolo && page !== "goals",
              })} />
          )}
          {widget("stats", "Study statistics", <WorkspaceStats study={study} compact={page !== "stats"} />,
            { detail: page === "stats", hidden: !showingSolo && page !== "stats" || clean })}
          {widget("quote", "Motivational quote", <>
            <blockquote>{quotes[value.quote]}</blockquote>
            <button type="button"
              onClick={() => update((current) => ({ quote: (current.quote + 1) % quotes.length }))}>Next quote</button>
          </>, { hidden: !showingSolo || clean })}
          {page === "history" && widget("history", "Study history", <WorkspaceHistory study={study} />, { detail: true })}
          {page === "settings" && widget("settings", "Settings", settings(), { detail: true })}
          {page === "profile" && widget("profile", "Your profile",
            <dl className="ws-stat-grid"><div><dt>Name</dt><dd>{name}</dd></div>
              <div><dt>Email</dt><dd>{session.user.email}</dd></div></dl>, { detail: true })}
        </div>
        {drawer && !clean && (
          <aside className="ws-widget ws-drawer" aria-label={drawerTitles[drawer]}>
            <header className="ws-widget-heading">
              <h2>{drawerTitles[drawer]}</h2>
              <button type="button" aria-label="Close customization" onClick={() => setDrawer("")}>×</button>
            </header>
            <div className="ws-widget-content">
              {drawer === "background" && <BackgroundSettings value={value} update={update} userId={session.user.id} />}
              {drawer === "audio" && <AudioSettings value={value} update={update} audio={audio} />}
              {drawer === "settings" && settings()}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}

