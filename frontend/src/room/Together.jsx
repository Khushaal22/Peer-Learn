import { useEffect, useRef, useState } from "react";
import { listRoomRows, requestRoom } from "../lib/rooms.js";
import { inviteLink, reactions, readInviteCode, roomHash } from "./useGroupRoom.js";

const ROOM_SIZE = 12;

function open(id) {
  window.location.hash = roomHash(id);
}

// "Study together": start a room, join one from a link, or go back to one of yours.
export function StudyTogether({ session, group }) {
  const [rooms, setRooms] = useState(null); // null while loading
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState({ where: "", text: "" });
  const uid = session?.user.id;

  useEffect(() => {
    if (!session) return undefined;
    const controller = new AbortController();
    setFailed(false);
    listRoomRows(session, "", controller.signal)
      .then(setRooms)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [uid, attempt]);

  if (!session) {
    return (
      <>
        <p className="rm-lead">Open this room with friends. One clock runs for everyone, and each person gets a signpost on the island.</p>
        <p className="rm-lead">A shared room needs an account, so the others can see your name.</p>
        <div className="rm-row">
          <a className="rm-button" href="#sign-in">Sign in</a>
          <a className="rm-button rm-button-quiet" href="#sign-up">Create account</a>
        </div>
      </>
    );
  }

  async function create(event) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy("create");
    setProblem({ where: "", text: "" });
    try {
      const room = await requestRoom(session, "", { method: "POST", body: { name: name.trim() } });
      group.close();
      open(room.id);
    } catch (error) {
      setProblem({ where: "create", text: error.status === 400 ? "Use a name of 1 to 80 characters." : "The room could not be made. Try again." });
    } finally {
      setBusy("");
    }
  }

  async function join(event) {
    event.preventDefault();
    if (busy) return;
    const code = readInviteCode(link);
    if (!code) return setProblem({ where: "join", text: "That does not look like an invite link. Paste the whole link." });
    setBusy("join");
    setProblem({ where: "", text: "" });
    try {
      const answer = await requestRoom(session, "/join", { method: "POST", body: { code } });
      group.close();
      open(answer.room_id);
    } catch (error) {
      setProblem({ where: "join", text: error.status === 404 || error.status === 409 ? error.message : "The room could not be reached. Try again." });
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <p className="rm-lead">Open this room with friends. One clock runs for everyone, and each person gets a signpost on the island.</p>

      <form onSubmit={create}>
        <h3 className="rm-sub">Start a room</h3>
        <div className="rm-row">
          <input className="rm-input" value={name} onChange={(event) => setName(event.target.value)} aria-label="Room name" placeholder="Exam week" maxLength={80} />
          <button className="rm-button" type="submit" disabled={busy === "create" || !name.trim()}>{busy === "create" ? "Making…" : "Create"}</button>
        </div>
        {problem.where === "create" && <p className="rm-fine" role="alert">{problem.text}</p>}
      </form>

      <form onSubmit={join}>
        <h3 className="rm-sub">Join with a link</h3>
        <div className="rm-row">
          <input className="rm-input" value={link} onChange={(event) => setLink(event.target.value)} aria-label="Invite link" placeholder="Paste an invite link" autoComplete="off" spellCheck="false" />
          <button className="rm-button rm-button-quiet" type="submit" disabled={busy === "join" || !link.trim()}>{busy === "join" ? "Joining…" : "Join"}</button>
        </div>
        {problem.where === "join" && <p className="rm-fine" role="alert">{problem.text}</p>}
      </form>

      <h3 className="rm-sub">Your rooms</h3>
      {failed ? (
        <p className="rm-empty" role="alert">Your rooms could not be loaded. <button className="rm-text" type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button></p>
      ) : rooms === null ? (
        <p className="rm-empty" role="status">Loading your rooms…</p>
      ) : rooms.length === 0 ? (
        <p className="rm-empty">None yet. Start one above and send the link to a friend.</p>
      ) : (
        <ul className="rm-list rm-rooms">
          {rooms.map((room) => (
            <li key={room.id}>
              <a href={roomHash(room.id)} onClick={group.close} aria-current={group.id === room.id ? "page" : undefined}>
                <strong>{room.name}</strong>
                <small>{group.id === room.id ? "You are here" : room.owner_id === uid ? "You host this" : "Member"}</small>
              </a>
            </li>
          ))}
        </ul>
      )}
      {group.on && <p className="rm-fine"><a href="#home" onClick={group.close}>Back to your own room</a></p>}
    </>
  );
}

function InviteLink({ group }) {
  const [code, setCode] = useState("");
  const [state, setState] = useState("loading"); // loading | ready | failed
  const [note, setNote] = useState("");
  const field = useRef(null);

  function load(fresh) {
    setState((current) => (current === "ready" ? current : "loading"));
    group.invite(fresh)
      .then((next) => {
        setCode(next);
        setState("ready");
        if (fresh) setNote("New link made. The old one no longer works.");
      })
      .catch(() => setState((current) => (current === "ready" ? (setNote("A new link could not be made."), current) : "failed")));
  }
  useEffect(() => {
    load(false);
  }, [group.id]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(inviteLink(code));
      setNote("Link copied.");
    } catch {
      field.current?.select(); // no clipboard access: leave it selected to copy by hand
      setNote("Select the link and copy it.");
    }
  }

  if (state === "loading") return <p className="rm-empty" role="status">Getting the link…</p>;
  if (state === "failed") return <p className="rm-empty" role="alert">The link could not be loaded. <button className="rm-text" type="button" onClick={() => load(false)}>Try again</button></p>;
  return (
    <>
      <div className="rm-row">
        <input ref={field} className="rm-input rm-input-link" readOnly value={inviteLink(code)} aria-label="Invite link" onFocus={(event) => event.target.select()} />
        <button className="rm-button" type="button" onClick={copy}>Copy</button>
      </div>
      <p className="rm-fine" role="status">
        {note || `Anyone with this link and an account can join. ${group.members} of ${ROOM_SIZE} places are taken.`}{" "}
        <button className="rm-text" type="button" onClick={() => load(true)}>Make a new link</button>
      </p>
    </>
  );
}

