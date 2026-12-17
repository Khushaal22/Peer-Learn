import Loading from "./Loading.jsx";
import { useEffect, useRef, useState } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ChartColumn, CircleUserRound, History, House, Image, ListChecks, LogOut,
  Maximize, Minimize, Music, PanelLeft, Quote, Settings2, Timer, Users, X,
} from "lucide-react";
import FocusTimer from "./FocusTimer.jsx";
import RoomsPanel from "./RoomsPanel.jsx";
import RoomPlan, { RoomDetails, SharedClock } from "./RoomPlan.jsx";
import PreferencesForm from "./PreferencesForm.jsx";
import { AudioSettings, BackgroundSettings, Range, WorkspaceBackground } from "./WorkspaceMedia.jsx";
import { FloatingWidget, WorkspaceHistory, WorkspaceStats } from "./WorkspaceWidgets.jsx";
import { defaultPreferences, requestPreferences } from "../lib/preferences.js";
import { sounds, useWorkspace } from "../lib/workspace.js";
import { useAmbient } from "../lib/ambient.js";

const quotes = [
  "Give this moment one thing to hold.",
  "A small start is still a start.",
  "Leave yourself a clear place to begin again.",
  "Let the next page be enough for now.",
  "Progress can be quiet.",
];

function RotatingQuote({ initialIndex, visible }) {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (!visible) return;

    const timer = window.setInterval(() => {
      setOffset((current) => (current + 1) % quotes.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [visible]);

  const activeIndex = (initialIndex + offset) % quotes.length;

  return (
    <blockquote id="widget-quote" className="ws-rotating-quote" hidden={!visible}>
      {quotes.map((quote, index) => (
        <span key={quote} aria-hidden={index !== activeIndex}>{quote}</span>
      ))}
    </blockquote>
  );
}

const pages = [
  ["solo", Timer, "Solo Study"], ["goals", ListChecks, "Study Goals"],
  ["rooms", Users, "Group Rooms"],
  ["history", History, "Study History"], ["stats", ChartColumn, "Study Statistics"],
  ["settings", Settings2, "Settings"], ["profile", CircleUserRound, "User Profile"],
];

const toolbar = [
  ["background", Image, "Backgrounds"],
  ["audio", Music, "Ambient sounds"],
  ["quote", Quote, "Motivational quote"],
  ["stats", ChartColumn, "Study statistics"],
  ["settings", Settings2, "Workspace settings"],
];

function ToolbarButton({ label, children, ...props }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" aria-label={label} {...props}>{children}</button>
      </Tooltip.Trigger>
      <Tooltip.Content className="ws-tooltip" side="bottom" sideOffset={8} collisionPadding={8}>
        {label}
      </Tooltip.Content>
    </Tooltip.Root>
  );
}

const drawerTitles = {
  background: "Backgrounds", audio: "Ambient sounds", settings: "Workspace settings",
};

function Sidebar({ page, navigate, accountName, signingOut, onSignOut, group }) {
  return (
    <nav id="solo-navigation" className="ws-sidebar" aria-label="Study navigation">
      <a className="ws-brand" href="#home" aria-label="StudyRoom dashboard" title="StudyRoom">
        <span className="sr-brand-mark" aria-hidden="true"><span /><span /></span>
      </a>
      <a href="#home" title="Dashboard"><House aria-hidden="true" />Dashboard</a>
      {pages.map(([id, Icon, label]) => (
        <button key={id} type="button" aria-current={page === id ? "page" : undefined}
          onClick={() => navigate(id)} title={group && id === "solo" ? "Room desk" : label}>
          <Icon aria-hidden="true" />{group && id === "solo" ? "Room desk" : label}</button>
      ))}
      <span className="ws-sidebar-spacer" />
      <button type="button" disabled={signingOut} onClick={onSignOut} title={`Sign out ${accountName}`}>
        <LogOut aria-hidden="true" />{signingOut ? "Signing out…" : "Sign Out"}
      </button>
    </nav>
  );
}

function WorkspaceSettings({ preferences, savePreferences, preferenceError, loading, reload, value, update, clean, setClean }) {
  return (
    <div className="ws-form">
      {loading && <Loading>Loading timer settings…</Loading>}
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
          Reduce motion in controls and uploaded videos
        </label>
        <button type="button" aria-pressed={clean} onClick={() => setClean(!clean)}>
          {clean ? "Show workspace controls" : "Enter distraction-free mode"}
        </button>
      </fieldset>
    </div>
  );
}

export default function SoloRoom(props) {
  const [section, roomId, subpage] = (props.view ?? "").split("/");
  if (section === "rooms" && /^[a-f0-9-]{36}$/i.test(roomId)) {
    return <RoomPlan key={roomId} roomId={roomId} session={props.session}>
      {group => <Workspace {...props} group={group} section={subpage} />}
    </RoomPlan>;
  }
  return <Workspace {...props} section={section} />;
}

function Workspace({ session, accountName, signingOut, signOutError, onSignOut, section, group }) {
  const page = group && section === "details" ? "details"
    : pages.some(([id]) => id === section) ? section : "solo";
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
  const [showClouds, setShowClouds] = useState(!group);
  const [personal, setPersonal] = useState({});
  const plan = group?.plan;
  const widgetDefaults = plan?.open_widgets.join(",");
  useEffect(() => {
    setPersonal(previous => {
      const { background, widgets, ...rest } = previous;
      return rest;
    });
  }, [plan?.scene, widgetDefaults]);
  const value = group ? {
    ...workspace.value,
    background: plan.scene ?? workspace.value.background,
    widgets: Object.fromEntries(Object.entries(workspace.value.widgets).map(([id, widget]) =>
      [id, { ...widget, state: plan.open_widgets.includes(id) ? "open" : "closed" }])),
    ...personal,
  } : workspace.value;
  function update(change) {
    if (!group) return workspace.update(change);
    setPersonal(previous => ({ ...previous, ...change({ ...value, ...previous }) }));
  }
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
    const target = group && id !== "rooms"
      ? "rooms/" + plan.id + (id === "solo" ? "" : "/" + id) : id;
    window.location.hash = target === "solo" ? "solo-room" : "solo-room?view=" + target;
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
  const showDesk = group && showingSolo;
  const toolCount = ["timer", "goals", "stats"].filter(id =>
    value.widgets[id].state !== "closed" && !(clean && id === "stats")).length;
  const name = accountName || session.user.email || "Your account";

  return (
    <div className={`desk ws ${clean ? "ws-clean" : ""} ${sidebar ? "ws-sidebar-open" : ""}`} data-theme={preferences.theme}
      data-motion={value.reducedMotion ? "reduced" : "system"} ref={stage}
      style={{ "--widget-opacity": value.opacity }}>
      <WorkspaceBackground value={value} onError={setNotice} showClouds={showClouds} />
      {!clean && <Sidebar page={page} accountName={name} navigate={navigate} group={group}
        signingOut={signingOut} onSignOut={onSignOut} />}
      <main className="ws-main">
        <h1 className="ws-sr-only" ref={heading} tabIndex={-1}>{plan?.name ?? "Solo Room"}</h1>
        <header className="ws-top">
          <div className="ws-controls" aria-label="Study widgets">
            {!clean && <button className="ws-menu" type="button" aria-controls="solo-navigation"
              aria-expanded={sidebar} onClick={() => setSidebar(!sidebar)}><PanelLeft aria-hidden="true" /> Menu</button>}
            <button type="button" title="Personal timer" aria-controls="widget-timer"
              aria-pressed={showingSolo && value.widgets.timer.state === "open"}
              onClick={() => toggleWidget("timer")}><Timer aria-hidden="true" /> Timer <b>{clock}</b></button>
            <button type="button" title="Session goals" aria-controls="widget-goals"
              aria-pressed={showingSolo && value.widgets.goals.state === "open"}
              onClick={() => toggleWidget("goals")}>
              <ListChecks aria-hidden="true" /> Goals <b>{study.tasks.length - complete} open · {complete} done</b>
            </button>
          </div>
          {clean ? (
            <button type="button" onClick={() => setClean(false)}>Show controls</button>
          ) : (
            <div className="ws-controls ws-toolbar" aria-label="Workspace customization">
              <Tooltip.Provider delayDuration={350}>
                {toolbar.map(([id, Icon, label]) => (
                  <ToolbarButton key={id} label={label}
                    aria-controls={value.widgets[id] ? `widget-${id}` : undefined}
                    aria-pressed={value.widgets[id] ? showingSolo && value.widgets[id].state === "open" : drawer === id}
                    onClick={() => toggleToolbar(id)}><Icon aria-hidden="true" /></ToolbarButton>
                ))}
                <ToolbarButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                  aria-pressed={fullscreen} onClick={toggleFullscreen}>
                  {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
                </ToolbarButton>
              </Tooltip.Provider>
            </div>
          )}
        </header>
        {group && !clean && <div className="ws-controls group-nav">
          <button onClick={() => navigate("rooms")}>Back to rooms</button>
          {!showDesk && <button onClick={() => navigate("solo")}>Return to desk</button>}
          <button aria-pressed={page === "details"} onClick={() => navigate(page === "details" ? "solo" : "details")}>
            <Users aria-hidden="true" /> Room details
          </button>
          {plan.ambience && <button onClick={() => {
            update(current => ({ muted: false, sounds: { ...current.sounds,
              [plan.ambience]: { ...current.sounds[plan.ambience], enabled: true } } }));
            audio.play();
            setDrawer("audio");
          }}>Play {sounds[plan.ambience]}</button>}
        </div>}
        {group?.syncError && <p className="ws-notice" role="alert">{group.syncError}</p>}
        {group?.feedback && <p className="ws-notice" role="status">{group.feedback}
          <button aria-label="Dismiss room message" onClick={group.dismiss}><X aria-hidden="true" /></button>
        </p>}
        {(notice || signOutError || workspace.error) && (
          <div className="ws-notice" role="alert">
            {signOutError || (workspace.error
              ? "Workspace sync is unavailable. Changes are saved in this browser until you retry."
              : notice)}
            {workspace.error && <button type="button" onClick={workspace.retry}>Retry sync</button>}
            {notice && <button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><X aria-hidden="true" /></button>}
          </div>
        )}
        {group && <div hidden={page !== "details"} className="group-settings">
          <RoomDetails session={session} group={group} />
        </div>}
        <div className={showDesk ? "group-desk" : "desk-content-wrapper"} hidden={page === "details"}>
        {showDesk && <SharedClock {...group} />}
        <div className={showDesk && toolCount > 1 ? "ws-stage group-tools" : "ws-stage"}
          hidden={showDesk && !toolCount}>
          {loading ? <p className="ws-notice" role="status">Preparing your study timer…</p> : (
            <FocusTimer preferences={preferences} session={session} storageKey={`studyroom:${session.user.id}:timer`}
              onClock={setClock} onStudy={setStudy} onSettings={() => clean
                ? setClean(false) : setDrawer("settings")}
              renderTimer={(content) => widget("timer", "Personal timer", content, { hidden: !showingSolo })}
              renderGoals={(content) => widget("goals", "Session goals", content, {
                detail: page === "goals", hidden: !showingSolo && page !== "goals",
              })} />
          )}
          {page === "rooms" && widget("rooms", "Group study",
            <RoomsPanel session={session} />, { detail: true })}
          {widget("stats", "Study statistics", <WorkspaceStats session={session} study={study} compact={page !== "stats"} />,
            { detail: page === "stats", hidden: !showingSolo && page !== "stats" || clean })}
          {page === "history" && widget("history", "Study history", <WorkspaceHistory study={study} />, { detail: true })}
          {page === "settings" && widget("settings", "Settings", settings(), { detail: true })}
          {page === "profile" && widget("profile", "Your profile",
            <dl className="ws-stat-grid"><div><dt>Name</dt><dd>{name}</dd></div>
              <div><dt>Email</dt><dd>{session.user.email}</dd></div></dl>, { detail: true })}
        </div>
        </div>
        <RotatingQuote initialIndex={value.quote}
          visible={showingSolo && !clean && value.widgets.quote.state === "open"} />
        {drawer && !clean && (
          <aside key={drawer} className="ws-widget ws-drawer" aria-label={drawerTitles[drawer]}>
            <header className="ws-widget-heading">
              <h2>{drawerTitles[drawer]}</h2>
              <button type="button" aria-label="Close customization" onClick={() => setDrawer("")}><X aria-hidden="true" /></button>
            </header>
            <div className="ws-widget-content">
              {drawer === "background" && <BackgroundSettings value={value} update={update} userId={session.user.id}
                showClouds={showClouds} setShowClouds={group ? undefined : setShowClouds} />}
              {drawer === "audio" && <AudioSettings value={value} update={update} audio={audio} />}
              {drawer === "settings" && settings()}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}

