import Loading from "./Loading.jsx";
import { useEffect, useRef, useState } from "react";
import { loadSubjects } from "../lib/study.js";
import { addDays, startOfWeek } from "date-fns";
import { Grip, Minus, Plus, X } from "lucide-react";

const clamp = (value) => Math.max(0, Math.min(1, value));

export function FloatingWidget({ id, label, position, onMove, onState, children, detail = false, hidden = false }) {
  const panel = useRef(null);
  const drag = useRef(null);
  const [preview, setPreview] = useState(null);
  const shown = preview ?? position;
  const isHidden = hidden || (!detail && position.state === "closed");

  function start(event) {
    if (event.button !== 0 || !window.matchMedia("(min-width: 64rem)").matches) return;
    const bounds = panel.current.closest(".ws-stage").getBoundingClientRect();
    const widget = panel.current.getBoundingClientRect();
    drag.current = {
      originX: event.clientX, originY: event.clientY,
      width: Math.max(1, bounds.width - widget.width),
      height: Math.max(1, bounds.height - widget.height),
      position,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (!drag.current) return;
    const { originX, originY, width, height, position: from } = drag.current;
    const next = {
      x: clamp(from.x + (event.clientX - originX) / width),
      y: clamp(from.y + (event.clientY - originY) / height),
    };
    drag.current.next = next;
    setPreview(next);
  }

  function end(save) {
    if (save && drag.current?.next) onMove(drag.current.next);
    drag.current = null;
    setPreview(null);
  }

  function moveWithKeys(event) {
    const offset = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] };
    const delta = offset[event.key];
    if (!delta) return;
    event.preventDefault();
    onMove({ x: clamp(position.x + delta[0]), y: clamp(position.y + delta[1]) });
  }

  return (
    <section id={`widget-${id}`} className={`ws-widget ws-floating ${detail ? "ws-detail" : ""}`}
      ref={panel} hidden={isHidden} inert={isHidden} aria-hidden={isHidden || undefined}
      aria-label={label}
      style={{ "--x": `${shown.x * 100}%`, "--y": `${shown.y * 100}%` }}>
      <header className="ws-widget-heading">
        <h2>{label}</h2>
        {!detail && <div className="ws-controls">
          <button type="button" className="ws-drag" title="Move widget (arrow keys)"
            aria-label={`Move ${label} widget with arrow keys`}
            onPointerDown={start} onPointerMove={move} onPointerUp={() => end(true)}
            onPointerCancel={() => end(false)} onLostPointerCapture={() => end(false)}
            onKeyDown={moveWithKeys}><Grip aria-hidden="true" /></button>
          <button type="button" title={position.state === "minimized" ? "Restore" : "Minimize"}
            aria-label={position.state === "minimized" ? `Restore ${label}` : `Minimize ${label}`}
            onClick={() => onState(position.state === "minimized" ? "open" : "minimized")}>
            {position.state === "minimized" ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
          </button>
          <button type="button" title="Close" aria-label={`Close ${label}`}
            onClick={() => onState("closed")}><X aria-hidden="true" /></button>
        </div>}
      </header>
      <div className="ws-widget-content" hidden={!detail && position.state === "minimized"}>{children}</div>
    </section>
  );
}

function localDay(value) {
  const date = new Date(value);
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return parts.map((part) => String(part).padStart(2, "0")).join("-");
}

function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes && ms) return `${Math.max(1, Math.floor(ms / 1_000))}s`;
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function WorkspaceHistory({ study }) {
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState("");
  const [date, setDate] = useState("");
  const [limit, setLimit] = useState(20);
  const titles = new Map(study.tasks.map(({ id, title }) => [id, title]));
  const records = study.sessions.map((row) => ({
    ...row, title: row.task_title ?? titles.get(row.task_id) ?? "Study task",
  }));
  const filtered = records.filter((row) =>
    [row.title, row.subject ?? ""].some(value => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    && (!date || localDay(row.finished_at) === date)
    && (!outcome || row.outcome === outcome));
  return (
    <div className="ws-form">
      <div className="ws-history-filters">
        <label>Task or subject<input type="search" value={query}
          onChange={(event) => { setQuery(event.target.value); setLimit(20); }} /></label>
        <label>Date<input type="date" value={date}
          onChange={(event) => { setDate(event.target.value); setLimit(20); }} /></label>
        <label>Outcome<select value={outcome}
          onChange={(event) => { setOutcome(event.target.value); setLimit(20); }}>
          <option value="">All outcomes</option><option value="done">Done</option><option value="focus">Focus session</option>
          <option value="carry_forward">Carried forward</option>
        </select></label>
      </div>
      {study.loading && <Loading>Loading study history…</Loading>}
      {study.loadError && <p role="alert">{study.loadError} <button onClick={study.refresh}>Retry</button></p>}
      {!study.loading && !study.loadError && filtered.length === 0 && (
        <p>{records.length ? "No sessions match these filters." : "No finished sessions yet."}</p>
      )}
      <ul className="study-list">
        {filtered.slice(0, limit).map((row) => (
          <li key={row.id}>
            <strong>{row.title}</strong>
            {row.subject && <span> · {row.subject}</span>}
            <time dateTime={row.finished_at}>{new Date(row.finished_at).toLocaleString()}</time>
            <p>{row.outcome === "done" ? "Done" : row.outcome === "focus" ? "Focus session" : "Carried forward"} · Focus {duration(row.focus_ms)} · Break {duration(row.break_ms)}</p>
            {row.resume_note && <p>Resume note: {row.resume_note}</p>}
          </li>
        ))}
      </ul>
      {limit < filtered.length && <button type="button" onClick={() => setLimit(limit + 20)}>Show more sessions</button>}
    </div>
  );
}

function summarize(study, today = new Date()) {
  const weekStart = startOfWeek(today, { weekStartsOn: 1 });
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(weekStart, index);
    return { key: localDay(date), label: date.toLocaleDateString(undefined, { weekday: "short" }), focus: 0, breaks: 0 };
  });
  const byDay = new Map(days.map((day) => [day.key, day]));
  const current = localDay(today);
  let focus = 0;
  let breaks = 0;
  let completed = 0;
  let count = 0;
  let allFocus = 0;
  for (const row of study.sessions) {
    const key = localDay(row.finished_at);
    const day = byDay.get(key);
    allFocus += row.focus_ms;
    if (day) {
      day.focus += row.focus_ms;
      day.breaks += row.break_ms;
    }
    if (key !== current) continue;
    focus += row.focus_ms;
    breaks += row.break_ms;
    count++;
    if (row.outcome === "done") completed++;
  }
  return {
    days, focus, breaks, completed, count, allFocus,
    weeklyFocus: days.reduce((sum, day) => sum + day.focus, 0),
    weeklyBreaks: days.reduce((sum, day) => sum + day.breaks, 0),
  };
}

