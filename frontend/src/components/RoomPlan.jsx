import { useCallback, useEffect, useState } from "react";
import { requestRoom } from "../lib/rooms.js";
import { supabase } from "../lib/supabase.js";
import { sounds } from "../lib/workspace.js";
import { catalog } from "./WorkspaceMedia.jsx";
import { openRoom, RoomMembers } from "./RoomsPanel.jsx";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function SharedClock({ plan, owner, busy, send }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!plan.ends_at) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [plan.ends_at]);

  const ms = plan.ends_at ? Date.parse(plan.ends_at) - now - plan.offset : plan.remaining_ms;
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const running = seconds > 0 && !!plan.ends_at;
  const label = running ? "Pause" : ms < plan.duration_minutes * 60000 ? "Resume" : "Start";
  return (
    <section className="shared-clock" aria-label="Shared timer">
      <h2>{plan.name}</h2>
      <span role="timer">{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>
      <p role="status" key={running + "-" + !!seconds}>
        {!seconds ? "Session complete" : running ? "Studying together" : label === "Resume" ? "Paused" : "Ready"}
      </p>
      {owner ? <form className="ws-controls" onSubmit={event => {
        event.preventDefault();
        send({ action: "reset", minutes: Number(event.currentTarget.elements.minutes.value) });
      }}>
        <button className="primary" type="button" disabled={busy || !seconds}
          onClick={() => send({ action: running ? "pause" : "start" })}>{label}</button>
        <label>Minutes <input key={plan.duration_minutes} name="minutes" type="number" required
          min="1" max="180" defaultValue={plan.duration_minutes} /></label>
        <button type="submit" disabled={busy}>Reset timer</button>
      </form> : <p>The owner controls this timer.</p>}
      {plan.next_at && <p>Next meeting in your time · {new Date(plan.next_at).toLocaleString()}</p>}
    </section>
  );
}

function Schedule({ plan, owner, send, busy }) {
  const days = plan.weekdays;
  const timezone = days.length ? plan.timezone : zone;
  return (
    <section>
      <h3>Weekly schedule</h3>
      {plan.next_at ? <>
        <p>{days.map(day => weekdays[day - 1]).join(", ")} · {plan.start_time.slice(0, 5)} ({timezone})</p>
        <p>Next meeting in your time · <time dateTime={plan.next_at}>{new Date(plan.next_at).toLocaleString()}</time></p>
      </> : <p>No weekly meetings scheduled.</p>}
      {owner && <details>
        <summary>Edit weekly schedule</summary>
        <form className="ws-form" key={days.join() + plan.start_time + timezone} onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          send({ action: "schedule", days: fields.getAll("days").map(Number),
            time: fields.get("time"), zone: timezone });
        }}>
          <div className="ws-controls">
            {weekdays.map((day, i) => <label className="ws-check" key={day}>
              <input type="checkbox" name="days" value={i + 1} defaultChecked={days.includes(i + 1)} />{day}
            </label>)}
          </div>
          <label>Start time ({timezone})
            <input type="time" name="time" required defaultValue={plan.start_time.slice(0, 5)} />
          </label>
          <small>Clear all days to remove the schedule. Start the timer manually when everyone is ready.</small>
          <button disabled={busy}>Save schedule</button>
        </form>
      </details>}
    </section>
  );
}

function exitRoom() {
  openRoom();
}

export default function RoomPlan({ roomId, session, children }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [feedback, setFeedback] = useState("");
  const owner = plan?.owner_id === session.user.id;
  const sync = useCallback(async (signal, body) => {
    const before = Date.now();
    const next = await requestRoom(session, "/" + roomId + "/plan", {
      method: body ? "PATCH" : "GET", signal, body,
    });
    if (signal?.aborted) return;
    const offset = Date.parse(next.server_time) - (before + Date.now()) / 2;
    setPlan(previous => previous && (previous.revision > next.revision ||
      (previous.revision === next.revision && previous.server_time > next.server_time))
      ? previous : { ...next, offset });
    setSyncError("");
  }, [roomId, session]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let live = false;
    let poll;
    function refresh() {
      if (signal.aborted) return;
      clearTimeout(poll);
      poll = setTimeout(refresh, live ? 5000 : 2500);
      sync(signal).catch(error => {
        if (signal.aborted) return;
        if (error.status === 404 || error.status === 400) exitRoom();
        else setSyncError("Room sync interrupted. Retrying…");
      });
    }
    refresh();
    const channel = supabase.channel("room-" + roomId)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "study_rooms",
        filter: "id=eq." + roomId }, refresh)
      .subscribe(status => {
        live = status === "SUBSCRIBED";
        refresh();
      });
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      clearTimeout(poll);
      window.removeEventListener("focus", refresh);
      void supabase.removeChannel(channel);
    };
  }, [roomId, sync]);

  async function send(command) {
    setBusy(true);
    setFeedback("");
    try {
      await sync(undefined, { ...command, revision: plan.revision });
      if (command.action === "schedule") setFeedback("Schedule saved.");
      if (command.action === "rename") setFeedback("Room renamed.");
      if (command.action === "desk") setFeedback("Room setup saved.");
    } catch (error) {
      setFeedback(error.message);
      if (error.status === 409) await sync().catch(() => setSyncError("Reconnecting…"));
    } finally {
      setBusy(false);
    }
  }

  if (!plan) return <main className="au"><div className="au-wait"><p role="status">{syncError || "Opening room…"}</p>
    <button className="au-submit au-submit-inline" type="button" onClick={exitRoom}>Back to rooms</button></div></main>;
  return children({ plan, owner, busy, send, feedback, syncError, dismiss: () => setFeedback("") });
}

export function RoomDetails({ group, session }) {
  const { plan, owner, busy, send } = group;
  return (
    <section className="room-details">
      <div className="room-view">
      <h3>{plan.name}</h3>
      {owner && <form className="ws-form" key={JSON.stringify([plan.scene, plan.ambience, plan.open_widgets])}
        onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          send({ action: "desk", scene: fields.get("scene") || null,
            ambience: fields.get("ambience") || null, widgets: fields.getAll("widgets") });
        }}>
        <label>Room background
          <select name="scene" defaultValue={plan.scene ?? ""}>
            <option value="">Personal backgrounds</option>
            {Object.entries(catalog).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Suggested sound
          <select name="ambience" defaultValue={plan.ambience ?? ""}>
            <option value="">None</option>
            {Object.entries(sounds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <fieldset className="ws-form">
          <legend>Show when members open the room</legend>
          {Object.entries({ timer: "Personal timer", goals: "Goals", stats: "Statistics", quote: "Quotes" })
            .map(([id, name]) => <label className="ws-check" key={id}>
              <input type="checkbox" name="widgets" value={id} defaultChecked={plan.open_widgets.includes(id)} />
              {name}
            </label>)}
        </fieldset>
        <small>Members can customize their own view. Sound starts only when they choose to play it.</small>
        <button className="primary" disabled={busy}>Save room setup</button>
      </form>}
      <Schedule plan={plan} owner={owner} busy={busy} send={send} />
      {owner && <details>
        <summary>Rename room</summary>
        <form className="ws-form" onSubmit={event => {
          event.preventDefault();
          send({ action: "rename", name: new FormData(event.currentTarget).get("name") });
        }}>
          <input aria-label="Room name" key={plan.name} defaultValue={plan.name} name="name" maxLength={80} required />
          <button disabled={busy}>Save name</button>
        </form>
      </details>}
      </div>
      <RoomMembers room={plan} session={session} onExit={exitRoom} />
    </section>
  );
}