// "This room": who is here, a few words to say, and the way in for others.
export function ThisRoom({ group, session, toast }) {
  const [quiet, setQuiet] = useState(false); // the server takes one reaction every two seconds
  const [sure, setSure] = useState(false);
  const [armed, setArmed] = useState(false); // the confirm button appears under the pointer: a double click must not press it
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sure) return undefined;
    const timeout = window.setTimeout(() => setArmed(true), 700);
    return () => window.clearTimeout(timeout);
  }, [sure]);
  useEffect(() => {
    if (!quiet) return undefined;
    const timeout = window.setTimeout(() => setQuiet(false), 2100);
    return () => window.clearTimeout(timeout);
  }, [quiet]);

  if (!group.on) return <p className="rm-lead">You are in your own room. Open Study together from the menu to share one.</p>;
  if (group.phase === "loading" && !group.me) return <p className="rm-lead" role="status">Joining the room…</p>;

  const everyone = [
    ...(group.me ? [{ ...group.me, tone: group.onBreak ? "break" : "here", status: group.onBreak ? "On a break" : "Here", said: null }] : []),
    ...group.mates,
  ];

  async function leave() {
    if (busy || !armed) return;
    setBusy(true);
    try {
      await requestRoom(session, group.isOwner ? `/${group.id}` : `/${group.id}/members/${session.user.id}`, { method: "DELETE" });
      group.forget();
      group.close();
      toast(group.isOwner ? "Room deleted" : "You left the room");
      window.location.hash = "#home";
    } catch {
      toast(group.isOwner ? "The room could not be deleted. Try again." : "Leaving did not work. Try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <p className="rm-big rm-big-name">{group.name}</p>
      <ul className="rm-list">
        {everyone.map((person) => (
          <li key={person.id} className="rm-person rm-seat">
            <span className="rm-dot" data-status={person.tone} aria-hidden="true" />
            <span className="rm-seat-who">
              <strong>{person.name}{person.you && <i> (you)</i>}</strong>
              {person.task && <small>{person.task}</small>}
            </span>
            <small>{person.host ? "Host · " : ""}{person.status}</small>
          </li>
        ))}
      </ul>
      {group.mates.length === 0 && <p className="rm-empty">{group.isOwner ? "Nobody else is here yet. Send them the link below." : "Nobody else is here right now."}</p>}
      {group.mates.length > group.drawn && <p className="rm-fine">The island has room for {group.drawn} more signposts. Everyone is listed here.</p>}

      <h3 className="rm-sub">Say something</h3>
      <div className="rm-row">
        {Object.entries(reactions).map(([kind, text]) => (
          <button key={kind} className="rm-chip rm-chip-say" type="button" disabled={quiet} onClick={() => { group.react(kind); setQuiet(true); }}>{text}</button>
        ))}
      </div>

      <h3 className="rm-sub">What the room sees of you</h3>
      <label className="rm-toggle-row">
        <span><strong>On a break</strong><small>Your sign says so. The mug on the desk does the same.</small></span>
        <input type="checkbox" role="switch" checked={group.onBreak} onChange={group.toggleBreak} />
      </label>
      <label className="rm-toggle-row">
        <span>
          <strong>Show my task on my sign</strong>
          <small>{group.currentTask ? `Now timing: ${group.currentTask.title}` : "Pick a task to time in the notebook first."}</small>
        </span>
        <input type="checkbox" role="switch" checked={group.shareTask} onChange={(event) => group.setShareTask(event.target.checked)} />
      </label>
      {group.stationOn && !group.listening && (
        <div className="rm-row rm-row-gap">
          <button className="rm-button rm-button-quiet" type="button" onClick={group.listen}>Listen to the room's radio</button>
        </div>
      )}

      <h3 className="rm-sub">Invite</h3>
      {group.isOwner ? <InviteLink group={group} /> : <p className="rm-empty">The host has the invite link. {group.members} of {ROOM_SIZE} places are taken.</p>}

      <h3 className="rm-sub">Leave</h3>
      <div className="rm-row">
        <a className="rm-button rm-button-quiet" href="#home" onClick={group.close}>Back to my own room</a>
        {sure ? (
          <button className="rm-button rm-button-danger" type="button" onClick={leave} disabled={busy || !armed}>
            {busy ? "Working…" : group.isOwner ? "Yes, delete it for everyone" : "Yes, leave for good"}
          </button>
        ) : (
          <button className="rm-button rm-button-quiet" type="button" onClick={() => setSure(true)}>{group.isOwner ? "Delete this room" : "Leave for good"}</button>
        )}
      </div>
      <p className="rm-fine">
        {group.isOwner
          ? "Going back to your own room keeps this one. Deleting it removes it for everyone, and that cannot be undone."
          : "Going back to your own room keeps your place. Leaving for good takes this room off your list until you are invited again."}
      </p>
    </>
  );
}
