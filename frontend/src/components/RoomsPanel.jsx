import { useCallback, useEffect, useState } from "react";
import { listRoomRows, requestRoom } from "../lib/rooms.js";
import "../rooms.css";
import RoomPlan from "./RoomPlan.jsx";

const heartbeatInterval = 20_000;

function RoomView({ room, session, onClose, onExit }) {
  const [members, setMembers] = useState([]);
  const [onlineIds, setOnlineIds] = useState(null);
  const [syncError, setSyncError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const isOwner = room.owner_id === session.user.id;
  const path = `/${room.id}`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let nextPoll;

    async function syncRoom() {
      try {
        await requestRoom(session, `${path}/presence`, {
          method: "POST",
          signal,
        });

        const [roster, presence] = await Promise.all([
          listRoomRows(session, `${path}/members`, signal),
          listRoomRows(session, `${path}/presence`, signal),
        ]);

        if (signal.aborted) return;

        setMembers(roster);
        setOnlineIds(new Set(presence.map((entry) => entry.user_id)));
        setSyncError("");
      } catch (error) {
        if (signal.aborted) return;

        if (error.status === 404) {
          onExit(room.id, "This room is no longer available to you.");
          return;
        }

        setOnlineIds(null);
        setSyncError(error.message);
      } finally {
        if (!signal.aborted) setLoading(false);
      }

      if (!signal.aborted) {
        nextPoll = setTimeout(syncRoom, heartbeatInterval);
      }
    }

    syncRoom();

    return () => {
      controller.abort();
      clearTimeout(nextPoll);
    };
  }, [session, path, room.id, refresh, onExit]);

  async function updateRoom(operation, onSuccess) {
    setSaving(true);
    setActionError("");

    try {
      await operation();
      onSuccess();
    } catch (error) {
      setActionError(error.message);
    } finally {
      setSaving(false);
    }
  }

  function addMember(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const userId = String(new FormData(form).get("userId")).trim();

    updateRoom(
      () => requestRoom(session, `${path}/members`, {
        method: "POST",
        body: { user_id: userId },
      }),
      () => {
        form.reset();
        setRefresh((value) => value + 1);
      },
    );
  }

  function removeMember(userId) {
    const isLeaving = userId === session.user.id;

    if (isLeaving && !window.confirm(`Leave "${room.name}"?`)) return;

    updateRoom(
      () => requestRoom(session, `${path}/members/${userId}`, {
        method: "DELETE",
      }),
      () => {
        if (isLeaving) {
          onExit(room.id, "You left the room.");
        } else {
          setMembers((current) =>
            current.filter((member) => member.user_id !== userId),
          );
          setRefresh((value) => value + 1);
        }
      },
    );
  }

  function deleteRoom() {
    if (!window.confirm(`Delete "${room.name}" for everyone?`)) return;

    updateRoom(
      () => requestRoom(session, path, { method: "DELETE" }),
      () => onExit(room.id, "Room deleted."),
    );
  }

  return (
    <div className="room-view">
      <div className="rooms-row">
        <button type="button" disabled={saving} onClick={onClose}>
          Back to rooms
        </button>
      </div>

      <RoomPlan room={room} session={session} onExit={onExit} />
      <h3>Members</h3>
      {loading && <p role="status">Loading members…</p>}
      {syncError && <p role="alert">{syncError}</p>}
      {actionError && <p role="alert">{actionError}</p>}

      {members.length > 0 && (
        <ul className="rooms-list" aria-label="Room members">
          {members.map((member) => {
            const isSelf = member.user_id === session.user.id;
            const isRoomOwner = member.user_id === room.owner_id;
            const status = onlineIds
              ? (onlineIds.has(member.user_id) ? "Online" : "Offline")
              : "Presence unavailable";

            return (
              <li className="rooms-row" key={member.user_id}>
                <div className="room-member">
                  {isSelf ? <strong>You</strong> : <code>{member.user_id}</code>}
                  <span className="room-meta">
                    {isRoomOwner ? "Owner" : "Member"} · {status}
                  </span>
                </div>

                {isOwner && !isRoomOwner && (
                  <button
                    type="button"
                    disabled={saving}
                    aria-label={`Remove member ${member.user_id}`}
                    onClick={() => removeMember(member.user_id)}
                  >
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {isOwner ? (
        <>
          <form className="sign-in" onSubmit={addMember}>
            <label>
              Account UUID
              <input name="userId" required autoComplete="off" />
            </label>
            <button type="submit" disabled={saving}>Add member</button>
          </form>

          <button type="button" disabled={saving} onClick={deleteRoom}>
            Delete room
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={saving}
          onClick={() => removeMember(session.user.id)}
        >
          Leave room
        </button>
      )}
    </div>
  );
}

function openRoom(id) {
  window.location.hash = "solo-room?view=rooms" + (id ? "/" + id : "");
}

export default function RoomsPanel({ session, roomId }) {
  const [rooms, setRooms] = useState([]);
  const selectedRoom = rooms.find(room => room.id === roomId);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [createError, setCreateError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadRooms() {
      try {
        const rows = await listRoomRows(session, "", signal);
        if (!signal.aborted) {
          setRooms(rows);
          setLoadError("");
        }
      } catch (error) {
        if (!signal.aborted) setLoadError(error.message);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    loadRooms();
    return () => controller.abort();
  }, [session, attempt]);

  async function createRoom(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name")).trim();
    setCreating(true);
    setCreateError("");
    setNotice("");

    try {
      const room = await requestRoom(session, "", {
        method: "POST",
        body: { name },
      });

      setRooms((current) => [
        room,
        ...current.filter((entry) => entry.id !== room.id),
      ]);
      openRoom(room.id);
      setAttempt((value) => value + 1);
      form.reset();
    } catch (error) {
      setCreateError(error.message);
    } finally {
      setCreating(false);
    }
  }

  function reloadRooms() {
    setLoading(true);
    setLoadError("");
    setAttempt((value) => value + 1);
  }

  const exitRoom = useCallback((roomId, message) => {
    openRoom();
    setRooms((current) => current.filter((room) => room.id !== roomId));
    setNotice(message);
    setAttempt((value) => value + 1);
  }, []);

  if (selectedRoom) {
    return <RoomView key={roomId} room={selectedRoom} session={session} onExit={exitRoom}
      onClose={() => { openRoom(); reloadRooms(); }} />;
  }

  return (
    <section className="panel rooms-panel" aria-labelledby="private-rooms-heading">
      {roomId && !loading && !loadError && <p role="status">This room is unavailable.</p>}
      <div className="rooms-row">
        <h2 id="private-rooms-heading">Private rooms</h2>
        <button type="button" disabled={loading} onClick={reloadRooms}>
          Refresh
        </button>
      </div>

      <details>
        <summary>Your account UUID</summary>
        <code className="room-account-id">{session.user.id}</code>
      </details>

      <form className="sign-in" onSubmit={createRoom}>
        <label>
          Room name
          <input name="name" required maxLength={80} autoComplete="off" />
        </label>
        <button className="primary" type="submit" disabled={creating}>
          {creating ? "Creating…" : "Create room"}
        </button>
      </form>

      {createError && <p role="alert">{createError}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {notice && <p role="status">{notice}</p>}
      {loading && <p role="status">Loading rooms…</p>}
      {!loading && !loadError && rooms.length === 0 && <p>No rooms yet.</p>}

      {rooms.length > 0 && (
        <ul className="rooms-list" aria-label="Your rooms">
          {rooms.map((room) => (
            <li className="rooms-row" key={room.id}>
              <span>{room.name}</span>
              <button
                type="button"
                aria-label={`Open ${room.name}`}
                onClick={() => {
                  setNotice("");
                  openRoom(room.id);
                }}
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      )}

    </section>
  );
}
