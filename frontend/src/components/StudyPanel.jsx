import { useEffect, useRef, useState } from "react";
import {
    createTask,
    finishSession,
    loadStudy,
    renameTask,
} from "../lib/study.js";
import "../study.css";

function durationText(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function StudyPanel({
    session,
    goal,
    focusMs,
    breakMs,
    pending,
    onSelectGoal,
    onPrepareFinish,
    onClearGoal,
}) {
    const [study, setStudy] = useState({ tasks: [], sessions: [] });
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [revision, setRevision] = useState(0);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [saveError, setSaveError] = useState("");
    const [canDiscard, setCanDiscard] = useState(false);
    const [renameId, setRenameId] = useState("");
    const saving = useRef(false);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;

        loadStudy(session, signal)
            .then((nextStudy) => {
                if (!signal.aborted) {
                    setStudy(nextStudy);
                    setLoadError("");
                }
            })
            .catch((error) => {
                if (!signal.aborted) setLoadError(error.message);
            })
            .finally(() => {
                if (!signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [session, revision]);

    function refresh() {
        setLoading(true);
        setLoadError("");
        setRevision((current) => current + 1);
    }

    async function save(action, successMessage) {
        if (saving.current) return;

        saving.current = true;
        setBusy(true);
        setMessage("");
        setSaveError("");
        setCanDiscard(false);

        try {
            await action();
            setMessage(successMessage);
        } catch (error) {
            setSaveError(error.message);
            setCanDiscard(error.status === 404 || error.status === 409);
        } finally {
            saving.current = false;
            setBusy(false);
        }
    }

    function submitTask(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const title = String(new FormData(form).get("title")).trim();

        if (!title) {
            setMessage("");
            setSaveError("Enter a task title.");
            return;
        }

        const editing = renameId;
        save(async () => {
            if (editing) {
                await renameTask(session, editing, title);
                setRenameId("");
            } else {
                await createTask(session, title);
                form.reset();
            }

            refresh();
        }, editing ? "Task renamed." : "Task added.");
    }

    function selectGoal(event) {
        const task = study.tasks.find((entry) => entry.id === event.target.value);
        if (!task) return;

        setMessage("");
        setSaveError("");

        try {
            onSelectGoal(task);
        } catch (error) {
            setSaveError(error.message);
        }
    }

    function finish(outcome, note) {
        save(async () => {
            const payload = pending ?? onPrepareFinish(outcome, note);
            await finishSession(session, payload);
            onClearGoal({ resetTimer: true });
            refresh();
        }, "Session saved.");
    }

    function submitFinish(event) {
        event.preventDefault();
        const outcome = event.nativeEvent.submitter?.value;
        if (outcome !== "done" && outcome !== "carry_forward") return;

        const fields = new FormData(event.currentTarget);
        const note = String(fields.get("resume_note")).trim();
        finish(outcome, outcome === "carry_forward" ? note : "");
    }

    function discardGoal() {
        save(async () => {
            onClearGoal();
            refresh();
        }, "Goal cleared.");
    }

    const openTasks = study.tasks.filter((task) => !task.is_done);
    const editingTask = study.tasks.find((task) => task.id === renameId);
    const goalTask = study.tasks.find((task) => task.id === goal?.taskId);
    const titles = new Map(study.tasks.map((task) => [task.id, task.title]));

    return (
        <div className="study-panels">
            <section className="panel" aria-labelledby="study-tasks-title">
                <h2 id="study-tasks-title">Study tasks</h2>

                {loading && <p role="status">Loading study data…</p>}
                {loadError && (
                    <div>
                        <p role="alert">{loadError}</p>
                        <button type="button" onClick={refresh}>Retry loading</button>
                    </div>
                )}

                {message && <p role="status">{message}</p>}
                {saveError && <p role="alert">{saveError}</p>}

                <form className="study-form" onSubmit={submitTask} key={renameId}>
                    <label>
                        {editingTask ? "Edit task title" : "New task"}
                        <input
                            name="title"
                            maxLength={160}
                            defaultValue={editingTask?.title ?? ""}
                            required
                            disabled={busy || Boolean(pending)}
                        />
                    </label>
                    <div className="study-actions">
                        <button type="submit" disabled={busy || Boolean(pending)}>
                            {editingTask ? "Save title" : "Add task"}
                        </button>
                        {editingTask && (
                            <button type="button" onClick={() => setRenameId("")} disabled={busy}>
                                Cancel edit
                            </button>
                        )}
                    </div>
                </form>

                <ul className="study-list">
                    {study.tasks.map((task) => (
                        <li key={task.id}>
                            <div className="study-task-row">
                                <div>
                                    <strong>{task.title}</strong>
                                    {task.is_done && <span className="study-muted"> · Done</span>}
                                </div>
                                <button
                                    type="button"
                                    aria-label={`Rename ${task.title}`}
                                    disabled={busy || Boolean(pending)}
                                    onClick={() => setRenameId(task.id)}
                                >
                                    Rename
                                </button>
                            </div>
                            {task.resume_note && <p>Resume at {task.resume_note}</p>}
                        </li>
                    ))}
                </ul>

                {!goal && openTasks.length > 0 && (
                    <label>
                        Current focus goal
                        <select value="" onChange={selectGoal} disabled={busy || loading}>
                            <option value="">Choose an open task</option>
                            {openTasks.map((task) => (
                                <option key={task.id} value={task.id}>{task.title}</option>
                            ))}
                        </select>
                    </label>
                )}

                {goal && (
                    <div className="study-goal">
                        <h3>{goalTask?.title ?? goal.title}</h3>
                        <p>Focus {durationText(focusMs)} · Break {durationText(breakMs)}</p>

                        {pending ? (
                            <div className="study-actions">
                                <button className="primary" type="button" disabled={busy}
                                    onClick={() => finish()}>
                                    {busy ? "Saving…" : "Retry finish"}
                                </button>
                                {canDiscard && (
                                    <button type="button" disabled={busy} onClick={discardGoal}>
                                        Discard unsaved session
                                    </button>
                                )}
                            </div>
                        ) : (
                            <form className="study-form" onSubmit={submitFinish} key={goal.taskId}>
                                <label>
                                    Resume note for Carry forward
                                    <textarea name="resume_note" maxLength={500} rows={2} />
                                </label>
                                <div className="study-actions">
                                    <button
                                        type="submit"
                                        value="done"
                                        className="primary"
                                        disabled={busy || focusMs + breakMs === 0}
                                    >
                                        Done
                                    </button>
                                    <button
                                        type="submit"
                                        value="carry_forward"
                                        disabled={busy || focusMs + breakMs === 0}
                                    >
                                        Carry forward
                                    </button>
                                    {focusMs + breakMs === 0 && (
                                        <button type="button" disabled={busy} onClick={discardGoal}>
                                            Clear goal
                                        </button>
                                    )}
                                </div>
                            </form>
                        )}
                    </div>
                )}
            </section>

            <section className="panel" aria-labelledby="study-history-title">
                <h2 id="study-history-title">Study history</h2>
                {!loading && !loadError && study.sessions.length === 0 && (
                    <p className="study-muted">No finished sessions yet.</p>
                )}
                <ul className="study-list">
                    {study.sessions.map((row) => (
                        <li key={row.id}>
                            <strong>{titles.get(row.task_id) ?? "Study task"}</strong>
                            <p>
                                {row.outcome === "done" ? "Done" : "Carried forward"}
                                {" · "}Focus {durationText(row.focus_ms)}
                                {" · "}Break {durationText(row.break_ms)}
                            </p>
                            <time className="study-muted" dateTime={row.finished_at}>
                                {new Date(row.finished_at).toLocaleString()}
                            </time>
                            {row.resume_note && <p>Resume at {row.resume_note}</p>}
                        </li>
                    ))}
                </ul>
            </section>
        </div>
    );
}