function SubjectProgress({ session, sessions }) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const start = addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), offset * 7);
  const monday = localDay(start);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    setRows(null);
    loadSubjects(session, monday, signal)
      .then(data => { if (!signal.aborted) setRows(data); })
      .catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [session, monday, attempt, sessions]);

  return (
    <section aria-label="Weekly subject progress">
      <h3>Progress by subject</h3>
      <div className="ws-controls">
        <button type="button" onClick={() => setOffset(offset - 1)}>Previous week</button>
        <span>{start.toLocaleDateString()} – {addDays(start, 6).toLocaleDateString()}</span>
        <button type="button" disabled={!offset} onClick={() => setOffset(offset + 1)}>Next week</button>
      </div>
      {error ? <p role="alert">{error} <button onClick={() => setAttempt(attempt + 1)}>Retry</button></p>
        : !rows ? <Loading>Loading progress…</Loading>
        : !rows.length ? <p>No saved sessions this week.</p>
        : <dl className="ws-stat-grid">
          {rows.map(row => <div key={JSON.stringify(row.subject)}>
            <dt>{row.subject ?? "Uncategorized"}</dt>
            <dd>{duration(row.focus_ms)} focus · {duration(row.break_ms)} breaks</dd>
            <dd>{row.sessions} sessions · {row.completed} tasks done</dd>
          </div>)}
        </dl>}
    </section>
  );
}

export function WorkspaceStats({ study, session, compact = false }) {
  if (study.loadError) return <p role="alert">{study.loadError} <button onClick={study.refresh}>Retry</button></p>;
  if (study.loading) return <Loading>Loading statistics…</Loading>;
  const stats = summarize(study);
  const maximum = Math.max(1, ...stats.days.map((day) => day.focus + day.breaks));
  return (
    <>
      <p className="study-muted">Saved sessions only</p>
      <dl className="ws-stat-grid">
        <div><dt>Focus today</dt><dd>{duration(stats.focus)}</dd></div>
        <div><dt>Breaks today</dt><dd>{duration(stats.breaks)}</dd></div>
        <div><dt>Tasks done today</dt><dd>{stats.completed}</dd></div>
        <div><dt>Sessions today</dt><dd>{stats.count}</dd></div>
        <div><dt>Focus this week</dt><dd>{duration(stats.weeklyFocus)}</dd></div>
        <div><dt>Breaks this week</dt><dd>{duration(stats.weeklyBreaks)}</dd></div>
        {!compact && <>
          <div><dt>All-time focus</dt><dd>{duration(stats.allFocus)}</dd></div>
          <div><dt>Total sessions</dt><dd>{study.sessions.length}</dd></div>
          <div><dt>Total tasks done</dt><dd>{study.tasks.filter((task) => task.is_done).length}</dd></div>
        </>}
      </dl>
      {!compact && (
        <figure className="ws-chart">
          <figcaption>This week · Focus and breaks</figcaption>
          <ol>
            {stats.days.map((day) => (
              <li key={day.key} aria-label={`${day.label}: focus ${duration(day.focus)}, breaks ${duration(day.breaks)}`}>
                <div className="ws-bar" aria-hidden="true">
                  <span style={{ height: `${day.focus / maximum * 100}%` }} />
                  <span style={{ height: `${day.breaks / maximum * 100}%` }} />
                </div>
                <span aria-hidden="true">{day.label}</span>
              </li>
            ))}
          </ol>
        </figure>
      )}
      {!compact && <SubjectProgress session={session} sessions={study.sessions} />}
    </>
  );
}
