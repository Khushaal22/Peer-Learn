import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
    createTask,
    finishSession,
    loadStudy,
    renameTask,
} from "../lib/study.js";
import "../study.css";

const Loading = lazy(() => import("./Loading.jsx"));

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
    drafts,
    onSelectGoal,
    onGoalRenamed,
    onPrepareFinish,
    onClearGoal,
    renderGoals,
    onStudy,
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
    const carryDialog = useRef(null);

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

    const refresh = useCallback(() => {
        setLoading(true);
        setLoadError("");
        setRevision((current) => current + 1);
    }, []);

    useEffect(() => {
        onStudy?.({ ...study, loading, loadError, refresh });
    }, [study, loading, loadError, onStudy, refresh]);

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
        const fields = new FormData(form);
        const title = fields.get("title").trim();
        const subject = fields.get("subject")?.trim() || null;

        if (!title) {
            setMessage("");
            setSaveError("Enter a task title.");
            return;
        }

        const editing = renameId;
        save(async () => {
            if (editing) {
                const task = await renameTask(session, editing, title, subject);
                onGoalRenamed?.(task ?? { id: editing, title });
                setRenameId("");
            } else {
                await createTask(session, title, subject);
                form.reset();
            }

            refresh();
        }, editing ? "Task updated." : "Task added.");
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
            const row = await finishSession(session, payload);
            onClearGoal({ resetTimer: true });
            setStudy((current) => ({
                tasks: current.tasks.map((task) => task.id === row.task_id ? {
                    ...task,
                    is_done: row.outcome === "done",
                    resume_note: row.resume_note,
                } : task),
                sessions: [row, ...current.sessions.filter((entry) => entry.id !== row.id)],
            }));
            refresh();
        }, "Session saved.");
    }

    function submitFinish(event) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const note = String(fields.get("resume_note")).trim();
        event.currentTarget.reset();
        carryDialog.current.close();
        finish("carry_forward", note);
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
    const savedTotals = new Map();
    for (const row of study.sessions) {
        const total = savedTotals.get(row.task_id) ?? { focusMs: 0, breakMs: 0 };
        savedTotals.set(row.task_id, {
            focusMs: total.focusMs + row.focus_ms,
            breakMs: total.breakMs + row.break_ms,
        });
    }

    const goals = (
            <section className="panel" aria-labelledby="study-tasks-title">
                <h2 id="study-tasks-title">Study tasks</h2>
                <p className="study-muted">{openTasks.length} open · {study.tasks.length - openTasks.length} completed</p>

                {loading && <Suspense fallback="Loading study data…"><Loading>Loading study data…</Loading></Suspense>}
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
                    {session && <label>
                        Subject (optional)
                        <input name="subject" maxLength={60} list="study-subjects"
                            defaultValue={editingTask?.subject ?? ""} disabled={busy || Boolean(pending)} />
                        <datalist id="study-subjects">
                            {[...new Set(study.tasks.map(task => task.subject).filter(Boolean))].map(subject =>
                                <option key={subject} value={subject} />)}
                        </datalist>
                    </label>}
                    <div className="study-actions">
                        <button type="submit" disabled={busy || Boolean(pending)}>
                            {editingTask ? "Save changes" : "Add task"}
                        </button>
                        {editingTask && (
                            <button type="button" onClick={() => setRenameId("")} disabled={busy}>
                                Cancel edit
                            </button>
                        )}
                    </div>
                </form>

                <ul className="study-list">
                    {study.tasks.map((task) => {
                        const active = task.id === goal?.taskId;
                        const saved = savedTotals.get(task.id);
                        const draft = active ? { focusMs, breakMs } : drafts?.[task.id];
                        const alreadySaved = active && pending
                            && study.sessions.some((row) => row.id === pending.session_id);
                        const shown = alreadySaved ? null : draft;

                        return (
                        <li key={task.id} data-completed={task.is_done}>
                            <div className="study-task-row">
                                <div>
                                    <strong>{task.title}</strong>
                                    {task.subject && <span> · {task.subject}</span>}
                                    <span className="study-muted">
                                        {" · "}{task.is_done ? "Done" : active ? "Current goal" : "Open"}
                                    </span>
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
                            <p className="study-muted">
                                Focus {durationText((saved?.focusMs ?? 0) + (shown?.focusMs ?? 0))}
                                {" · "}Break {durationText((saved?.breakMs ?? 0) + (shown?.breakMs ?? 0))}
                            </p>
                            {task.resume_note && <p>Resume note: {task.resume_note}</p>}
                        </li>
                        );
                    })}
                </ul>

                {!pending && openTasks.length > 0 && (
                    <label>
                        Current focus goal
                        <select value={goal?.taskId ?? ""} onChange={selectGoal} disabled={busy || loading}>
                            <option value="" disabled>Choose an open task</option>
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
                            <>
                                <div className="study-actions">
                                    <button
                                        type="button"
                                        className="primary"
                                        disabled={busy || focusMs + breakMs === 0}
                                        onClick={() => finish("done", "")}
                                    >
                                        Done
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busy || focusMs + breakMs === 0}
                                        onClick={() => carryDialog.current.showModal()}
                                    >
                                        Carry forward
                                    </button>
                                    <button type="button" disabled={busy} onClick={discardGoal}>
                                        Clear goal
                                    </button>
                                </div>
                                <dialog className="solo-dialog panel" ref={carryDialog} aria-labelledby="carry-title" key={goal.taskId}>
                                    <h2 id="carry-title">Carry forward</h2>
                                    <form className="study-form" onSubmit={submitFinish}>
                                        <label>
                                            Resume note (optional)
                                            <textarea name="resume_note" maxLength={500} rows={3} />
                                        </label>
                                        <div className="study-actions">
                                            <button className="primary" type="submit">Save session</button>
                                            <button type="button" onClick={() => carryDialog.current.close()}>Cancel</button>
                                        </div>
                                    </form>
                                </dialog>
                            </>
                        )}
                    </div>
                )}
            </section>
    );

    if (renderGoals) return renderGoals(goals);
    if (!session) return goals;

    return (
        <div className="study-panels">
            {goals}
            <section className="panel" aria-labelledby="study-history-title">
                <h2 id="study-history-title">Study history</h2>
                {!loading && !loadError && study.sessions.length === 0 && (
                    <p className="study-muted">No finished sessions yet.</p>
                )}
                <ul className="study-list">
                    {study.sessions.map((row) => (
                        <li key={row.id}>
                            <strong>{row.task_title ?? titles.get(row.task_id) ?? "Study task"}</strong>
                            <p>
                                {row.outcome === "done" ? "Done" : row.outcome === "focus" ? "Focus session" : "Carried forward"}
                                {" · "}Focus {durationText(row.focus_ms)}
                                {" · "}Break {durationText(row.break_ms)}
                            </p>
                            <time className="study-muted" dateTime={row.finished_at}>
                                {new Date(row.finished_at).toLocaleString()}
                            </time>
                            {row.resume_note && <p>Resume note: {row.resume_note}</p>}
                        </li>
                    ))}
                </ul>
            </section>
        </div>
    );
}
